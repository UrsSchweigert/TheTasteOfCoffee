# 0105 The roaster's QR code, the coffee link and the share card

- Status: accepted for the design (lead, ADR 0014); nothing is deployed, bought or switched on by this ADR. One human step (the domain file and the capability, M12-T40) and one app task (M12-T41) follow.
- Date: 2026-12-19
- Decided by: lead (ADR 0014), task M12-T39, on the research report's idea of seeding the first raters through roasters (ADR 0081, ADR 0083). No cost beyond cents, no invariant changed.
- Note: the backlog says "ADR 0079 at planning time"; 0079 is the minimum of three raters, so this is 0105.

## Context

The first community numbers need 3 distinct raters per coffee (ADR 0079). A roaster's customers all own the same few coffees, so a code on the bag or on a flyer that opens the coffee in the app is the fastest way to reach 3 (docs/08, "Roaster-driven onboarding"). The share card of M12-T25 exists and has no link on purpose. The app has no typed text (invariant 1), no analytics SDK (invariant 7) and no user id outside the token (invariant 3).

Facts this builds on: the coffee page is `GET /catalogue_coffees/{catalogue_coffee_id}` and needs paid access (ADR 0093 point 1; every new account has the 30-day trial, ADR 0039); the companion site is static, hosted with the Cupmark resources, has no CloudFront Function and keeps no access logs of its own (ADR 0094); the site's domain stays out of the repository (CLAUDE.md invariant 9), so this ADR writes it as `<site>`.

## Decision

