# 0090 sharp (libvips) in the picture function, so CoffeeDB pictures of any size get a tile

- Status: accepted (built; goes live with the lead's dev deploy)
- Date: 2026-12-09
- Decided by: owner (2026-12-09: CoffeeDB pictures are accepted at any size; the use of `sharp`, unmodified, as a prebuilt binary, for the CoffeeDB picture function only); lead (the design below, under ADR 0014)
- Related: ADR 0072 (pictures; the addenda of M7-T93 and M7-T109), ADR 0011 (stripping), CLAUDE.md invariants 5 and 6 and "Stop and ask the human" (a non-permissive dependency needs the owner)
- Task: M7-T109

## Context

On the dev stage 27 of 61 `getCataloguePicture` calls in 24 hours (44 %) were 503 `image_too_big`: the tile guard of ADR 0072 (M7-T109) refuses from the header what the API function's 256 MB could not decode with the pure-JavaScript decoders (about 4.5 million pixels for a PNG, 3.5 million for a 4:2:0 JPEG). Shop pictures are often larger. The owner's decision: a CoffeeDB picture must be accepted at any realistic size; only photos a user uploads are size-limited (they are resized on the phone, and their limits are not touched here).

The pure-JavaScript decoders decode the whole picture (22 to 80 bytes a pixel; 3 to 8 GB and 20 s for 100 megapixels). `sharp` (libvips) shrinks while it loads: a JPEG is decoded at 1/2, 1/4 or 1/8 of its size (DCT scaling) and a PNG is read row by row, so the memory does not depend on the picture's size in the same way.

## Decision

1. **`sharp` 0.35.6, exact version, is used for the CoffeeDB picture tile, in the picture function only.** The owner approved it on 2026-12-09 for this one use.
   - Licences: sharp is Apache-2.0; its libvips binaries (`@img/sharp-libvips-*`) are LGPL-3.0-or-later; the platform packages (`@img/sharp-*`) are Apache-2.0 (the Windows and WebAssembly ones add LGPL-3.0-or-later and MIT).
   - **Scope of the LGPL part.** libvips is used unmodified, as the prebuilt shared library that the `@img/sharp-libvips-linux-arm64` package ships (`libvips-cpp.so`), loaded dynamically by sharp's own native module at run time; nothing of libvips is compiled into Cupmark code or into the esbuild bundle. The library and its licence text stay in the function's `node_modules`, where the user of the function (the operator) can replace it with another build of the same library. Only the picture function carries it. Nothing is shipped to a user's device: the app never sees the library, only the 30 KB JPEG the function makes. The LGPL notice is the package's own `LICENSE` and `README` in the function's asset; the repository adds no copy of the library.
   - **What the libvips binary carries.** The `@img/sharp-libvips-*` package is not libvips alone: it is a prebuilt bundle of libvips and its libraries, linked into one shared object, and its README lists them with their licences: LGPL-3.0 (glib, libheif, libexif, fribidi, librsvg, pango, libvips itself), Mozilla Public License 1.1 (cairo), BSD-2-Clause with the Alliance for Open Media Patent License 1.0 (aom), and a long tail of MIT, BSD and BSD-like licences (the full table is in `versions.json` and the README of the package; `sharp` loads none of its SVG, HEIF or font code for our three input types, but the code is in the file). The package has **no LGPL LICENSE file**: the notice is the README table above and the `license` field of its `package.json`, both inside the function's asset (`node_modules/@img/sharp-libvips-linux-arm64/`). The text of the LGPL-3.0 itself is the standard GNU text (https://www.gnu.org/licenses/lgpl-3.0.txt); whether a copy must ship beside the function, and whether the MPL-1.1 (cairo) and the AV1 patent licence (aom) add anything for a server-side use, is on the lawyer's list (`docs/design/privacy-lawyer-checklist.md`, section 3, issue #37). Only the picture function carries the binary, the app does not, and the dependency can be removed (fallback below).
- The licence check (`scripts/check-licences.mjs`) lists the 14 lockfile entries that carry LGPL as exceptions, for their exact versions, with this ADR (`scripts/licence-policy.json`). A new version of sharp or libvips needs a new entry, so a Dependabot bump is stopped until it is read.
2. **A function of its own.** `cupmark-<stage>-pictures` (arm64, Node 22, 1024 MB, 20 s, reserved concurrency 5 in dev and 10 in prod) serves `GET /catalogue_pictures/{image_id}` and nothing else; the API function stays at 256 MB (docs/06 assumes it) and keeps its pure-JavaScript maker for the "New today" warm-up of the nightly job (a failure there only means the copy is made on the first read, by the picture function). The picture function's role has `GetItem`, `UpdateItem` and `ConditionCheckItem` on the table (the way back and the daily cap), `GetParameter` on the pictures switch, and `GetObject` and `PutObject` on the pictures bucket: no delete, no put on the table, no other bucket or parameter.
3. **Limits of the picture function.** (Review, 2026-12-09: the memory bound below was first stated for one kind only and was wrong for a progressive JPEG.) A file of at most **50 MiB**, counted as it streams (a declared length over it stops before any byte is read), fetched within **8 s** over all hops (the SSRF guard, https only and the redirect rules of ADR 0072 are unchanged); a picture of at most **200 million pixels** (14142 x 14142), read from the header before anything is decoded and given to libvips as `limitInputPixels` as a second line, and, for a progressive JPEG only, a smaller bound from the function's memory (`sharpPixelBudget`, read from `AWS_LAMBDA_FUNCTION_MEMORY_SIZE` like the old `pixelBudget`; table below). The type is still decided by the first bytes (JPEG, PNG, WebP), an interlaced PNG is refused (libvips would have to hold all of it), a JPEG is still walked for exactly one frame header. Anything refused is the same fixed word and the same 503 as before, and a function that cannot finish is a timeout of that one request, not a crash of anything else.
4. **The same tile.** libvips shrinks to at most 320 pixels on the long side (never enlarges), lays it on white, converts it to sRGB and hands the raw pixels to the existing encoder (`encodeTile` in `pictures/image.ts`): the same JPEG qualities, the same 30 KB target, the same ADR 0011 stripper. sharp's own JPEG encoder is not used, and nothing but pixels survives.
5. **How the binary gets onto the Lambda.** esbuild leaves `sharp` external. `backend/scripts/picture-modules.ts` writes `dist/pictures/node_modules` with sharp and its three small pure-JavaScript dependencies (copied from `backend/node_modules`) and the two Linux arm64 glibc binary packages, `@img/sharp-linux-arm64` and `@img/sharp-libvips-linux-arm64`, which are taken from the lockfile's own `resolved` address and verified against its `integrity` (sha512) before they are unpacked. So the build gives the same Lambda bundle on the Mac (where `npm ci` installs the darwin binaries) and on an ubuntu runner (linux-x64), `npm ci` stays reproducible, and the lockfile is the only source of versions. sharp's loader picks `@img/sharp-linux-arm64` by platform, cpu and libc on the Lambda.

## Measured (development Mac, Node 24, one picture a process, peak resident memory of the whole process; not measured on Lambda)

The memory depends on the kind, not on the size, except for a JPEG that is not one interleaved baseline scan (progressive, several scans, or a first scan that lacks a component, which a non-interleaved file written by `jpegtran -scans` has although its frame is SOF0): libjpeg keeps every coefficient (2 bytes a sample) until the last scan, so it costs 2 bytes a pixel for each unit of load (components counted by their sampling: 3 at 4:4:4, 1.5 at 4:2:0, 4 for four components). An earlier version of this ADR said 2.5 bytes a pixel in all and that 200 megapixels of the costliest kind fit 1024 MB; a review measured 1265 MB for 196 megapixels of progressive 4:4:4 (in a 1.2 to 2.3 MB file), which would have been killed by the function's memory limit.

| Picture | Time | Peak memory | Per pixel over the process (about 60 MB) |
|---|---|---|---|
| interleaved single-scan baseline JPEG 4:4:4, 196 MP (2.3 MB) | 0.1 s | 86 MB | none |
| non-interleaved baseline JPEG (SOF0, one scan a component), 4:4:4, 196 MP (5.4 MB; the re-review) | | 1269 MB | 6.1 bytes (as progressive) |
| baseline CMYK JPEG, 196 MP | 0.24 s | 91 MB | none |
| baseline JPEG, 100 MP, 53 MB file | 0.3 s | 129 MB | none (the file) |
| PNG 8 bit, 196 MP | 0.16 s | 149 MB | none |
| PNG 16 bit, 100 MP / 196 MP | 0.3 / 0.5 s | 177 / 228 MB | 0.5 bytes |
| WebP, 16383 x 16383 (268 MP, the format's limit) | 0.4 s | 77 MB | none |
| progressive JPEG 4:2:0, 196 MP | 0.5 s | 646 MB | 3.0 bytes |
| progressive JPEG 4:4:4, 49 / 100 / 196 MP | 0.2 / 0.45 / 0.9 s | 357 / 651 / 1208 MB | 6.1 bytes |
| progressive CMYK JPEG, 100 MP | 0.9 s | 849 MB | 7.9 bytes |

(The pure-JavaScript decoders: 36 megapixels of a noisy 4:4:4 JPEG, 7.6 s and 1.5 GB; 100 megapixels, 9 s and 3.3 GB.) The pictures are flat or smooth ones, which decode faster than a photograph; the fetch's 8 s and 50 MiB bound a photograph's file. Time is not guarded for the slowest kinds (a 16-bit PNG of a photograph at 200 megapixels, whose file would be over 50 MiB anyway, is the one to watch after the deploy).

**The memory guard (`sharpPixelBudget`, `pictures/sharp-tile.ts`).** For a JPEG that is not one interleaved baseline scan (the frame is not SOF0 or SOF1, or the file has more than one scan header, or the first scan holds fewer components than the frame; `sniffPictureDetail`, which walks the whole file to EOI where the decoder stops, so no scan is out of sight), from the header (`sniffPictureDetail` passes the frame type and the load): pixels x 2.5 x load + 250 MB for the function itself (measured 60 to 140 MB) + two copies of the file must fit the function's memory; more is refused as `too_big` (503 `image_too_big`) before sharp is called. An unknown function memory (the runtime always sets it) is taken as 1024 MB, so the guard fails closed. Every other kind is bounded by 200 million pixels only (the table shows no size-dependent cost for them).

**Largest picture by kind in the 1024 MB picture function** (a file of 2 MB; the file's two copies come off, so a 50 MiB file lowers the progressive figures by about 13 million pixels at 4:4:4):

| Kind | Largest |
|---|---|
| interleaved single-scan baseline JPEG (any sampling, CMYK too), PNG 8 or 16 bit, WebP | 200 million pixels |
| progressive JPEG 4:2:0 | 200 million pixels (the guard allows 215 million) |
| progressive or multi-scan JPEG 4:4:4 | about 108 million pixels |
| progressive or multi-scan JPEG, four components (CMYK) | about 81 million pixels |

A larger function would lift the last two (at 2048 MB: 200 million for 4:4:4 and about 188 million for four components, at twice the price a second); at today's shops (progressive 4:4:4 and CMYK are rare, and 108 million pixels is bigger than any camera most shops use) 1024 MB was kept, to keep the cost line at what docs/06 says.

## What is accepted now

- Every CoffeeDB picture (JPEG, PNG or WebP, not interlaced PNG) up to **200 megapixels** and **50 MiB**, except that a progressive JPEG is limited by memory to about 108 million pixels at 4:4:4 and 81 million with four components (table above); this covers every camera shops use (the largest medium-format sensors are about 150 megapixels). Before, at 256 MB: about 4.5 megapixels of PNG, 3.5 of 4:2:0 JPEG and 8 MiB.
- Refused as before, by a fixed word: more than 200 megapixels, more than 50 MiB, an interlaced PNG, a file that is not a picture or cannot be decoded. The expected share of `image_too_big` is near zero (only above 200 megapixels, or the progressive limits above); what remains are `fetch_too_large`, `fetch_timeout` (a slow shop), `image_decode` and `image_not_image`. To be measured after the deploy.

## Cost

Lambda, pay per use, no fixed fee (invariant 5). The function runs only on a cache miss (the copy is kept a day; the app's repeat reads hit the copy and run the function for a few milliseconds). A miss of a typical 8-megapixel picture is about 2 s at 1 GB (mostly waiting for the shop), about 2 GB-seconds, 0.00003 USD; the worst case, a 50 MiB file that takes the whole 8 s fetch, is about 9 GB-seconds, 0.00012 USD (arm64 price of about 0.0000133 USD a GB-second, taken from the list, not re-checked). At a few hundred misses a day that is cents a month. The API function is unchanged (256 MB). Region unchanged (eu-central-1), nothing leaves the EU.

## Consequences and fallback

- The bundle of the picture function is about 24 MB (libvips is 18 MB of it); the other functions are unchanged. A cold start loads the library (about 100 to 200 ms; not measured on Lambda).
- Check after the dev deploy (the lead): `Max Memory Used` and `Duration` p99 of `cupmark-dev-pictures` for a large JPEG, a PNG and a WebP in the same warm instance (a WebP followed by a JPEG), the share of `image_too_big`, and that the binary loads (a `decode` or 500 on every call would mean the platform package did not match).
- **Fallback.** If sharp does not load on the Lambda, or the owner withdraws the approval, set the route's target back to `api` (`infra/src/routes.ts`) and the pure-JavaScript path of ADR 0072 (256 MB, 9 million pixels, memory guard) serves again; nothing else depends on sharp. A second fallback, without a native library, is the pure-JavaScript decoders in a function of 6 GB (measured, but 20 times the memory for the same result).
- Not done here: the nightly job and the API function's "New today" warm-up keep the pure-JavaScript maker and its limits, so a big picture there is made on its first read instead.
