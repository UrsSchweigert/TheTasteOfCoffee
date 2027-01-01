# 0122 A shelf of bags for the deals, inside Deals and on the title screen

- Status: accepted for the design (owner decisions of 2026-12-30); not built; dev stage first; prod stays off until M12-T4 and M12-T47; points 2 and 8 ("shown only") superseded in part by ADR [0124](0124-a-deals-coffee-on-the-shelf.md)
- Date: 2026-12-30
- Decided by: owner (bags of the coffees of brands on offer, real product pictures on the app's wooden shelf, the detail with a button to the product, "Werbung", text exception (8) extended to product name and brand, no daily picks, the shelf also on the title screen for people with offers on, the estimated cost accepted: under 0.10 USD a month now, about 1 USD a month at 1,000 active users); lead (everything else, ADR 0014)
- Supersedes in part: ADR [0121](0121-deals-from-a-daily-awin-scan.md) point 6 (no deal content on the title screen); [0113](0113-offers-switch-and-the-deals-row.md) point 3 (nothing paid outside the Deals list and the offer cards); [0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md) point 8 (no picture in a deal, and "no card on the shelf until the lawyer has answered and the owner has decided": the owner has now decided the title-screen shelf for people with offers on, built dark in dev; the lawyer's answer still comes before prod)

## Context
The Deals list (ADR 0121) is text only. The owner wants to see the bags that are on offer. Roastmarket DE has an Awin product feed (feed id 118039, gzip CSV, about 340 KB and 3,110 products on 2026-12-30) with names, brands, shop links and white-background product photos. The feed needs a feed key, which is part of the download address.

The owner first asked for the shelf only inside Deals, then (same day) also on the title screen. "Awin fills only the Deals list; Highlight of the day stays editorial" (2026-12-22) stays: there are no daily picks, and no coffee appears unless its brand is in a running deal.

## Decision

### 1. Which bags
- After it wrote the deals, the daily scan reads the feed. A product is a candidate if its `merchant_category` is exactly `Retail Kaffee`, `Speciality Coffee`, `Retail Eigenmarke` or `Specialty Eigenmarke`, it is in stock and for sale, it has an id, a name, a brand and a picture, and its shop link passes the scan's destination check.
- A deal **names** a brand when the brand, lower-cased, without accents and without anything that is not a letter or digit, equals one to four neighbouring words of the deal's title joined the same way. So "MilleSoli" finds "Mille Soli" and "Tre Forze!" finds "Tre Forze", and a short brand is never found inside another word. Only the title is read. A brand under 3 characters, or the shop's own name, never matches. A title with "außer", "ausser", "ausgenommen" or "ohne" gets no bags.
- A deal that names no brand (for example an end-of-year sale) keeps its card without bags.
- Only deals that are running at the time of the run (started, not ended, not removed) get bags; the others are left out before the 36 are chosen.
- A product belongs to one deal only: the oldest of those deals that names its brand. A newer deal naming the same brand does not show it. When the owning deal ends or is removed, its bags go at once and the next scan may give the product to another deal.
- At most 12 bags per deal and 36 in all. Inside a deal the named brands take turns, each by product id, one product per picture address. When the 36 are shared, the deals take turns, oldest first. Price, commission and counts never order anything.

### 2. What is shown
- Product name (at most 100 characters) and brand (at most 40), cleaned and cut as deal texts are (ADR 0121 point 3); plain text, response only.
- **No price**: a stored price would be up to a day old, and a wrong price in an advertisement is worse than none. The shop page shows it.
- A picture, and in the detail the deal (title, code with "Copy code" if any, "Valid until") and a button that opens that product. The discount is in Awin's title; there is no structured discount field.

### 3. Pictures
- The server downloads the pictures of the chosen bags only, from `merchant_image_url` on the listed picture host (`s.roastmarket.de`): `https`, no redirect, JPEG only, at most 500 KB, metadata stripped. Stored in the photo bucket under `deals/<image id>.jpg`; an unchanged address keeps its copy; a copy no longer listed is deleted (noncurrent versions expire after 1 day).
- The app reads them from our API with the token (`GET /deals/pictures/{image_id}`). It never contacts Roastmarket by showing a shelf. No new distribution.
- The photos are on white. The app cuts the bag out on the phone with the maker it already uses for catalogue pictures, so it can stand on the shelf; if that fails, the picture stands as a small white card. The server never edits the picture.
- The phone may keep the pictures in its cache folder while the server still lists them.

### 4. The link
The server builds it like the deal link: `cread.php` with the merchant id, our publisher id and, as destination, `merchant_deep_link` on an allowed shop host, with its `channable` parameter removed and nothing added. A bag has the placement id `awinp_<aw_product_id>` and is opened through `GET /go/{placement_id}`; the tap counts `opened_in_store` on its deal's counter. No new counter and no user id.

### 5. Serving and removal
Bags are answered inside their deal in `GET /deals`, only while the deal is served (switch on, current, not removed) and the bag list is at most 72 hours old. Removing a deal removes its bags and their links. The phone drops a deal whose "Valid until" day has passed.

The admin page shows no bags and cannot remove one. If a brand match is wrong, the only action is to remove the whole deal.

The app's placement events `shown` and `tapped` always use the deal's `awin_` id, never a bag's. "Open product" records `tapped`, as "Open shop" does; opening a detail or the list from a shelf records no `tapped`.

### 6. Inside Deals
Each deal with bags shows them on the shelf drawing (`TitleShelfBack`, `TitleShelfFront`, `TitleBagShadow`) under its card. A tap on a bag opens its detail (point 2). The list carries "Werbung" as before.

### 7. On the title screen
- With the offers switch on, a signed-in person, the build switch `lawyerPreviewConsent` on and at least one bag: the shelf stands where the Deals row is, with "Werbung" and "Deals" above it, at most 12 bags (the deals take turns, oldest first). A tap on a bag or on the shelf opens the Deals list, never the shop directly.
- Otherwise the row stays exactly as ADR 0121 point 6: **no advertising and no deal picture is shown without the switch**, and no `GET /deals` or picture is requested from the title screen.
- First run (no bags and no brews of the person's own): the row, not the shelf, so advertising bags are not the only bags on a new shelf.
- It takes the place under "Highlight of the day", and that place while the highlight shows nothing. The board has a fixed height: loading pictures never moves content.
- Row or shelf is decided when the title screen appears (start, return from another screen, return to the foreground), from a yes or no "there were bags" kept from the last read; it never changes while the screen is on view. With a yes, the board's height is reserved from the first frame. If the read then brings no bags or fails, the row is drawn at the top of that reserved space until the next appearance. With a no or unknown, the row stays until the next appearance. At accessibility text sizes the label and heading grow and wrap; product names are not drawn on this shelf (VoiceOver reads them after "Werbung"). On small phones the shelf scrolls sideways and keeps the height of the other title-screen shelves' rule.
- Any error, no answer or an empty answer: the row.

A consequence of ADR 0113 point 3 is that one tap on the row, which turns offers on without a confirm sheet, now also leads to pictures on the title screen afterwards. The switch in Settings turns both off.

### 8. Invariant 1
Owner decision of 2026-12-30: text exception (8) also covers each shown coffee's product name and brand from Roastmarket's Awin product feed: shown only, response only, never typed, never accepted from a client, never in an aggregate. No exception is added. The register entry, the contract markers and the wording of exception (8) in CLAUDE.md change together in the contract task M12-T85, because the register check needs the contract paths. Proposed wording, after the current text of (8): "; and, for the bags of the deals shelf, each shown coffee's product name and brand as written in the merchant's Awin product feed, cut to a length limit set in the contract, response only, shown only, never typed by anyone here, never accepted from any client, never in an aggregate (ADR 0122)".

### 9. The feed key
SSM SecureString `/cupmark/<stage>/awin-feed-key`, standard, created by the owner. Only the scan's role reads it. The download address holds the key, so the address is never logged, stored or put in an error; errors are fixed words. The host is fixed in code, the feed id is a stage setting, and no redirect of the download is followed. With no key the deals work and there are no bags. A failed or oversized feed keeps the last bag list (which ages out after 72 hours) and fails the run after the deals were written, so the alarm sees it.

## Gates and lawyer questions
Built dark as Deals is. Prod has no publisher id, no schedule, no switch and no feed id. Before prod the lawyer (M12-T4) and the owner answer: (a) may we show Roastmarket's product pictures and names under the programme terms, keep copies, and cut out the background; (b) advertising with pictures **on the title screen**, labelled "Werbung", for people who switched offers on, also by the one tap on the row; (c) is showing products without a price acceptable; (d) the brand names. The companion site's Deals and privacy texts are updated before prod (M12-T93).

## Alternatives
- Load pictures from Roastmarket on the phone: its server would see every person who opens the screen.
- Cut out the background on the server: a changed copy of the merchant's picture, more code and cost.
- A model to match brands: a cost per deal for a match that words can make.
- A second Lambda for the feed: keeps the two secrets apart, but needs a second schedule and a read of the deals; the failure order in point 9 is enough.
- Daily picks, or bags without a deal: rejected by the owner.

## Cost and invariants
One run a day of about a minute at 512 MB, 36 small objects, a free-tier sized amount of storage, standard parameter: under 0.10 USD a month now. Reads of pictures are the part that grows: about 1 USD a month at 1,000 active people with the phone cache. No fixed fee, no new resource type, no dependency (the CSV reader is ours), eu-central-1, `cupmark-` names. User ids appear in no deal path.

## Consequences
A wrong brand match shows the wrong bags until the next run or until the deal is removed. A product sold out during the day stays on the shelf until the next run. Tasks M12-T85 to T93.

## Addendum, 2026-12-30: the title screen shelf reworked (owner)
Replaces point 7 where it says otherwise. The Deals list (point 6) and the row without bags (with "Werbung") are unchanged, and offers off still shows nothing of the shelf. Later the same day ADR [0123](0123-deals-without-the-offers-switch.md) replaced the offers-switch condition, here and in point 7 below: the shelves show without the switch.

1. No head above the shelf: neither "Werbung" nor "Deals". Changed by the owner on 2027-01-01 (M12-T102): the head "Deals" stands above the shelf again, like the "Roaster of the month" head; the labels under the bags stay.
2. At most 3 bags, those with the highest percentage saving. The saving is read from the deal's title; a title without a percentage or with an "up to" wording ("bis zu", "up to") has none, ranks last and has no marker. Deals with the same saving take turns in the server's order. Lead's reading, to err on the side of no claim: a range ("10-20%") and two different percentages also count as none, and a content share ("100% Arabica", "99,9% koffeinfrei") is not a saving.
3. Each bag carries the product name (verbatim, at most two lines, truncated) and, with a saving, a marker such as "−10%".
4. Under each bag a small label "Affiliate-Link" (en "Affiliate link") stands instead of "Werbung". The owner chose this wording over "Werbung · Affiliate" after being told of the legal risk: German advertising law asks for a clear marking as advertising, and "Affiliate-Link" alone may not count. It goes to the lawyer before real users (checklist, bag shelf question). This departs from ADR 0113 point 2 for this shelf only.
5. A tap on a bag opens the bag's detail sheet, the same as in the Deals list (with "Werbung" and "Open product"), with one more button "More deals" that closes it and opens the Deals list. The button is on this sheet only. A tap elsewhere on the shelf opens the Deals list. "Open product" records `tapped` for the deal.

VoiceOver reads per bag: the affiliate label, brand, product name, saving. The board keeps a fixed height: two name lines are reserved. The companion site's texts (M12-T93) must describe this labelling before prod.

### A second shelf: "Roaster of the month" (owner, 2026-12-30)
6. A running deal whose title says "Röster des Monats" or "Roaster of the month" (any letter case) and that has bags gets its own shelf below the deals shelf, headed "Roaster of the month" / "Röster des Monats", without the shop name (owner). Up to 3 of its bags, the same bag design, detail sheet and "More deals". Of several such deals the oldest is taken; the others stay on the deals shelf. Its bags are left out of the deals shelf, whose 3 come from the other deals. With only that deal there is only this shelf; with no bags at all, the row.
7. The rules of the deals shelf hold: offers off showed neither (replaced by ADR 0123); decided on appear; one yes or no per shelf is kept, nothing about a deal; heights are reserved (the head included); a reserved shelf that gets no bags stays empty until the next appearance; `shown` counts with the deal's `awin_` id.
8. This Awin-fed shelf is separate from the editorial "Highlight of the day", which stays as it is. The decision of 2026-12-22 ("Awin fills only the Deals list; Highlight stays editorial") is changed only by adding this labelled shelf (and the deals shelf before it). No server or contract change. It goes to the lawyer with the labelling question.

## Note, 2027-01-01: only coffee in a bag or tin (owner; M12-T104)
Point 1 also leaves out pads, capsules, instant coffee and drip-coffee bags. The feed's coffee categories hold them, so only the product name tells: a product is no candidate when its name has one of these as a whole word, in any letter case: pad, pads, kapsel, kapseln, capsule, capsules, E.S.E., instant, löslich (also with an ending, as in "löslicher"), solubile; the compounds Kaffeepad(s), Kaffeekapsel(n), Instantkaffee, Instantcoffee; and "Drip Coffee" or "Drip Bag(s)" (a bare "drip" does not count). A word that only contains the letters ("Padre", "Paderborn") does not count, and neither does a compound that is not listed here. The filter runs before the choice, so other products take the places; a bag published earlier goes, with its picture copy, at the next scan that reads the feed.
