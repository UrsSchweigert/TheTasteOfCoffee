# 0106 How roasters are researched for outreach: a private list, read-only sources, no contact by an agent

- Status: accepted for the design (lead, ADR 0014); no cost, no invariant changed. Two points are the owner's (M13-T2, M13-T7), listed at the end with the lead's recommendation. Nothing is built or sent by this ADR.
- Date: 2026-12-19
- Decided by: lead (ADR 0014), task M13-T1, on the owner's request of 2026-12-07 to find German roasters for the coupon-code deal (ADR 0081) and the first-raters idea (ADR 0105)
- Note: the backlog says "ADR 0080 at planning time"; 0080 is the two-layer rating, so this is 0106.

## Context

The coupon-code deal of ADR 0081 needs roasters who agree to it, and the first raters (ADR 0105) come through them. The owner wants a list of German roasters, checked by an agent, that the owner then reviews and contacts personally. CoffeeDB lists roasters (ADR 0067, ADR 0061: no copy of the catalogue; a one-off read for the owner's own business use is not covered by the terms and needs CoffeeDB's written yes). The M8 catalogue has curated roaster entries (ADR 0060, ADR 0069). Contact for advertising by email or phone is restricted by German law (UWG section 7; the lawyer's question is in the checklist, M12-T2).

## Decision

1. **Purpose.** Find German roasters that might take part in the coupon-code deal of ADR 0081 and in the first-raters idea. Nothing else: not a customer list, not a mailing list, not a data product.
2. **The data is business data only.** The columns are those of the list tool (M13-T3): `name`, `city`, `shop_url`, `has_affiliate_page`, `on_awin_or_network`, `size_hint`, `specialty_focus`, `contact_page_url`, `source`, `status` (`new`, `researched`, `approved_to_contact`, `contacted`, `declined`, `skip`). `contact_page_url` is the address of a public business contact page, never an email address or a phone number. No person's name, no private address, no social profile of a person, no note about a person.
3. **Where it lives.** One file in a private folder outside the repository, default `~/Documents/cupmark-outreach/`. It is never committed, never pasted into an issue, a chat or a pull request, and never put in the cloud by us. Agents report counts only ("12 rows researched, 3 skipped"), never names. The repository has a guard (M13-T4): a check of the column names and of cells that look personal (an `@`, `mailto:`, a phone number), and a script that fails if a matching file is tracked or if `docs/outreach/` holds anything but the playbook, the proposal template, the community playbook (`community-playbook.md`, a document of rules and drafts with no names; only if the owner approves the proposal of docs/09) and a README.
4. **Sources, in this order.**
   1. The CoffeeDB roasters API (`GET /v1/roasters`, ADR 0067's facts), only if CoffeeDB's written answer allows a one-off read of the German roasters' public list (name, city, shop address) for the owner's own business use and a private file for the length of the outreach (M13-T2). Without a yes this source is not used.
   2. Our own catalogue's roaster list (M8: curated entries).
   3. The owner's own list.
   4. Public pages found by an agent with web search, under the playbook (M13-T5): the roaster's own shop, public network listings.
5. **What the agent may do.** Read public pages, fill the columns of the file, mark a cell `unclear` instead of guessing, and move a row to `researched`. It stops and asks when a page asks for a login.
6. **What is never done.** An agent never sends, signs up, fills in a contact form, creates an account, posts or phones. Nobody scrapes behind a login, buys a list, emails or phones from this repository's tools. Each first contact is the owner's own act, after the lawyer's answer (M12-T4) and with the proposal template (M13-T6). The tools only read (the list script allows GET only).
7. **Retention.** The file is kept while the outreach runs and is deleted when it ends. A roaster who says no is marked `declined` and is not contacted again. To keep that promise after the file is deleted, the owner keeps one short do-not-contact list of shop addresses (business data, no names) outside the repository for as long as the owner wants the promise to hold. Recommended; the owner may choose otherwise.
8. **GDPR applies to anything personal that slips in** (a sole trader's name on a contact page is personal data). The check of point 3 rejects such cells; the owner removes them in the review. Nothing personal is needed for the purpose, so nothing personal is kept.
9. **Keys and the EU.** The CoffeeDB key stays in the owner's environment (`COFFEEDB_API_KEY`), never in a file of the repository (invariant 8). The file holds no data about app users and is on the owner's Mac; invariant 6 (no data leaves the EU) is about our users' data and is not touched. No SDK is added (invariant 7): the tool uses Node's `fetch`.

## Invariant checks

1. No free text: nothing here reaches the app or the API.
2. Vocabulary: untouched; the status ids live in the list tool.
3. User id: no user is involved.
4. Aggregates: untouched. A roaster who is contacted gets no influence on any number (ADR 0081 point e).
5. Pay per use: no resource.
6. Region: no cloud data; the file is local.
7. No third-party SDK.
8. No secrets: the key comes from the environment.
9. No existing infrastructure touched.

## Alternatives not taken

- A shared spreadsheet or a database in the cloud: personal data risk, a new resource and no gain for a list of some hundreds of rows.
- A full copy of CoffeeDB's roaster list: forbidden by its terms without a written agreement (ADR 0067).
- An agent that sends the first mail: against the owner's rule that nothing is sent in the owner's name without approval, and against UWG section 7 until the lawyer answers.
- Buying a list: personal data of unknown origin.

## Owner's open points

1. **M13-T2: CoffeeDB's yes or no.** The lead recommends asking in the existing exchange (issue #242) whether a one-off business read of the German roasters' public list is allowed. If CoffeeDB says no or does not answer, the list starts from sources 2 to 4 and CoffeeDB is simply not used for this.
2. **M13-T7: when to run it and how to contact.** The lead recommends: run the research only when the owner is ready to talk to roasters; the owner reviews every row (tick `approved_to_contact`, mark the others `skip`, remove anything personal); the first contact is a letter, a contact form the owner fills in personally, or a personal introduction until the lawyer has answered whether an email or a call needs prior consent (UWG section 7). Nothing is automated.
3. **The do-not-contact list of point 7.** The lead recommends keeping it.

## Consequences

M13-T3 (list tool), M13-T4 (list check and repository guard), M13-T5 (playbook) and M13-T6 (proposal template) can follow. M13-T2 and M13-T7 stay the owner's.
