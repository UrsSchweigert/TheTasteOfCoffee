# Companion site audit for the Awin application (M12-T70)

Date: 2026-12-21. Scope: everything in `site/` and every open task that touches it. Status words: fixed in this pass, needs owner, later.
An advertiser on a publisher network judges relevance, quality and trust: real content, a working imprint and privacy page, honest labelling of paid links, and a product that exists.

## Open items and gaps

| Item | Where | Status | Why it matters for an advertiser |
| --- | --- | --- | --- |
| Offers page showed a visible "TODO mark offers as live" line and a thin text | `site/offers/`, `site/de/offers/` | Fixed, then rewritten (2026-12-21): a Highlights and Deals section with three steps, every card Ad / Anzeige, no change to a score or ranking, browser opens the shop and Mokiva passes nothing on; the old "off until you switch them on" promise is gone and no page claims a setting named "Offers" | Disclosure of paid links is the first thing a network checks |
| Home claimed tutorials, "Dial-in help", "Beans like yours", "Your coffee year" and "Freshness reminders" were all "coming soon" or "not in the app yet", but the release notes (34 to 36, 60, 27 to 30, 35) show they are in the app | `site/index.html`, `site/de/index.html` | Fixed: marked "in the test app"; the coach and the widget stay "coming soon" (release notes 68, 73: not visible yet) | A site that understates the product reads as stale. Worth a check by the owner that TestFlight builds include releases 27 to 36 and 60 |
| "Nearby coffee shops (coming soon)" in the free list, but cafés are in Roasters near you (releases 26, 28) | Home en and de | Fixed: mark removed | Same |
| No content beyond the product page | `site/` | Fixed: guides index, dial-in, read a coffee bag, flavour notes, five brew-method family pages (from the app's own tutorial texts), en and de | Advertisers want a site with real coffee content, not only an app page |
| Roasters page | `site/roasters/`, `site/de/roasters/` | Fixed and rewritten (2026-12-21) as "For roasters and shops": coffees get seen, planned Highlights and Deals via Awin (application not approved, nothing is a partnership today), every ad labelled, no pay-to-rank, community numbers from at least 5 people, the planned QR link (ADR 0105), contact route of the imprint | Roasters are the advertisers |
| German tester page used "Sie" although German uses "du" (owner, 2026-12-13) | `site/de/tester/` | Fixed | Consistent voice |
| German privacy page, terms, imprint and credits address the reader with "Sie" | `site/de/privacy/`, `site/de/terms/`, `site/de/impressum/` | Fixed (2026-12-21): all German legal pages use du; a test checks it | Voice |
| No Open Graph tags | all pages | Fixed: og:site_name, type, title, description, locale | Link previews when a page is shared |
| No `og:image`, `og:url`, canonical | all pages | Needs owner: need an absolute address; the domain is not in the repo. Add once the domain is public (a test now pins their absence) | Canonical avoids duplicate-content questions; previews need an image |
| `hreflang` alternates are relative | all pages | Later: search engines ask for absolute URLs; make them absolute with the domain, add `x-default` | Correct language targeting |
| No `sitemap.xml` | `site/` | Needs owner: a sitemap needs absolute URLs. Add with the domain | Discovery |
| No `robots.txt` | `site/` | Fixed: allows all, no domain, no sitemap line (add the `Sitemap:` line with the domain later) | Crawlers expect it |
| JSON-LD (structured data) | all pages | Skipped on purpose: `infra/src/site.ts` has `default-src 'none'` (no `script-src`) and `scripts/site.test.mjs` refuses any `<script>`; a data block would also need absolute URLs | Nice to have, not required |
| App Store link | `site/index.html`, `site/de/index.html` | Fixed for now: the disabled "App Store" button and the TODO comment are gone; no button and no broken link until a store URL exists. Needs owner: add the real link at launch | Awin asks for a store listing |
| TestFlight link was a placeholder with a visible TODO | tester pages | Fixed: the tester pages say invitations go out by email to the contact address; no link | The call to action no longer points nowhere |
| Visible `class="todo"` and `class="draft"` on legal and tester pages | legal and tester pages | Fixed in form (2026-12-21): imprint, privacy policy and terms are final text, en and de, with a dated status sentence (closed test; not yet built items are marked "from the first release"). A test fails on any TODO, `todo` or `draft` class. Still needs the lawyer's review (M18-T10, M19-T13); `site-sync.sh prod` no longer holds these pages back, so the owner decides when to publish | An imprint and privacy policy must be live for an application |
| Imprint: phone, VAT id, consumer dispute sentence | imprint pages | Fixed: both emails, no phone, no VAT id (owner defaults), the consumer dispute sentence is in | Required by law and by Awin |
| Photo credits section said "will be listed" with a TODO | credits pages | Fixed: the section is removed; the page lists OFF, CoffeeDB and GeoNames. The site pictures are AI-generated (see `site/assets/art/README.md`) | Visible gap |
| Privacy and terms meta descriptions said "draft" | privacy, terms | Fixed | Shows in search results |
| Page titles use "X: Mokiva" on old pages and "X | Mokiva" on new ones | Later (cosmetic) | Consistency |
| `coffeeDB (planned)` on credits and "Coffee data comes from coffeeDB" on home | credits, home | Needs owner: wording to match the CoffeeDB agreement status (issue on CoffeeDB reply); prod switch is off | Truthful sourcing |
| Whether the free "roasters near you" claim still holds: release note 59 says the roaster lists come with a subscription | home en and de ("Discover") | Needs owner: check the page against the current app | Truthfulness |
| Founder or maker text | home, roasters | Needs owner: today only "an independent developer in Germany" and the imprint. A short personal text and a photo build trust | Advertisers look for a real person behind the site |
| Roaster-facing data wording: combined numbers (at least 5 people) may be used in talks with roasters (ADR 0087); the roasters page and the privacy policy say so and promise nothing about a person | roasters pages, privacy | Needs lawyer (privacy checklist, section Offers) | Avoids a promise the policy may not support |
| Wording of the label under an offer ("may earn a commission") is the lawyer's (M12-T4) | offers pages | Needs lawyer: the page explains the rule in its own words | Disclosure wording |
| Backlog: M12-T40 to T42 (QR link domain, `site/c/<id>/` pages, apple-app-site-association, M12-T76) | later `site/c/`, `site/.well-known/` | Later: not built; the page list test must be extended when T42 adds pages | Roaster QR codes are a future site feature |
| Backlog: M18-T10 (final legal texts), M18-T11 (prod deploy), M18-T12 (retire old page) | owner tasks | Needs owner | Site must be live for an application |
| Traffic and users | n/a | Needs owner: no figures are claimed anywhere; Awin may ask for traffic. The guides are the way to earn some | Honest |
| Mobile check at 320 px | all | Partly checked: headless Chrome on this Mac cannot go below about 500 px wide, so 390 px shots show the layout clipped by the tool, not by the site. The grids use `minmax(0, 1fr)` and `auto-fit`; check on a phone | Responsive |

## Pass of 2026-12-24: the advertiser's view

- The offer label on the site is "Werbung" in both languages, as in the app (ADR 0113, `offers.label.werbung`); the site said "Ad" / "Anzeige" before. The privacy page and the terms still say "Ad" / "Anzeige" and "two rows, Highlights and Deals": they are legal texts and wait for their own change.
- Awin fills the Deals list only; "Highlight of the day" is editorial and never paid (owner, 2026-12-22). The home, offers and partner pages say "Deals", not "Highlights and Deals". No ADR records the daily Awin scan or this rule yet. The planned offer cards on a coffee's page and a bag's page (ADR 0093 point 8, ADR 0113; M12-T13, T14; behind the offers switch, not built) are named on the offers and partner pages. The scan, the counting and the redirect are written as future.
- The roasters page (`site/roasters/`, menu "For shops and roasters") is the page for advertisers: a status line, an "At a glance" list (product, audience, price, no user numbers, placement, label, network, data), where an offer appears and how a tap reaches the shop (no cookie, no sub-id, the phone's browser), equipment offers marked as not decided, data, guides, the QR link and contact. German addresses merchants with du, like the page before.
- Still for the owner: audience figures after launch, an App Store link, a founder text or photo, whether equipment offers are wanted, and the privacy and terms wording for Werbung and the Deals list.

## What was verified true against the app

Release notes 26 to 28 (roasters, cafés), 27 and 30 (tutorials with a picture for every step, 13 methods in `contracts/reference/tutorials.v1.json`), 34 (Next time card), 35 (coffee year, free method tutorial), 36 (freshness reminders), 60 (Beans like yours). Not yet visible: the coach (68, 73) and the widget (backlog L1/M12-T28), deals (planned, M12-T73).
