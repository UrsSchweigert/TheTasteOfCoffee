# Engagement research: communities and roasters

Status: research note (M4-T42), 2026-12-19. It changes no code, contract or infrastructure. No account was touched and nothing was posted or sent. It answers the owner's note of 2026-11-27: what agents could do to reach (1) the places where possible users meet and (2) roasters, which channels exist, what each platform's rules allow, how each fits the invariants, and what it costs.

## How to read the claims

The marks are those of `docs/08-monetization-strategy.md`.

| Mark | Meaning |
| --- | --- |
| **[V]** | Read in full in a source fetched in the session. None here: this session had no web access, so no outside fact is verified. |
| **[R]** | From a search summary. None here, for the same reason. |
| **[E]** | Own reasoning; the arithmetic or logic is shown. |
| **[A]** | A working assumption from general knowledge, with no source opened. Check the platform's current rules before any step. |
| **[D]** | Stated in this repository. |

Every outside rule below is therefore **[A]**. Treat each as a question to answer by opening the platform's own page before an action, not as a finding.

## The rules every channel must meet

1. Nothing is posted, sent, signed up for or paid in the owner's name without the owner's approval, each time [D: owner's note of 2026-11-27]. An agent drafts; the owner acts.
2. No third-party SDK, pixel or tracker in the app or on the site (invariant 7) [D]. Links are plain `https` links. Where a source count is wanted, Apple's own App Store campaign links and offer codes give it with no SDK and no user-level data [D: docs/08].
3. No data of app users leaves the EU or goes to a platform (invariants 3 and 6) [D]. Research uses public pages only.
4. Nothing personal is collected about the people met. Business data only, in a private file outside the repo (ADR 0106) [D].
5. No claim about user numbers or ratings that the app cannot back (docs/08, ADR 0081 point e) [D]. Offers and any paid relation are labelled (ADR 0081) [D].
6. The app stays free of ads and tracking: "No ads, no tracking. Clearly labelled offers only if you switch them on." [D: ADR 0081].

## Part 1: communities (where people who brew meet)

### What an agent could do

- Find and read, in public, where coffee questions are asked, and list the recurring ones (which bean, which grind, how to dial in) [E]. Output: counts and themes, no names.
- Draft a short, honest answer or post for the owner to review and publish personally, with the owner's own disclosure that the owner makes the app [A: most communities require it].
- Prepare content the owner posts: a screenshot set from the app's own screens (no ratings of real people), a short "what is new" note (every app release has a What's new entry [D]), a how-to-brew clip from the tutorials (ADR 0082) [D].
- Keep a private checklist of each channel's rules and the date they were last read.
- Never: post, comment, vote, message, join, follow or run an account.

### Channels, rules and fit

