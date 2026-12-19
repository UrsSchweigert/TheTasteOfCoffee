# Cupmark admin page

Plain TypeScript, no framework, no third-party script at run time (invariant 7). Built with
esbuild into `admin/dist/` (`index.html`, `app.css`, `app.js`). Hosted by `infra/src/admin-site.ts`
(M4-T39); not deployed by the task that built it.

- `npm ci`, `npm test`, `npm run build`, `npm run typecheck`.
- Sign-in is the operator pool's hosted page (authorization code with PKCE). The password and the
  authenticator code are typed there, not on this page, so the page has no typed-text control.
- The page reads `config.json` from its own origin. The deploy step writes it from the stack outputs:

  ```json
  { "clientId": "<OperatorClientId>", "userPoolId": "<OperatorUserPoolId>", "signInDomain": "<OperatorHostedDomain>", "apiUrl": "<AdminApiUrl>" }
  ```

- The API is called directly at `apiUrl` (the regional address; its CORS allows this page's origin only).
- Views today: nightly health (`GET /admin/rebuild_status`) and the audit log (`GET /admin/audit`),
  both read-only. The shop visit (capture) view of M11-T12 is built on this shell: `src/views/capture.ts`, the IndexedDB queue in `src/capture/`, and the same-origin service worker `src/sw.ts` (the build writes `sw.js` next to `app.js`; upload it with the other files). The Tutorials view (M10-T19, M10-T20, ADR 0092) is `src/views/tutorials.ts`: the list of the 13 methods, a method view with the typed text fields (the seventh exception to invariant 1), live hints from the one shared checker (`contracts/lib/tutorial-check.mjs` with `contracts/reference/tutorial-rules.v1.json`, no copy on the page), the preview card, Save draft, Discard draft, Publish after a dry run, and the photos and hero picture. The shelf statistics view (ADR 0086, `src/views/shelf-stats.ts`, `GET /admin/shelf_stats`): one card per coffee with the counts, a boxplot drawn as SVG (whiskers p5 and p95, box p25 to p75, line p50; dashed with the words "few bags" below 5 bags, nothing at n = 0), the five numbers and n as text, sort buttons on the loaded rows, the time of the last nightly computation and the line that below 3 people the numbers describe real people. Its menu entry is added only while the stage switch is on (`enabled` true). The coffee is shown by its catalogue name when the answer has one (admin contract 0.14.0, plain text only), with its id under it, and by its id alone when it has none (a bean without a name, or one made from the CoffeeDB catalogue, whose name is joined at read time); the "Coffee" sort button orders by name, coffees without one last, then by id. More views are added by M4-T40.
- Labels are the ids of `contracts/audit/v4/audit.json`, bundled at build time; the angle and state ids of the admin contract are extracted from `contracts/admin.openapi.yaml` into `src/contract-ids.json` by the build (a test fails if the committed copy is stale).
- Offline: the service worker keeps the page shell and `config.json`, so the page opens without a connection. The sign-in token is kept in memory only, so after a reload the operator must sign in again, which needs the network; offline the page says so. The photo queue (IndexedDB) survives the reload and uploads after the sign-in.

Barcode scan (M11-T28, ADR 0088 addenda 3 and 4): `src/capture/decoder.ts` reads a still photo from the same camera file input (the browser's `BarcodeDetector` where it lists `ean_13`, otherwise the bundled `@zxing/library` UPC/EAN reader, Apache-2.0, pinned to 0.23.0; deep imports of the reader only, no wasm, no runtime fetch, no CSP change). `src/capture/barcode.ts` holds the GS1 check. The code is kept on the bag in the queue and sent with `PUT /admin/captures/{id}/ean`; the lookup is `GET /admin/barcodes/{code}`.

`npm ci` prints an EBADENGINE warning for `@zxing/library` (its `engines` field asks for Node 24 or newer). The library runs only in the browser, never under Node in this repository's build or tests, so the warning is harmless. `npm run build` also writes `dist/licenses.txt` (the Apache-2.0 and MIT notices of the bundled code, read from `node_modules`); the service worker does not cache it.
