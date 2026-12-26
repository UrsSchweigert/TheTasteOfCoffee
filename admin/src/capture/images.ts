// Resizing on the phone before anything is queued (ADR 0088 point 4): a JPEG with a long edge
// of at most 1600 px (the small print on the back stays readable); 1280 px is the fallback
// when the 1600 px picture cannot be made or is still too big. The canvas re-encode also drops
// every metadata block (the server strips again).
export const MAX_EDGE = 1600;
export const FALLBACK_EDGE = 1280;
export const THUMB_EDGE = 160;
/** Well under the 8 MiB the upload policy allows; a bigger result falls back to 1280 px. */
export const SOFT_LIMIT_BYTES = 6 * 1024 * 1024;

export function fitSize(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge || longEdge <= 0) return { width, height };
  const scale = maxEdge / longEdge;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Encodes the picture so its long edge is at most maxEdge px; undefined if it cannot. */
export type Encoder = (source: Blob, maxEdge: number, quality: number) => Promise<Blob | undefined>;

export interface Prepared {
  readonly full: Blob;
  readonly thumb: Blob;
  readonly edge: number;
}

export async function prepare(source: Blob, encode: Encoder): Promise<Prepared | undefined> {
  let edge = MAX_EDGE;
  let full = await encode(source, MAX_EDGE, 0.85);
  if (full === undefined || full.size > SOFT_LIMIT_BYTES) {
    edge = FALLBACK_EDGE;
    full = await encode(source, FALLBACK_EDGE, 0.75);
  }
  if (full === undefined || full.size === 0 || full.size > SOFT_LIMIT_BYTES) return undefined;
  const thumb = await encode(source, THUMB_EDGE, 0.7);
  if (thumb === undefined) return undefined;
  return { full, thumb, edge };
}

/** The browser's encoder: decode, draw on a canvas of the fitted size, write a JPEG. */
export const canvasEncoder: Encoder = async (source, maxEdge, quality) => {
  try {
    // A phone camera photo carries its turn as metadata; the pixels are turned before drawing.
    const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
    const { width, height } = fitSize(bitmap.width, bitmap.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) return undefined;
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return await new Promise<Blob | undefined>((resolve) => {
      canvas.toBlob((blob) => {
        resolve(blob ?? undefined);
      }, 'image/jpeg', quality);
    });
  } catch {
    return undefined;
  }
};
