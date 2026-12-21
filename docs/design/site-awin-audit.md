# Companion site audit for the Awin application (M12-T70)

Date: 2026-12-21. Scope: everything in `site/` and every open task that touches it. Status words: fixed in this pass, needs owner, later.
An advertiser on a publisher network judges relevance, quality and trust: real content, a working imprint and privacy page, honest labelling of paid links, and a product that exists.

## Open items and gaps

| Item | Where | Status | Why it matters for an advertiser |
| --- | --- | --- | --- |
| Offers page showed a visible "TODO mark offers as live" line and a thin text | `site/offers/`, `site/de/offers/` | Fixed: a true status sentence (offers are not live yet), the Ad / Anzeige rules, opt-in, no effect on score or ranking, plain links | Disclosure of paid links is the first thing a network checks; a visible TODO looks unfinished |
| Home claimed tutorials, "Dial-in help", "Beans like yours", "Your coffee year" and "Freshness reminders" were all "coming soon" or "not in the app yet", but the release notes (34 to 36, 60, 27 to 30, 35) show they are in the app | `site/index.html`, `site/de/index.html` | Fixed: marked "in the test app"; the coach and the widget stay "coming soon" (release notes 68, 73: not visible yet) | A site that understates the product reads as stale. Worth a check by the owner that TestFlight builds include releases 27 to 36 and 60 |
| "Nearby coffee shops (coming soon)" in the free list, but cafés are in Roasters near you (releases 26, 28) | Home en and de | Fixed: mark removed | Same |
| No content beyond the product page | `site/` | Fixed: guides index, dial-in, read a coffee bag, flavour notes, five brew-method family pages (from the app's own tutorial texts), en and de | Advertisers want a site with real coffee content, not only an app page |
| No page for roasters and coffee shops | `site/roasters/`, `site/de/roasters/` | Fixed: new page, contact route is the one in the imprint | Roasters are the advertisers; they need to see what the app is and that nothing is pay-to-rank |
| German tester page used "Sie" although German uses "du" (owner, 2026-12-13) | `site/de/tester/` | Fixed | Consistent voice |
| German privacy page, terms and credits address the reader with "Sie" | `site/de/privacy/`, `site/de/terms/` | Needs owner/lawyer (wording of legal pages left unchanged in this pass) | Voice mismatch inside one site |
| No Open Graph tags | all pages | Fixed: og:site_name, type, title, description, locale | Link previews when a page is shared |
| No `og:image`, `og:url`, canonical | all pages | Needs owner: need an absolute address; the domain is not in the repo. Add once the domain is public (a test now pins their absence) | Canonical avoids duplicate-content questions; previews need an image |
| `hreflang` alternates are relative | all pages | Later: search engines ask for absolute URLs; make them absolute with the domain, add `x-default` | Correct language targeting |
| No `sitemap.xml` | `site/` | Needs owner: a sitemap needs absolute URLs. Add with the domain | Discovery |
| No `robots.txt` | `site/` | Fixed: allows all, no domain, no sitemap line (add the `Sitemap:` line with the domain later) | Crawlers expect it |
| JSON-LD (structured data) | all pages | Skipped on purpose: `infra/src/site.ts` has `default-src 'none'` (no `script-src`) and `scripts/site.test.mjs` refuses any `<script>`; a data block would also need absolute URLs | Nice to have, not required |
| App Store link: "App Store coming soon" disabled button and the comment `TODO store link` | `site/index.html`, `site/de/index.html` | Needs owner: real link once the app is live (the application wants an App Store listing). The comment is pinned by a test, keep until then | Awin asks for a store listing |
| TestFlight link is a placeholder `TESTFLIGHT-CODE-GOES-HERE`, with a visible TODO | tester pages | Needs owner (public TestFlight link) | The main call to action is a dead link today |
| Visible `class="todo"` and `class="draft"` on privacy, terms, imprint, credits (and tester) | legal and tester pages | Needs owner and lawyer (M18-T10, M19-T13): `site-sync.sh prod` holds back privacy and terms while they carry draft markers, so prod has no privacy policy page, which Awin requires | Without imprint and privacy policy live, the application is likely refused |
| Imprint draft: phone, VAT id, consumer dispute sentence | imprint pages | Needs owner and lawyer | Required by law and by Awin |
| Photo credits section says "will be listed", TODO | credits pages | Needs owner: list credits or remove the section. The site pictures are AI-generated (see `site/assets/art/README.md`) | Visible gap |
| Privacy page meta description says "draft" | privacy, terms | Needs owner with the lawyer text (M18-T10) | Shows in search results |
| Page titles use "X: Mokiva" on old pages and "X | Mokiva" on new ones | Later (cosmetic) | Consistency |
| `coffeeDB (planned)` on credits and "Coffee data comes from coffeeDB" on home | credits, home | Needs owner: wording to match the CoffeeDB agreement status (issue on CoffeeDB reply); prod switch is off | Truthful sourcing |
| Whether the free "roasters near you" claim still holds: release note 59 says the roaster lists come with a subscription | home en and de ("Discover") | Needs owner: check the page against the current app | Truthfulness |
| Founder or maker text | home, roasters | Needs owner: today only "an independent developer in Germany" and the imprint. A short personal text and a photo build trust | Advertisers look for a real person behind the site |
| Roaster-facing data wording: ADR 0087 lets combined numbers (at least 3 people) be used to negotiate deals with roasters; the roasters page only says what the app shows readers and promises nothing more | roasters pages | Needs lawyer (privacy checklist, section Offers) | Avoids a promise the policy may not support |
| Wording of the label under an offer ("may earn a commission") is the lawyer's (M12-T4) | offers pages | Needs lawyer: the page explains the rule in its own words | Disclosure wording |
| Backlog: M12-T40 to T42 (QR link domain, `site/c/<id>/` pages, apple-app-site-association, M12-T76) | later `site/c/`, `site/.well-known/` | Later: not built; the page list test must be extended when T42 adds pages | Roaster QR codes are a future site feature |
| Backlog: M18-T10 (final legal texts), M18-T11 (prod deploy), M18-T12 (retire old page) | owner tasks | Needs owner | Site must be live for an application |
| Traffic and users | n/a | Needs owner: no figures are claimed anywhere; Awin may ask for traffic. The guides are the way to earn some | Honest |
| Mobile check at 320 px | all | Partly checked: headless Chrome on this Mac cannot go below about 500 px wide, so 390 px shots show the layout clipped by the tool, not by the site. The grids use `minmax(0, 1fr)` and `auto-fit`; check on a phone | Responsive |

## What was verified true against the app

Release notes 26 to 28 (roasters, cafés), 27 and 30 (tutorials with a picture for every step, 13 methods in `contracts/reference/tutorials.v1.json`), 34 (Next time card), 35 (coffee year, free method tutorial), 36 (freshness reminders), 60 (Beans like yours). Not yet visible: the coach (68, 73) and the widget (backlog L1/M12-T28), deals (planned, M12-T73).