| Channel | What it is | Rules that matter [A] | Fit with the invariants | Cost [E] |
| --- | --- | --- | --- | --- |
| Reddit coffee communities (English; German-language ones) | Q and A and showing off | Each community has its own rule on self-promotion; most want disclosure and mostly non-promotional activity; automated posting is restricted by the platform | Plain link, no SDK; owner posts by hand | Owner time; no money |
| Forums (a German specialty-coffee forum, home-barista type forums) | Long threads, buyers' advice | Forum rules; often a ban on promotion by new accounts | Plain link; owner posts by hand | Owner time |
| Social groups and creators (Facebook groups, Instagram, TikTok, YouTube, Discord, Telegram) | Reach, videos | Platform rules forbid fake accounts and automated engagement; paid cooperation must be labelled as advertising under German law (UWG, influencer labelling) | No SDK; a creator deal is a paid relation, so labelled and a lawyer's look (M12-T2 style) | Free for the owner's own posts; creators cost money (owner's decision) |
| Events (specialty-coffee fairs, local cuppings, roaster open days) | People with the same few beans | Organisers decide; a flyer with the QR of ADR 0105 is the owner's own act | QR holds only a coffee id; no tracking | Printing and travel (owner) |
| The App Store page and TestFlight | The place people end up | Apple's review rules; no fake reviews; the rating prompt is Apple's own dialog (docs/04, feedback) [D] | No SDK; App Store Connect campaign links for a count [D] | Free |
| Roasters' own newsletters and shops | Their customers | Their choice | See part 2 | See part 2 |

Ads on these platforms are not pursued: no ad networks (invariant 7, ADR 0081 point m) [D].

### Fit and cost, in short

- Every channel above works with no code change. The cost is the owner's time to read the rules and to post by hand, plus agent time for drafts and research [E]. There is no AWS cost [D: nothing runs on the server].
- The risk is trust: a new account that only promotes is removed or disliked [A]. The mitigation is the owner posting under the owner's own name, with disclosure, in places where the owner already takes part.

## Part 2: roasters

### What an agent could do

- Build the research list under ADR 0106: German roasters, business data only, in the private folder, from the sources in that order [D].
- Follow the playbook (M13-T5) per row: does the shop have a partner page, is it on an affiliate network, size and focus, the public contact page. Mark `unclear` instead of guessing [D].
- Draft the one-page proposal (M13-T6) and, for a named roaster, prepare the QR code and the coffee page of ADR 0105 [D].
- Never: email, phone, fill in a contact form, sign up, or record a person's name, email or number [D: ADR 0106].

### Channels, rules and fit

| Channel | What it is | Rules that matter [A] | Fit with the invariants | Cost [E] |
| --- | --- | --- | --- | --- |
| A letter, or a contact form the owner fills in, or a personal introduction | The first contact | Advertising by email or phone to a business needs prior (or at least presumed) consent in Germany (UWG section 7) [A]; the lawyer's answer is a question in the checklist (A10 of the Offers section) [D] | Nothing automated; the owner's own act | A stamp; the owner's time |
| The roaster's own affiliate or partner page | A roaster already in a programme | The programme's terms | `own_shop_link` or `partner_link` of ADR 0081; our link carries only our public publisher id [D] | Commission to us, not a fee from us |
| Affiliate networks (Awin, Adtraction, Daisycon) | Where many shops already sit | Publisher terms and data annex; application needs a live site or app [A]; the owner applies (M12-T70) [D] | Plain link; no SDK, pixel or postback (ADR 0093 point 9) [D] | Network fees, if any, are the owner's to check |
| Trade fairs and the roasters' association | Meeting many roasters at once | Organisers' rules | Owner's act | Ticket and travel |
| CoffeeDB's roaster list | A starting list | Terms forbid copying; a one-off read needs a written yes (ADR 0106, issue #242) [D] | Business data, private file | None |

### Fit and cost, in short

- The product side exists or is planned: the coupon-code deal (ADR 0081, M12), the QR and link (ADR 0105), the research list and playbook (M13). Nothing new needs building to start talking to roasters except what those tasks already cover [D].
- A roaster's fans may rate kindly; the plausibility rules limit volume, not bias (docs/08, section 4) [D]. The proposal says plainly that a roaster's coffees are rated like every other and nobody is rewarded for rating them [D].
- Cost: owner time; printing; no AWS cost beyond cents for the redirect counters (ADR 0081 point h) [D].

## What is worth building

Nothing new is worth adding to the queue now. The tasks that serve this note are already planned: M12-T39 to T42 (QR and link), M12-T44 (the roaster talks), M13-T1 to T7 (the research mechanism). What this note proposes, for the owner to approve or drop, none of it in the queue:

1. **A community playbook** (`docs/outreach/community-playbook.md`, planner, no code; it is named in the allowed list of the repository guard of ADR 0106 and M13-T4, so it needs that list kept in step): the rules checklist per channel, the disclosure sentence in English and German (du), the draft answers to the five most common questions, a rule that the owner posts by hand. Cost: a document.
2. **A set of App Store campaign links**, one per channel and one per roaster, made by the owner in App Store Connect (human, no code, no SDK), so a per-source count exists without tracking [D: docs/08]. Cost: none.
3. **A short list of events** the owner may visit (agent research of public calendars, no accounts). Cost: a document.

Rejected: bots or auto-posting, bought followers or reviews, scraping behind a login, emailing a bought or scraped list, any analytics SDK or link-tracking parameter, paid ads on social networks.

## Questions for the owner

1. Do you want the community playbook (proposal 1)?
2. Do you want campaign links per channel and per roaster (proposal 2)?
3. Which communities do you already take part in under your own name? The playbook should start there.
4. Is there a budget, however small, for a creator or an event? The note assumes none.
