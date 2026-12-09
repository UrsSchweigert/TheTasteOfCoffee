// The picture function (M7-T109, ADR 0090): serves only
// GET /catalogue_pictures/{image_id}, the same code as the API function with
// the big-picture settings. It fetches a file of up to MAX_BIG_PICTURE_BYTES
// (50 MiB) within 8 s and makes the tile with sharp (shrink on load), so a
// CoffeeDB picture of any realistic size gets its tile. The rest of the API
// stays at 256 MB; this function costs only on a cache miss (a copy is kept a
// day). Needs the sharp module next to the bundle (scripts/build.ts).
import { createPictureFetcher } from '../pictures/fetcher.ts';
import { functionMemoryMb } from '../pictures/image.ts';
import { makeTileWithSharp } from '../pictures/sharp-tile.ts';
import { createHandler } from './api.ts';

/** The file-size cap of the picture function: 50 MiB, counted as it streams. */
export const MAX_BIG_PICTURE_BYTES = 50 * 1024 * 1024;
/** One deadline for all hops, headers and body: 50 MiB must arrive in it; the function's 20 s leaves 12 s for the tile and the keep. */
export const BIG_PICTURE_TIMEOUT_MS = 8_000;

export const handler = createHandler({
  fetch: createPictureFetcher({ maxBytes: MAX_BIG_PICTURE_BYTES, timeoutMs: BIG_PICTURE_TIMEOUT_MS }),
  // The memory the runtime gives this function: a progressive JPEG whose coefficients would not fit is refused from its header (a fixed word, not a killed function).
  makeTile: (bytes) => makeTileWithSharp(bytes, { memoryMb: functionMemoryMb(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE) }),
});
