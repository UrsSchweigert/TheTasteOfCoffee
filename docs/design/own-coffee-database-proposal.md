# Own coffee database: proposal

Date: 2026-12-04. Status: wanted by the owner (ADR 0059); the design below is proposed, not decided, and nothing is built.

## Goal
Coffee packages the operator adds and maintains reach every user and supersede Open Food Facts: name, maker, picture, properties. It is also the first step of a retailer listing (docs/08).

## What exists (read from the repository)
- Bean record (`contracts/openapi.yaml`): `picked_attributes` (user), `operator_attributes` (operator, wins), `verified`, a separate `open_food_facts` group, a `roaster` from CoffeeDB.
- Backend: functions to verify or reject a bean and a review queue (`backend/src/repository/`); no operator tool calls them.
- Pictures: upload, metadata strip and serving of catalogue images (ADR 0011, 0016).
- Admin page: designed (ADR 0048, `contracts/admin.openapi.yaml`), not built (M4-T35 to T40 blocked); no route edits a bean's content.
- Text lint: response-only text from `open_food_facts` and `coffeedb` only.

## Data model and precedence
One new group on the bean, `curated`: product name, maker, picture id, revision. Properties stay in `operator_attributes`; taste notes are vocabulary ids.

| Field | Order, first wins |
| --- | --- |
| Name, maker | User's own on their phone (ADR 0058), operator, CoffeeDB roaster (maker), Open Food Facts |
| Properties | User's override on their bag (ADR 0052), operator, CoffeeDB mapping (planned, M7-T19), user picks |
| Picture | User's own label photo on their bag, operator, Open Food Facts copy |

Community numbers keep reading only the operator's properties.

## Licences (for a lawyer; D5 is open)
- Open Food Facts is ODbL with share-alike: type entries from the physical package, never copy or correct Open Food Facts text, keep the groups separate, and give the tool no "copy" button.
- CoffeeDB's terms forbid building a competing index from it (ADR 0053).
- Own pack photos: the photo is the operator's, the pack design is the brand's. Brand or chain images only with written permission; never from shop websites.

## Invariant 1
Names are text and cannot be pick lists (ADR 0006). In the app they stay read-only. The admin API would accept text typed by the operator: **a new exception that needs the owner's decision and an ADR**. Names are not translated.

## Entering and maintaining
- Phone, existing app: scan, pick properties, take the label photo. This already creates an unverified bean with a photo in the review queue.
- Admin page: open the queue, type name and maker, confirm properties, choose the picture, publish; dry run and audit log as in ADR 0048.
- Later: spreadsheet import.

## Pictures and updates
- A display size and a small size, JPEG, no metadata. A straight front photo on a plain background also serves the shelf bag drawing (M2-T156).
- The bean carries a revision; the app re-reads shelf beans during sync (how often it does today was not checked). A new picture gets a new image id.

## Steps (sizes are estimates)
1. ADR and contract: `curated`, text source `operator`, admin routes, precedence. S
2. Admin chain M4-T35 to T40 (the prerequisite; deploy needs the owner's approval). L
3. Backend: write and verify entries, promote a photo, audit, precedence, revision. M
4. Admin page: queue and entry form. M
5. iOS: show by precedence, Open Food Facts credit only when its data is shown, refresh. S to M
6. Spreadsheet import; picture for the shelf bag. S each

Added cloud cost (estimate): cents a month (about 100 MB for 1,000 pictures); admin page 0 to 1 EUR (ADR 0048). No fixed fee.

## What the owner can do now, without code
Collect 30 to 50 common coffees, photograph each front straight on, keep a spreadsheet (barcode, name, maker, properties as printed), decide the invariant 1 exception, ask the lawyer about D5 and pack photos.
