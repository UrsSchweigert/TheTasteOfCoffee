# Site art (companion site)

Pictures are made with fal flux schnell (`scripts/art/fal.mjs`, key from `FAL_KEY`, never printed or written). A ledger line with the
worst-case price is written before every call. Dry run is the default.

## Photos (cap 1.00 USD)

    node scripts/art-site/make-site-art.mjs                      # dry run
    node scripts/art-site/make-site-art.mjs --run --out <empty dir>
    python3 scripts/art-site/finish.py <dir> site/assets/art

## Signature wordmark (own ledger `ledger-signature.jsonl`, cap 0.50 USD, 6 calls)

    node scripts/art-site/make-site-art.mjs --signature                       # dry run: prints the 6 calls and the worst case
    node scripts/art-site/make-site-art.mjs --signature --run --out <empty dir>
    python3 scripts/art-site/finish-signature.py <dir> <out dir>              # signature-1..6.png (transparent) + contact-sheet.png
    python3 scripts/art-site/finish-signature.py <dir> <out dir> --pick N     # site/assets/brand/mokiva-signature.png + .webp (< 60 KB)

Open `<out dir>/contact-sheet.png` (labelled 1..6 on dark brown) to choose N.

## Shelf picture (no model call)

    python3 scripts/art-site/make-shelf-bags.py     # site/assets/art/shelf-bags.webp, 860x520

The app's shelf and cream bag shape with the made-up bag fronts of `scripts/marketing/bags/` printed on them.

Tests: `node --test scripts/art-site.test.mjs`.
