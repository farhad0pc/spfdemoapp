import {
  prepareZXingModule,
  readBarcodes,
  type ReaderOptions,
  type ReadResult,
} from 'zxing-wasm/reader';
import {
  enhanceRoiImageData,
  flipRgbaHorizontally,
  needsRoiContrastEnhancement,
  normalizeZxingFormat,
} from '@/lib/barcodePreprocess';

export type WorkerPassMode = 'FAST' | 'BOOST';

export interface BarcodeWorkerDecodeRequest {
  type: 'DECODE';
  requestId: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  roiOffsetX: number;
  roiOffsetY: number;
  passMode: WorkerPassMode;
  allowMirrorFallback: boolean;
  forceEnhancement?: boolean;
}

export interface DecodedBarcodeSymbol {
  text: string;
  format: string;
  isValid: boolean;
  isMirroredMatch: boolean;
  passUsed: WorkerPassMode;
  cornerPoints: Array<{ x: number; y: number }>;
}

export interface BarcodeWorkerDecodeResponse {
  type: 'DECODE_RESULT' | 'READY' | 'ERROR';
  requestId?: number;
  symbols?: DecodedBarcodeSymbol[];
  error?: string;
}

interface BarcodeWorkerGlobalScope {
  location: Location;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<BarcodeWorkerDecodeRequest>) => void) | null;
}

const workerSelf = self as unknown as BarcodeWorkerGlobalScope;

let wasmInitPromise: Promise<void> | null = null;

function ensureWasmReady(): Promise<void> {
  if (!wasmInitPromise) {
    wasmInitPromise = prepareZXingModule({
      overrides: {
        locateFile: (filePath: string) => {
          if (filePath.endsWith('.wasm')) {
            return `${workerSelf.location.origin}/wasm/zxing_reader.wasm`;
          }
          return filePath;
        },
      },
      fireImmediately: true,
    })
      .then(() => {
        const readyMsg: BarcodeWorkerDecodeResponse = { type: 'READY' };
        workerSelf.postMessage(readyMsg);
      })
      .catch((err: unknown) => {
        wasmInitPromise = null;
        throw err;
      });
  }
  return wasmInitPromise;
}

const FAST_READER_OPTIONS: ReaderOptions = {
  formats: ['AllLinear'],
  tryHarder: false,
  tryRotate: false,
  tryDownscale: false,
  tryInvert: false,
  returnErrors: false,
  maxNumberOfSymbols: 6,
};

const BOOST_READER_OPTIONS: ReaderOptions = {
  formats: ['AllLinear', 'QRCode', 'DataMatrix'],
  tryHarder: true,
  tryRotate: true,
  tryDownscale: true,
  tryInvert: true,
  tryDenoise: true,
  returnErrors: false,
  maxNumberOfSymbols: 8,
};

function toImageData(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): ImageData {
  // Construct a fresh ImageData view compatible across browser & worker contexts
  const copy = new Uint8ClampedArray(pixels.length);
  copy.set(pixels);
  return new ImageData(copy, width, height);
}

function mapValidResults(
  results: ReadResult[],
  roiOffsetX: number,
  roiOffsetY: number,
  roiWidth: number,
  isMirroredMatch: boolean,
  passUsed: WorkerPassMode
): DecodedBarcodeSymbol[] {
  const valid: DecodedBarcodeSymbol[] = [];
  for (const r of results) {
    const cleanText = (r.text || '').trim();
    if (!r.isValid || !cleanText) continue;

    const pos = r.position;
    const rawPts = pos
      ? [pos.topLeft, pos.topRight, pos.bottomRight, pos.bottomLeft]
      : [];
    const cornerPoints = rawPts.map((pt) => ({
      x: roiOffsetX + (isMirroredMatch ? roiWidth - pt.x : pt.x),
      y: roiOffsetY + pt.y,
    }));

    valid.push({
      text: cleanText,
      format: normalizeZxingFormat(String(r.format || '')),
      isValid: true,
      isMirroredMatch,
      passUsed,
      cornerPoints,
    });
  }
  return valid;
}

// Pre-warm ZXing WebAssembly module immediately when worker boots
void ensureWasmReady().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  const errPayload: BarcodeWorkerDecodeResponse = {
    type: 'ERROR',
    error: msg,
  };
  workerSelf.postMessage(errPayload);
});

workerSelf.onmessage = async (event: MessageEvent<BarcodeWorkerDecodeRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== 'DECODE') return;

  const {
    requestId,
    buffer,
    width,
    height,
    roiOffsetX,
    roiOffsetY,
    passMode,
    allowMirrorFallback,
    forceEnhancement = false,
  } = msg;

  try {
    await ensureWasmReady();

    const rawPixels = new Uint8ClampedArray(buffer);
    let symbols: DecodedBarcodeSymbol[] = [];

    if (passMode === 'FAST') {
      // Pass 1: Fast linear scan
      const fastImg = toImageData(rawPixels, width, height);
      const fastResults = await readBarcodes(fastImg, FAST_READER_OPTIONS);
      symbols = mapValidResults(
        fastResults,
        roiOffsetX,
        roiOffsetY,
        width,
        false,
        'FAST'
      );
    } else {
      // Pass 2: Full symbology + tryHarder/tryDenoise/tryInvert/tryRotate/tryDownscale
      const rawImg = toImageData(rawPixels, width, height);
      const boostRaw = await readBarcodes(rawImg, BOOST_READER_OPTIONS);
      symbols = mapValidResults(
        boostRaw,
        roiOffsetX,
        roiOffsetY,
        width,
        false,
        'BOOST'
      );

      // Pass 2b: Auto-adaptive ROI contrast stretch when ROI is dim, backlit, or low-contrast
      const shouldEnhance =
        symbols.length === 0 &&
        (forceEnhancement ||
          needsRoiContrastEnhancement(rawPixels, width, height));

      const fallbackSource = shouldEnhance
        ? enhanceRoiImageData(rawPixels, width, height)
        : rawPixels;

      if (shouldEnhance) {
        const enhancedImg = toImageData(fallbackSource, width, height);
        const boostEnhanced = await readBarcodes(
          enhancedImg,
          BOOST_READER_OPTIONS
        );
        symbols = mapValidResults(
          boostEnhanced,
          roiOffsetX,
          roiOffsetY,
          width,
          false,
          'BOOST'
        );
      }

      // Pass 2c: Horizontal un-mirror fallback for mirrored laptop webcams
      if (symbols.length === 0 && allowMirrorFallback) {
        const mirroredPixels = flipRgbaHorizontally(
          fallbackSource,
          width,
          height
        );
        const mirroredImg = toImageData(mirroredPixels, width, height);
        const boostMirrored = await readBarcodes(
          mirroredImg,
          BOOST_READER_OPTIONS
        );
        symbols = mapValidResults(
          boostMirrored,
          roiOffsetX,
          roiOffsetY,
          width,
          true,
          'BOOST'
        );
      }
    }

    const resPayload: BarcodeWorkerDecodeResponse = {
      type: 'DECODE_RESULT',
      requestId,
      symbols,
    };
    workerSelf.postMessage(resPayload);
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const errPayload: BarcodeWorkerDecodeResponse = {
      type: 'ERROR',
      requestId,
      error: errMsg,
    };
    workerSelf.postMessage(errPayload);
  }
};
