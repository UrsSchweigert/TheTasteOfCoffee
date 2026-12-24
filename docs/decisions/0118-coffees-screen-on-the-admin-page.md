# 0118 One "Coffees" screen on the admin page

- Date: 2026-12-24
- Status: accepted. The screen, the rule for counts and the picture upload are the owner's (2026-12-24); everything else is the lead's recommendation under ADR 0014. The points under "For the owner" are open and nothing in them is built before the answer.
- Decided by: owner (points 1, 2 and the upload of point 13); agent (planner, under the lead's delegation, ADR 0014) for the rest

## Context

The admin page has separate views for moderated beans, unverified beans and contributions, and no view of all coffees. The curated entry form of M8-T17 is not built, and the admin curated routes of the backend (M8-T10) are not routed in `infra/` (M8-T15 is `todo` and waits for the contributor work). The table has no index that lists all beans: only unverified beans sit in the review queue of `gsi1`.

## Decision

1. **Owner:** one screen "Coffees" on the admin page: a table of all coffees with picture, name, roaster or maker, state, number of brews and number of testers, with add, edit and hide or block from it.
2. **Owner (2026-12-24):** brew and tester counts appear only from **5 distinct raters**. Below that the screen says "fewer than 5". No exception to invariant 4. The server leaves both numbers out; the page never receives a smaller one.
3. **What a row is.** One row per Cupmark bean (scanned, described, curated, or made from a CoffeeDB coffee). The whole CoffeeDB catalogue is not listed.
4. **Counts.** Today each night's `AGG#ALL` item of a bean holds `raters` (distinct users with at least one counted brew). It holds no number of brews (`weighted_count` is a weight sum). The nightly job adds `brews`, the number of counted brews, to the aggregate item. "Testers" is `raters`; "brews" is `brews`, shown as counted brews of people who share, with the day of the run. No new item and no read of user partitions for a page view. The app's community answers do not gain the field.
5. **Listing all beans without a table scan per view.** A directory partition `ADMIN_COFFEES`, one row per bean, the bean id as sort key, no other data. The nightly job, which already reads every bean `META` item, writes the rows that are missing (the first run fills it, so there is no migration). Saving a curated entry writes the row in the same transaction, so a coffee added by an admin appears at once; a coffee made by an app user appears after the next night. The list route reads one page of the partition, newest first, and joins the bean, the curated entry, the moderation state and `AGG#ALL` by key. No new table, index, function or fixed fee.
6. **Name and maker** shown, first that exists: the CoffeeDB kept name and roaster on the bean, the curated entry (the draft, so the admin sees what they are editing), the Open Food Facts name and brand (labelled with their source, never copied into an entry), else "no name". A person's own bag name and maker (ADR 0058) are never read. The route returns the typed curated text to admins; this adds one read to the list in ADR 0069 point 5. It is not a new exception to invariant 1: where a text already has a schema in the register it is reused, and the CoffeeDB paths are added to the existing register entry.
7. **State**, two columns. "Shown": visible, hidden or blocked (ADR 0048). "Review": unverified, verified, draft not published, published, published with unpublished changes.
8. **No typed search.** Filters and sorting are selects (shown, review, maker, 5 or more testers, has a picture; newest, name, testers). They work on the rows the page has loaded; the page loads all pages when the view opens. The server takes a cursor and nothing else.
9. **Add and edit** use the existing curated entry, maker and publication routes. The only typed inputs are the coffee name, a new maker's name and the barcode (digits in a fixed pattern). Admins typing name and maker is already allowed (ADR 0060 and its addendum; register entries `curated_name` and `curated_maker_name`), so no owner decision is needed for it. The form prefills properties from the entry, else from the bean's operator or users' picks, never from Open Food Facts. A CoffeeDB bean cannot be edited (409, ADR 0069 point 1); it can be hidden or blocked.
10. **Hide and block** use the existing `bean_states` route with its reason, dry run and audit record. There is no delete.
11. **Pictures**, first that exists (the order of ADR 0088 addendum 2): the curated draft picture, the Open Food Facts copy, the capture fallback picture (only where one exists), else a placeholder. All three are pictures under `catalogue/`, already meant to be shown to users; `GET /admin/photos/{photo_id}` serves them to admins. The screen never shows label photos, contribution photos, raw capture photos, or anything from a person's phone (own bag and brew photos never leave it). CoffeeDB pictures are not shown in this version. Thumbnails load only for rows on screen, at most four at a time.
12. **What it replaces.** M8-T17 (add and edit) is superseded. M8-T16 is superseded: unverified beans are handled from this screen, and the review of contributor submissions is a smaller task (M8-T39). M8-T18 (contributor switch) stays. The views "Moderated beans" and "Unverified beans" stay as they are (the second still shows label photos for review).
13. **Owner (2026-12-24): an admin can upload their own photo of the package on the admin page, in the first version.** This amends ADR 0069 point 6 and closes its open point "a direct picture upload". The rules below are the lead's.
    - **What.** Only the uploader's own photo of the front of the package, with no people in it. Never a brand, shop or web picture. The page says so next to the button.
    - **Which coffees.** A coffee with a curated entry (name and maker saved as a draft). A CoffeeDB coffee cannot have one.
    - **Type and size.** The page turns the chosen image into a JPEG, long edge at most 1600 px and at most 1 MiB (the existing catalogue image limit), lowering quality or size until it fits. The server refuses anything that is not a JPEG, is over 1600 px, or is over 1 MiB after stripping. The presigned upload itself is limited to 8 MiB and 10 minutes, as for tutorial photos (ADR 0092 point 5).
    - **Location and other metadata.** Dropped twice: the browser's re-encoding, and the server's existing `stripJpeg` before the picture is stored. The raw upload goes to the staging prefix `uploads/operator/`, which expires after 1 day; only the stripped copy is written to `catalogue/<new image id>.jpg`.
    - **Who sees it.** Admins while it is a draft. Every app user after "Publish", as `curated.image_id` (shown once M8-T20 is built). No user id or admin name is on the picture; the audit record holds ids only.
    - **Precedence.** A person's own photo of their bag stays first on their phone (ADR 0065). Then the curated picture, which is the upload or a contributor's photo, whichever was set last. Then the Open Food Facts copy, the capture fallback and the drawn bag.
    - **Removal and replacement.** "Remove picture" (the existing `remove_picture`) or a new upload changes the draft; publishing makes it reach users. Unpublishing also takes it away. As with other curated pictures (ADR 0069), the stored file is not deleted by the app: it stays unreferenced and could still be read by someone who has its id. If a picture must truly go (a rights or privacy complaint), its file is deleted by hand (the lead in dev, the owner in prod).
    - **Lawyer.** The question on photos of brand packaging (M8-T29) covers these too and must be answered before prod. No switch of its own.

## Cost

Pay-per-use only, no new resource type. ESTIMATE: one opening of the screen with 1,000 beans is about 20 route requests and some 4,000 small item reads, well under 0.01 USD; the directory is one write per new bean, ever; `brews` adds a few bytes to items already written nightly. Uploaded pictures: at most 1 MiB, typically about 0.3 MB; 1,000 of them are about 0.3 GB, under 0.01 USD a month, plus cents for requests. No new bucket.

## Alternatives

- **A table scan per view:** cost grows with all user data, and the admin role would have to read user items.
- **A second secondary index over beans:** more write cost and a backfill, for one admin screen.
- **A full directory with names and counts written nightly:** a second copy that goes stale after every edit.
- **Counts below 5 for admins:** an exception to invariant 4; the owner said no.
- **A server-side filter or search:** more contract and code for a small list; typed search is forbidden by invariant 1.

## Consequences

- An admin sees a count from 5 raters and may see it change from one night to the next, which can be one person's brew. No user id or name is shown. Accepted: the same holds for the community numbers.
- A coffee added by hand gets its picture by the upload of point 13, after its draft is saved.
- Names and makers edited here reach phones only once the app shows curated entries (M8-T19, M8-T20).

## For the owner (nothing here is built before the answer)

1. **Delete a coffee?** Not planned. People's bags and brews point to it, and blocking already stops new use. Recommendation: no delete, keep hide and block.

Owner, 2026-12-24: coffees are hidden or blocked, never deleted.
