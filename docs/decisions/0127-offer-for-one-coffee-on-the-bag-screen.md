# 0127 An offer for one coffee on the bag screen, from the shop feed

- Status: accepted (owner decision of 2027-01-01); contract, server and app built; not deployed; dev first; prod stays off with Deals
- Date: 2027-01-01
- Decided by: owner (build the parked offer for one coffee as a card on the bag screen from the Awin feed we already scan; barcode match only, never by name; "Werbung"; a button "Buy again at <shop>"; the current deal's text and code where one applies; no price; only with the offers switch, signed in and the server switch on; no effect on ratings, rankings or aggregates; no CoffeeDB; a small pay-per-use cost, no fixed fee); lead (everything else, ADR 0014)
- Supersedes in part: ADR [0121](0121-deals-from-a-daily-awin-scan.md) ("the one offer per coffee is parked"); ADR [0081](0081-affiliate-and-roaster-offers.md) for this card: (e) "one neutral rule" (one shop only today), (k) is untouched, (l) no `shown` or `tapped` events

## Context
The offer for one coffee (M12-T13, T14) was parked because nothing named a source. Roastmarket's Awin product feed (ADR 0122) has `ean`: about 1,368 coffees in stock, 1,309 distinct barcodes in dev. Only the bags of current deals are stored today.

## Decision

### 1. The app matches, the server is not asked about a coffee
`GET /offers/coffees` (contract 0.62.0; token, no request field) answers every coffee a listed shop sells: `barcode`, `placement_id` (`awino_<feed product id>`), `shop`, and `deal_id` where a deal applies. The app compares the barcodes of its own bags on the phone. Barcode only, never a name.

So the server never learns which coffees a person has, also in local-only mode (ADR 0112), where the card therefore works too. It works for a bag whose bean the server does not know yet, because the barcode is on the phone. A bag without a barcode has no card. The parked `GET /beans/{bean_id}/offers` is not used (it needs a server bean and tells the server the coffee); it stays as it is for direct roaster deals (M12-T44). `GET /offers/status` is unchanged.

### 2. What the scan stores
One more item, `AWIN_DEALS` / `OFFERS`: `scanned_at` and one compressed (gzip) binary attribute with, per coffee, barcode, feed product id, shop, our link to the product and the deal that applies. No name, brand, picture or price.

- A coffee is listed if its feed line passes the same filter as a bag (category, in stock, for sale, allowed hosts; no pads, capsules, instant or drip bags), has a usable `ean` that no other product of the feed shares (ADR 0124 point 1), and its merchant has a shop id. At most 5,000, lowest product id first.
- `deal_id` is the oldest running deal of that merchant whose title names the product's brand (the bag rule, ADR 0122 point 1; the caps of 12 and 36 do not apply). A deal that names no brand is attached to nothing: we cannot tell that it applies.
- It is replaced as a whole once a day, after the feed is read and before the pictures. Comparing with the stored item would cost a read and `scanned_at` would have to be written anyway (an update is billed by the size of the item), so there is no diff.
- A list older than 72 hours reads as empty. No new feed download, table, function or schedule.

### 3. Shop name
`shop` is the API enum `offer_shop` (`roastmarket`), a protocol code and no text, mapped from the merchant id in the backend. The app's string catalogue holds the name. It is not a coffee vocabulary list, so there is no new vocabulary version. A new merchant is a contract change, as it is already a reviewed change (ADR 0121 point 1). With a second merchant, two shops can sell one barcode: then a neutral rule is needed, decided then.

### 4. Free text
The route holds none. The card's deal title and code come from `GET /deals`, and exception (8) of invariant 1 already covers them "to people who switched offers on in the other offer cards". No product name or brand is served or shown by the card. No exception is added and the register does not change.

### 5. The card
On the person's own bag screen (finished bags too), only when all hold: signed in; the offers switch is on (`OffersState.on`, so not while the build switch is off); the bag's barcode is on the list. The label "Werbung" and the commission note; "Buy again" with a button "Buy again at Roastmarket"; if `deal_id` names a deal that `GET /deals` answers and whose day has not passed, its title, its code with "Copy code" and "Valid until". No price, picture or product name. Never on a shelf, in a list, a ranking, search, a widget or a notification.

The subscriber's switch "Deals and Roaster of the month" (ADR 0123) does not govern this card; the offers switch does. With the offers switch off the app makes no request for the list.

### 6. Redirect and counting
`GET /go/awino_<id>` (no token, no user id) redirects to the stored link while the server switch is on, the list is at most 72 hours old and the address passes the host check. All such taps count `opened_in_store` on one counter, `awin_offers`, per UTC day, under `GO_DAILY_CAP`: not on a coffee, so no count says which coffee was opened. The app sends no `shown` or `tapped` for this card. A removed deal takes its text off the card at the next request but not the coffee's link, which is not part of the deal.

### 7. Cost
No new resource and no fixed fee. Each server instance keeps the list it read for 60 seconds (unknown ids of the redirect, which needs no token, included), so repeated calls do not read and unpack it again; the switch is checked as before. One write of well under 200 KB a day (under 0.01 USD a month). The list is about 120 KB per read, which the app does at most once a day and only for a person with offers on who opens a bag with a barcode: under 0.01 USD a month now, about 0.20 USD a month if 1,000 people do so on 10 days each.

## Alternatives
- Ask the server per barcode: smaller answers, but the server would be told which coffees a person looks at, and local-only mode could not use it.
- One item per barcode: about 1,300 items to compare or write daily, for no gain.
- Serve the shop name as feed text: would widen exception (8).
- A vocabulary list of shops: a whole new vocabulary version for one protocol code.
- Match by name: the owner said barcode only.

## Consequences
A wrong `ean` in the feed offers the wrong coffee. No admin action removes one coffee; only the server's offers switch stops the cards. The app keeps the list for the rest of the UTC day, so the switch reaches a phone's kept list within a day; until then a card may still show, and its button answers 404. A coffee sold out during the day is still offered until the next scan. Signed-in people can read the list of the shop's barcodes. Only the pack size with that barcode matches.

## Gates and lawyer questions
Prod has no feed, so nothing shows there. Before prod: may the feed's barcodes and links be used for a card on a person's own coffee (M12-T4); the companion site's texts name the card (M12-T93). Tasks M12-T105 to T107.
