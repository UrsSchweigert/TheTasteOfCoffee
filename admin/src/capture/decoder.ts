// Reads a barcode from a still photo, on the phone (ADR 0088 addendum 3, decision of addendum 4).
// The browser's BarcodeDetector is used where it exists and lists ean_13; otherwise the bundled
// pure-JavaScript ZXing port reads the picture. No camera stream, no network, nothing fetched.
// Deep imports of the UPC/EAN reader only (not the package root, which pulls every format: QR, PDF417 and
// the rest are not needed for a bag's code and would add a few hundred KB to the page).
import BarcodeFormat from '@zxing/library/cjs/core/BarcodeFormat';
import BinaryBitmap from '@zxing/library/cjs/core/BinaryBitmap';
import DecodeHintType from '@zxing/library/cjs/core/DecodeHintType';
import HybridBinarizer from '@zxing/library/cjs/core/common/HybridBinarizer';
import RGBLuminanceSource from '@zxing/library/cjs/core/RGBLuminanceSource';
import MultiFormatUPCEANReader from '@zxing/library/cjs/core/oned/MultiFormatUPCEANReader';

/** A decoder returns the digits it read, or undefined when it found no code. */
export type BarcodeDecoder = (photo: Blob) => Promise<string | undefined>;

const FORMATS = [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A];

/** The picture turned a quarter (the library's luminance source cannot rotate itself). */
function turnQuarter(grey: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(grey.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = grey[y * width + x] ?? 0;
  return out;
}

/** Reads one grey picture (one byte per pixel, row by row); tries it upright and turned a quarter. */
export function decodeGrey(grey: Uint8ClampedArray, width: number, height: number): string | undefined {
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, FORMATS],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  const reader = new MultiFormatUPCEANReader(hints);
  const tries: [Uint8ClampedArray, number, number][] = [[grey, width, height], [turnQuarter(grey, width, height), height, width]];
  for (const [data, w, h] of tries) {
    try {
      return reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(data, w, h))), hints).getText();
    } catch {
      // Not found this way up: try the next.
    }
  }
  return undefined;
}

interface DetectorLike {
  detect(image: ImageBitmap): Promise<readonly { readonly rawValue: string }[]>;
}
interface DetectorCtor {
  new (options: { formats: string[] }): DetectorLike;
  getSupportedFormats(): Promise<readonly string[]>;
}

async function viaBrowser(bitmap: ImageBitmap): Promise<string | undefined | 'unavailable'> {
  const Ctor = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (Ctor === undefined) return 'unavailable';
  try {
    const formats = await Ctor.getSupportedFormats();
    if (!formats.includes('ean_13')) return 'unavailable';
    const wanted = ['ean_13', 'ean_8', 'upc_a'].filter((f) => formats.includes(f));
    const found = await new Ctor({ formats: wanted }).detect(bitmap);
    return found[0]?.rawValue;
  } catch {
    return 'unavailable';
  }
}

/** The long edges tried, largest first: a barcode in a big photo is often easier at a smaller scale. */
const EDGES = [1600, 900];

function viaBundled(bitmap: ImageBitmap): string | undefined {
  for (const edge of EDGES) {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) return undefined;
    context.drawImage(bitmap, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const grey = new Uint8ClampedArray(width * height);
    for (let i = 0; i < grey.length; i++) {
      grey[i] = ((rgba[i * 4] ?? 0) * 77 + (rgba[i * 4 + 1] ?? 0) * 151 + (rgba[i * 4 + 2] ?? 0) * 28) >> 8;
    }
    const text = decodeGrey(grey, width, height);
    if (text !== undefined) return text;
  }
  return undefined;
}

export const browserDecoder: BarcodeDecoder = async (photo) => {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(photo);
  } catch {
    return undefined;
  }
  try {
    const native = await viaBrowser(bitmap);
    if (native !== undefined && native !== 'unavailable') return native;
    return viaBundled(bitmap);
  } finally {
    bitmap.close();
  }
};
