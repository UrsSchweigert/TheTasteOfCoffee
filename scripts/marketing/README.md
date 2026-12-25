# Marketing

The screenshot script (`take-screenshots.sh`) and its UI test were retired on 2026-12-25: they filled the app through
Settings > Test data, which the app no longer has (ADR 0091 addendum). The pictures in `site/assets/shots/` stay as
they are. New screenshots need a new way to fill a Debug build (the script is in the git history).

`bags/` and `make-bag-photos.py` are still used by `scripts/art-site/make-shelf-bags.py`.
