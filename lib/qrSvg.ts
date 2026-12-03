import QRCode from 'qrcode';

/**
 * Generates an ISO/IEC 18004 compliant boolean[][] QR module matrix
 * using the standard `qrcode` Reed-Solomon encoder (Error Correction Level M).
 */
export function generateQrMatrix(text: string): boolean[][] {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const matrix: boolean[][] = [];

  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) {
      row.push(Boolean(data[r * size + c]));
    }
    matrix.push(row);
  }

  return matrix;
}

/**
 * Converts a boolean[][] QR module matrix into a single SVG <path> `d` attribute string
 * (1x1 unit per dark module, compatible with MobileBarcodeScannerModal.tsx).
 */
export function generateQrPathD(matrix: boolean[][]): string {
  const count = matrix.length;
  const parts: string[] = [];

  for (let r = 0; r < count; r++) {
    const row = matrix[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      if (row[c]) {
        parts.push(`M${c},${r}h1v1h-1z`);
      }
    }
  }

  return parts.join('');
}

/**
 * Renders a crisp, high-contrast ISO/IEC 18004 SVG QR code with a 4-module
 * white quiet zone so iOS Camera and Android scanners detect URLs instantaneously.
 */
export function generateQrSvgMarkup(text: string, size = 220): string {
  const matrix = generateQrMatrix(text);
  const count = matrix.length;
  const quietZone = 4;
  const totalModules = count + quietZone * 2;

  const pathParts: string[] = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c]) {
        const x = c + quietZone;
        const y = r + quietZone;
        pathParts.push(`M${x},${y}h1v1h-1z`);
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${totalModules}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR Code">`,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
    `<path d="${pathParts.join('')}" fill="#090d16"/>`,
    `</svg>`,
  ].join('');
}