1. **One link shape.** `https://<site>/c/<catalogue_coffee_id>/`, with the trailing slash (the site serves a folder page only at `<dir>/` and `<dir>/index.html`, ADR 0094 point 2, so the link without the slash would answer not found). The path still matches the app-site file's `/c/*`. The id is the server's catalogue id of the coffee (the contract's `Id` pattern, the one `GET /catalogue_coffees/{id}` takes). Nothing else is in the link: no user, no device, no roaster, no campaign, no source and no tracking parameter. The id is public catalogue data, not personal data.
2. **What the QR code holds.** That link and nothing more. Scanning it with the system camera opens the link. The app's own scanner is not extended to read QR codes by this ADR (it reads barcodes).
3. **App installed: a universal link.** iOS opens the app directly and the app shows the coffee page. The domain's `apple-app-site-association` file lists the path `/c/*` and nothing else, and the app has the Associated Domains capability `applinks:<site>`.
   - The app reads the link for its id only. It checks the host and the path shape, ignores every parameter and fragment, stores nothing and sends nothing because of the link. A foreign host, a malformed id or an extra path part is the app's normal not-found state (M12-T41).
   - A person who is not signed in goes through onboarding first and then to the coffee. The id is held in memory for that time only.
   - A person without paid access (the trial over, no subscription) gets the locked state with the paywall entry, with no CoffeeDB data in it (ADR 0093 point 4). A new account is in its 30-day trial, which is the case the QR is made for. This is a consequence of ADR 0093, not a new rule.
4. **App not installed: the App Store.** The link opens a small static page of the companion site with the app's name, one sentence and the App Store button. The page holds no coffee name, no roaster and no picture (CoffeeDB data is not shown on a public page, ADR 0093), so it needs no data and no script.
   - The site has no function that could map `/c/<any id>/` to one page (ADR 0094 point 2). The QR maker (M12-T42) therefore also writes the page for the id it was given, as `site/c/<id>/index.html`. Prod uploads run only from the GitHub prod job from the tracked `site/`, and the sync deletes bucket objects that are not in `site/` (`scripts/deploy/site-sync.sh`, step 6), so these pages are committed: `site/c/` is a tracked, generated folder, the one tracked path the script may write to. An id with no page gives the site's normal not-found answer. The universal link needs no page when the app is installed.
   - Alternative if the owner prefers one page for all ids: a custom error response of the distribution (no function, no fixed fee). Not chosen: it would also turn every other missing address into that page.
   - The App Store address is a placeholder in the page until the app has its store listing (human, with the release).
5. **The roaster's offer code.** A roaster may print its own offer code on a card next to the QR code. The code is not in the link. It is shown in the app's offer card (ADR 0081, M12-T5) to a person who switched offers on. Nothing about the offer is passed by the link.
6. **No analytics.** The site adds no script, pixel, counter or cookie, and the link has no parameter to count by. The privacy text says: the page is static and the host keeps no access logs (ADR 0094; the owner's host settings are the owner's to confirm). No per-roaster count is made from the link. If a count per roaster is wanted later, the means are the ones of docs/08 (App Store campaign links and offer codes, no SDK), and it is a new decision.
7. **The share card carries no link.** The yearly review and the rating card (M12-T25) hold only vocabulary labels, numbers and the catalogue's coffee and maker name, with a small app mark. A card with a link would be a tracking path and a promotion by the person. This ADR keeps it that way.
8. **The QR images are made by an operator script** (M12-T42): the SVG and PNG of the link, from a catalogue id given on the command line, offline, with no network call. The script refuses an id that does not match the pattern.
9. **Import from other apps is excluded.** Reading a coffee out of another app's link or a pasted text would need typed text or free strings (invariant 1).
10. **What the owner's offline stream hosts and signs** (M12-T40, human):
    - `https://<site>/.well-known/apple-app-site-association`, served over HTTPS with `Content-Type: application/json`, no redirect and no file extension. Its content is prepared by the lead in the issue: the app's identifier (team id and bundle id, both known to the owner) and the path `/c/*`. The upload does not do this today: the site sync skips dotfiles and gives the content type by file extension, so `.well-known/apple-app-site-association` is not uploaded. A small script change is certainly needed (a file with no extension served as `application/json`, the dotfile folder included); it is its own task, M12-T76, so M12-T40 does not stall.
    - The Associated Domains capability on the app's identifier in the Apple Developer account. The lead adds the entitlement to the project afterwards (M12-T41).
    - The privacy page gets the sentence of point 6; the App Privacy answers do not change (no data is collected by the link).

## Invariant checks

1. No free text: the link holds a server id only; the app reads nothing else from it; no control takes text.
2. Vocabulary: nothing is a closed list here.
3. User id: the link has no user; the app's request after the link is the normal token-checked call.
4. Aggregates: unchanged. A link never changes a rating, a number or a ranking, and a coffee reached by a link is rated like any other (ADR 0081 point e).
5. Pay per use: one small file per printed coffee in the existing bucket; no function, no new resource.
6. Region: the page and the file sit on the existing site hosting (ADR 0094). No data is sent anywhere.
7. No third-party SDK: a system feature (universal links) and a static page.
8. No secrets: the team id and bundle id are public in the app-site file.
9. No existing infrastructure touched; only the project's own site.

## Alternatives not taken

- A link with the roaster's name or a campaign parameter: a tracking path and personal-data risk, no way to keep it out of host logs.
- Putting the id after a `#` so it never reaches the host: universal links are matched on the path, and a fragment-only difference would need extra matching rules in the app-site file for little gain.
- A coffee name and picture on the web page: CoffeeDB data on a public page, against ADR 0093.
- Our own redirect route for QR codes (like `/go`): a route, a counter and a cost for something a static page does.
- Showing the offer code in the link: a code in a printed or shared address leaks outside the opt-in of ADR 0059.

## Consequences

- M12-T40 (human: the domain file and the capability), M12-T41 (app: open a coffee from the link) and M12-T42 (the QR maker, which now also writes the committed page of point 4) and M12-T76 (serving the app-site file) follow. The tasks that were blocked on this ADR can start.
- The site's privacy text names the static page and the missing logs (owner's offline stream, M12-T46).
- Revisit when the app is in the store (the store address), and when a per-roaster count is wanted.
