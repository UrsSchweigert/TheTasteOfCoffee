# 0060 Own coffee database with an admin web page and trusted contributors

- Date: 2026-12-04
- Status: accepted (owner); takes effect with the implementation (M8), which changes `CLAUDE.md` invariant 1 and the no-free-text check
- Decided by: owner

## Context
The owner wants own coffee entries that reach every user and supersede Open Food Facts, maintained on a web page (ADR 0059, `docs/design/own-coffee-database-proposal.md`), and wants to let specially informed people contribute. Names are text, which invariant 1 forbids.

## Decision
- The database and the admin web page (ADR 0048) are built.
- The owner may type a coffee's product name and maker on the admin page.
- The owner can give and take back a **trusted contributor** role for single users. Their scans, photos and entries flow into the database. They may enter everything the app offers for a coffee, including a typed product name and maker.
- Nothing from a contributor is shown to others before the owner has checked it. The owner can overwrite any field.
- A new, narrow exception to invariant 1: product name and maker, length limited, typed only by the owner (admin page) and by trusted contributors (one place in the app). General users get no new text field.

## To settle in the design (M8-T1)
How a user is named to the operator without email or name (a code the app shows), the contributor's consent to publication (ratings and private notes are never shared this way), what happens to entries when a contributor deletes the account, App Review rules for user-submitted content, and the order of precedence per field.

## Consequences
Contributor text reaches other users after review, which no earlier exception allowed. The user id still comes from the token; the role is stored server-side and set only by the operator. No fixed-fee resource.

## Addendum, 2026-12-04 (owner): admins are a group

Wherever this ADR and ADR 0059 and 0048 speak of "the owner" or "the operator" as the one who uses the admin page, it means a **group of admins** whose membership can be changed. Every admin may do what the operator may do, including typing names and makers and setting the contributor role. Each admin has their own login with a one-time code, and the audit log names the admin by opaque id. This replaces "the pool holds exactly one user" in ADR 0048 point 2; the rest of that point holds (separate pool, no sign-up, no SMS).

Decided (owner, 2026-12-04): only the owner, or a deputy the owner passes this responsibility to, adds and removes admins.
