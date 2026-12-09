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
  both read-only. The shop visit (capture) view of M11-T12 is built on this shell: `src/views/capture.ts`, the IndexedDB queue in `src/capture/`, and the same-origin service worker `src/sw.ts` (the build writes `sw.js` next to `app.js`; upload it with the other files). More views are added by M4-T40.
- Labels are the ids of `contracts/audit/v3/audit.json`, bundled at build time.
