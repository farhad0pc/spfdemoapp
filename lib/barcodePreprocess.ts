export interface CenterRoiRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes the centered Region of Interest (ROI) matching the scanner viewfinder box
 * (default 80% width x 60% height) so per-frame pixel count drops ~52% and desk clutter
 * outside the reticle is discarded prior to WebAssembly decoding.
 */
export function computeCenterRoi(
  frameWidth: number,
  frameHeight: number,
  widthRatio = 0.8,
  heightRatio = 0.6
): CenterRoiRect {
  const safeW = Math.max(1, Math.floor(frameWidth));
  const safeH = Math.max(1, Math.floor(frameHeight));
  const roiW = Math.max(1, Math.min(safeW, Math.round(safeW * widthRatio)));
  const roiH = Math.max(1, Math.min(safeH, Math.round(safeH * heightRatio)));
  const x = Math.max(0, Math.floor((safeW - roiW) / 2));
  const y = Math.max(0, Math.floor((safeH - roiH) / 2));
  return { x, y, width: roiW, height: roiH };
}

/**
 * Fast sampled Rec. 709 luminance check on a cropped ROI buffer (<0.3ms).
 * Returns true only when the ROI suffers from low contrast, dim lighting,
 * or backlit/overexposed highlights so Pass 2 contrast stretching runs adaptively.
 */
export function needsRoiContrastEnhancement(
  source: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  const pixelCount = Math.max(0, width * height);
  if (pixelCount === 0 || source.length < pixelCount * 4) {
    return false;
  }

  const stride = pixelCount > 4096 ? 4 : 1;
  const histogram = new Uint32Array(256);
  let sampleCount = 0;
  let sumLuma = 0;

  for (let i = 0; i < pixelCount; i += stride) {
    const p = i * 4;
    const gray = Math.round(
      0.2126 * source[p] + 0.7152 * source[p + 1] + 0.0722 * source[p + 2]
    );
    const clamped = gray < 0 ? 0 : gray > 255 ? 255 : gray;
    histogram[clamped] += 1;
    sumLuma += clamped;
    sampleCount += 1;
  }

  if (sampleCount === 0) return false;
  const mean = sumLuma / sampleCount;
  if (mean < 70 || mean > 195) {
    return true;
  }

  const lowTarget = Math.floor(sampleCount * 0.02);
  const highTarget = Math.ceil(sampleCount * 0.98);
  let cumulative = 0;
  let p2 = 0;
  let p98 = 255;

  for (let v = 0; v < 256; v += 1) {
    cumulative += histogram[v];
    if (cumulative >= lowTarget) {
      p2 = v;
      break;
    }
  }

  cumulative = 0;
  for (let v = 0; v < 256; v += 1) {
    cumulative += histogram[v];
    if (cumulative >= highTarget) {
      p98 = v;
      break;
    }
  }

  return p98 - p2 < 110;
}

/**
 * Applies lightweight Rec. 709 grayscale conversion + percentile-clamped contrast
 * stretching on a cropped ROI RGBA buffer for damaged, scuffed, or low-light barcodes.
 * Returns a new buffer without mutating the input array.
 */
export function enhanceRoiImageData(
  source: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const pixelCount = Math.max(0, width * height);
  const out = new Uint8ClampedArray(source.length);
  if (pixelCount === 0 || source.length < pixelCount * 4) {
    return out;
  }

  const luma = new Uint8Array(pixelCount);
  const histogram = new Uint32Array(256);

  for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
    const gray = Math.round(
      0.2126 * source[p] + 0.7152 * source[p + 1] + 0.0722 * source[p + 2]
    );
    const clamped = gray < 0 ? 0 : gray > 255 ? 255 : gray;
    luma[i] = clamped;
    histogram[clamped] += 1;
  }

  // Use 2nd and 98th percentiles to ignore isolated specular glare or hot pixels
  const lowThreshold = Math.floor(pixelCount * 0.02);
  const highThreshold = Math.ceil(pixelCount * 0.98);

  let cumulative = 0;
  let minVal = 0;
  let maxVal = 255;

  for (let v = 0; v < 256; v += 1) {
    cumulative += histogram[v];
    if (cumulative >= lowThreshold) {
      minVal = v;
      break;
    }
  }

  cumulative = 0;
  for (let v = 0; v < 256; v += 1) {
    cumulative += histogram[v];
    if (cumulative >= highThreshold) {
      maxVal = v;
      break;
    }
  }

  const span = Math.max(16, maxVal - minVal);
  const scale = 255 / span;

  for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
    const stretched = Math.round((luma[i] - minVal) * scale);
    const val = stretched < 0 ? 0 : stretched > 255 ? 255 : stretched;
    out[p] = val;
    out[p + 1] = val;
    out[p + 2] = val;
    out[p + 3] = 255;
  }

  return out;
}

/**
 * Mirrors an RGBA pixel buffer horizontally inside the worker so mirrored laptop
 * webcams do not require a second offscreen canvas draw on the main thread.
 */
export function flipRgbaHorizontally(
  source: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const srcIdx = rowStart + x * 4;
      const dstIdx = rowStart + (width - 1 - x) * 4;
      out[dstIdx] = source[srcIdx];
      out[dstIdx + 1] = source[srcIdx + 1];
      out[dstIdx + 2] = source[srcIdx + 2];
      out[dstIdx + 3] = source[srcIdx + 3];
    }
  }
  return out;
}

/**
 * Normalizes ZXing-C++ format strings (e.g. 'EAN-13', 'Code128', 'QRCode', 'DataMatrix')
 * to the canonical staging-tray symbology keys used across v3.2.4+.
 */
export function normalizeZxingFormat(rawFormat: string): string {
  const compact = rawFormat.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (compact === 'ean13') return 'ean_13';
  if (compact === 'ean8') return 'ean_8';
  if (compact === 'upca') return 'upc_a';
  if (compact === 'upce') return 'upc_e';
  if (compact === 'code128') return 'code_128';
  if (compact === 'code39' || compact === 'code39std' || compact === 'code39ext') {
    return 'code_39';
  }
  if (compact === 'itf' || compact === 'itf14') return 'itf';
  if (compact === 'qrcode' || compact === 'microqrcode' || compact === 'rmqrcode') {
    return 'qr_code';
  }
  if (compact === 'datamatrix') return 'data_matrix';
  return rawFormat.trim().toLowerCase().replace(/[\s-]+/g, '_') || 'barcode';
}
