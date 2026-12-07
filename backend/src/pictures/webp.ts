// WebP decoding (M7-T93). `@jsquash/webp` (Apache-2.0, libwebp compiled to
// WebAssembly): no native binary, so it bundles for the arm64 Lambda like any
// other JavaScript. The module's bytes are part of the bundle (esbuild's
// `binary` loader), compiled once per cold start; nothing is fetched or read
// from disk at run time. Only decoding is used: the tile is always a JPEG.
import decode, { init } from '@jsquash/webp/decode.js';
import webpDecoder from '@jsquash/webp/codec/dec/webp_dec.wasm';

// The package's typings leave out the first argument of `init`, a compiled module (utils.js uses it).
const initWithModule = init as unknown as (module: WebAssembly.Module) => Promise<void>;

let ready: Promise<void> | undefined;

export interface Rgba {
  readonly width: number;
  readonly height: number;
  /** width x height x 4 bytes, straight (not premultiplied) alpha. */
  readonly data: Uint8Array;
}

/** Decodes a WebP (the caller has checked the size from the header). Rejects on anything it cannot decode, an animation included. */
export async function decodeWebp(bytes: Uint8Array): Promise<Rgba> {
  ready ??= WebAssembly.compile(webpDecoder).then(initWithModule);
  await ready;
  const copy = new Uint8Array(bytes);
  // The package's typings use the DOM's ImageData, which this project's lib does not have.
  const image = (await decode(copy.buffer)) as unknown as { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };
  return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength) };
}
