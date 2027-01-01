# 0124 A deal's coffee can go on the person's shelf

- Status: accepted (owner decisions of 2026-12-31); contract and server done (not deployed), app built (M12-T98); dev first, prod stays off with Deals
- Date: 2026-12-31
- Decided by: owner (add the coffee to the shelf from the bag's detail sheet; keep the shop's name and picture for that bag on the phone, used where the coffee has none of its own; rate it with the same options as any shelf coffee, community numbers included; "shown only" of text exception (8) widened for this); lead (everything else, ADR 0014)
- Supersedes in part: ADR [0122](0122-bag-shelf-for-deals.md) points 2 and 8 ("shown only")

## Context
ADR 0122 shows bags of the coffees on offer. A person who buys one should be able to rate it. Roastmarket's Awin product feed (118039) has a column `ean`; on 2026-12-31 it held a distinct barcode for 1,351 of 1,411 coffees in stock. So a deal's coffee can take the path of a scanned barcode.

## Decision

### 1. The barcode
`DealBag.barcode` (optional, contract 0.61.0), the same `Barcode` schema as everywhere: digits only, machine data. The server takes the feed's `ean` when it is 12 or 13 digits with a correct check digit, or 14 digits starting with 0 (the 0 is dropped), and serves the 13-digit form. Anything else (EAN-8 included, which the app does not read either) is left out and the bag is served without it. So are a barcode of all zeros and one that two or more products of the same feed carry, shown or not: neither says which coffee it is.

### 2. Adding it
The bag's detail sheet has "Add to shelf". If a bag that is not finished on the person's shelf has the same barcode, the button reads "On your shelf" and opens that bag.

With a barcode the app runs the flow of a scan, from the lookup on:

| Lookup | What the person does |
| --- | --- |
| The catalogue has the barcode | The usual confirm screen; Save. |
| Only Open Food Facts has it | The usual confirm screen for that hit; Save, or "Not my coffee". |
| Neither has it (or "Not my coffee") | The describe screen with the barcode and **without the label photo section**; every pick is optional; Save, then the bag. The app goes there at once, without the "nothing found" card. |
| The lookup cannot answer, or local only | As after a scan (ADR 0112): the bag goes on the shelf now and the bean is looked up or created later. The later question can be skipped; no photo is needed. |

Nobody needs to hold the bag: `POST /beans` needs only the vocabulary version and the attributes, which may be empty. No route or server rule changes.

Without a barcode the app opens the normal "no barcode" add (describe the coffee, and the "No barcode?" entry where it is offered), with the same name and picture.

### 3. Community numbers
The bean is an ordinary catalogue bean: everyone with the same barcode, from a deal or from a scan, rates the same one, and its community numbers appear after 5 raters (ADR 0111), with the same entitlement and give-to-get rules. An unverified bean has them too; only the rankings by origin, process and roast level wait for the operator's check. A bag added **without** a barcode makes its own bean when described, so it will in practice never reach 5 raters.

### 4. Name and picture: the shop's fill the gaps, on the phone only
Owner, 2026-12-31: "in case the barcode is not known/does not have info or a picture- use the picture from awin". The catalogue's (or Open Food Facts') name, maker and picture win wherever there is one. The shop's are used only for what is missing, field by field, also with an unknown barcode and without a barcode.

- **Name and maker** (the fields of ADR 0058). When the bag is saved: the shop's `product_name` becomes the own name only if the coffee has no name, and its `brand` the own maker only if the coffee has no brand or maker. Both cut to 40 characters, at the last word that fits (a single longer word is cut at 40). The app cuts shop text only; typed text is still refused, not cut. The person can change or clear them by the rules of ADR 0058.
- **Picture.** When the bag is saved the app keeps the deal's picture for that bag as its own file, apart from the person's own photo, with the protection of `BagLabelPhotoStore` (on the device, excluded from the device backup). It ranks **last**: the person's own photo, then the curated picture, then the Open Food Facts picture (or any other catalogue picture the bag shows), then the shop's. So a catalogue picture that appears later takes over by itself. It is **never** put in the label photo upload queue or a contribution. No picture to be had: the bag is saved without one.

A bag saved while the lookup could not answer gets the shop's name and maker at once. If the lookup later finds some, the stored ones stay, as for a typed name today, until the person clears them.

No new store field. None of the three is ever sent, synced, exported, uploaded, aggregated, logged or shown to anyone else; no request holds shop text. They stay when the deal ends, and go with the bag, the account's local data or a reinstall (the picture also with a restore from backup). A second device shows the catalogue's name and picture or none. What the app sends is what it sends for any bag: the barcode, vocabulary ids and the bag's own values.

### 5. Invariant 1
Owner decision of 2026-12-31: exception (8) is widened from "shown only" for this case; exception (3) says where the two values may start from. No exception is added. The exact wording is in `docs/design/claude-md-proposed-changes.md` section 5; the lead makes the CLAUDE.md edit. Register: `awin_bag_text` and `own_bag_name_and_maker` name this ADR.

## Consequences
- A wrong `ean` in the feed puts the rating on the wrong coffee. There is no check against it; the confirm screen shows the catalogue's or Open Food Facts' coffee where there is one, and a brew can be moved to another bag (ADR 0104).
- Pack sizes have their own barcodes, so they are separate beans, as with scanning.
- The catalogue gets unverified beans without a label photo, which the operator has less to verify with.
- A lookup from a deal counts against the person's daily Open Food Facts cap, like a scan.
- "On your shelf" works only for bags with a barcode.
- Adding a bag counts nothing for the deal: no click, no event.

## Alternatives
- A server route that makes a bean from a deal bag: a second path, and it would copy shop text into the catalogue.
- Upload the shop's picture as a label photo: other people would see the merchant's picture through us; not wanted.
- A separate "deal coffee" record on the phone only: no community numbers, which the owner asked for.
- Raise the 40-character limit for shop names: a change of exception (3) for little gain.
- Write the shop's picture as the bag's own photo: it would hide the catalogue's picture, which the owner wants to win.

## Cost
No new resource and no fixed fee. A few more lookups and beans.

## Gates
Built dark with Deals. The lawyer is asked about keeping the shop's picture and name on the phone under the affiliate terms (checklist) before prod. Tasks M12-T96 to T98.


## Note 2026-12-31 (M12-T98)
The shop picture also goes when the bag is put on another coffee, as the own photo does.

## Note 2026-12-31 (M12-T99, M12-T100)
The shop's picture is mostly a studio photo, so the app asks no foreground mask for it. The product is what differs from the even border colour (rows and columns with little of it, such as a drop shadow, do not count). The label is cut from well inside that box, around the largest words where any are read, else above the middle; the bag's colour is the pack's own, read at the box's edges beside the print (the second colour from inside). The label grows, up to the box, so that no large line of text is cut (M12-T103). The studio background never gets onto the bag. Without an even border the picture's centre is used. A bag with a shop picture is never bare. A catalogue coffee's bag shows the shop's look whenever the coffee's picture cannot be had (read refused or failed, no connection), until a later refresh gets it.

## Note 2027-01-01 (M12-T101)
Owner: shop names on the shelf were too long. Before the cut of point 4, the shop's product name loses pack sizes, parts that only say the form (whole or ground) and leftover separators; the line stays as it was if nothing else is left. The maker, the deals' own list and names already stored are unchanged.
