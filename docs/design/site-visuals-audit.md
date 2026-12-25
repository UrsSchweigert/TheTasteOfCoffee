# Companion site: where pictures were missing (2026-12-21)

The owner's remark: "especially in the lower half of the website it does not yet look appealing". Every page of `site/` (English and
German, 34 pages) was looked at as a screenshot at 390 px and 1280 px (headless Chrome, served locally). This page records what each
lower half lacked, which picture went where, and what is still open.

## What was possible

- **No new model picture.** Twelve calls to fal (`fal-ai/flux/dev`) were sent and all were refused before a picture was made: the fal
  account answers "Exhausted balance". Nothing was charged. The account needs credit before `scripts/art-site/make-site-art.mjs` can
  make the six photographs it now plans (worst case 0.24 USD, cap 1.00 USD; list in `site/assets/art/README.md`).
- **No new app screenshot.** The simulator was busy with the full UI run, so the four existing shots (brew, rating, bag, shelf) are reused.
- **So the pictures are art the project already owns**, copied and resized by `scripts/art-site/make-site-pictures.py`: the tutorial
  illustrations of the app (one per brew method), four of the app's roasting close-ups, and colour crops (hands only, no face) of two
  promo photographs the site already used as faint backgrounds. Sources, models and rights: `site/assets/art/README.md`.

## Page by page

| Page | What the lower half lacked | Picture and placement |
| --- | --- | --- |
| Home, "Learn" | a dark box with three words beside the text | three method illustrations (V60, espresso, French press) in a row above the steps box |
| Home, "Personal features" | six text cards, one very long | photograph of a hand with a phone beside a flat white, right of the heading |
| Home, "Discover" | two text cards on a dark ground | photograph of hands over a cooling tray, right of the heading; a roasting close-up on top of each card |
| Home, "Guides" | three text cards | a picture on top of each card (scale under a portafilter, the three made-up bags, a cup of beans) |
| Home, closing band | a faint texture | a roasting close-up with steam behind the text, under a dark veil for contrast |
| Home, "Plans" and "Why you can trust Mokiva" | lists and short facts | left as they are: a picture would not add anything to a comparison list |
| Guides index | eight text cards | a picture on top of every card |
| Five method guides (13 methods) | step lists only, and an empty right third on wide screens | the method's illustration under each heading; on wide screens it sits in the free space right of the steps |
| Dial-in, read a bag, flavour notes | one phone frame far down | one picture at the top of the text (same pictures as their cards) |
| Offers | text only | a wide close-up of boxes of beans under the status line; the closing band of the home page above the footer |
| For roasters | text only | a strip of the four app screens after "What Mokiva is"; the roastery photograph beside "Your coffees get seen"; the closing band |
| Become a tester | four short paragraphs | the strip of the four app screens (what a tester will see) |
| Privacy, terms, imprint, sources | legal text | no picture, on purpose |

No text claim was changed. Every picture has a width, a height and an alt text in both languages, loads lazily, and all styling is in
`site/css/site.css`. No page scrolls sideways at 320, 390, 768 or 1280 px (measured in iframes, 34 pages).

## Follow-up

App screenshots worth taking when the Mac is free (English and German, made-up data, the screenshot script, since retired: see `scripts/marketing/README.md`):

1. A tutorial step card (for example V60, "Pour slowly") for "Learn" on the home page and the method guides.
2. The "Next time" card after a rating, for "Personal features" and the dial-in guide.
3. "Roasters near you" with made-up places, for "Discover".
4. "Your coffee year", for "Personal features".
5. The statistics screen and the community numbers of a bag (stub data), for the community section.
6. The scan screen or the pick list for a new bag, for "Your shelf".
7. The flavour note picker, for the flavour notes guide.

Photographs to generate once the fal account has credit: the six of `site/assets/art/README.md` (closing band, dial-in, bag, flavour
notes, shop counter, cup with notebook).

## Note on text (review of 2026-12-21)
The offers and roasters pages now carry the home page's closing band ("Try Mokiva before it launches", the TestFlight line and two buttons), word for word as on the home page. This is the only new visible text; it makes no new claim.
