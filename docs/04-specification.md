# Specification

The app has four flows (scan, brew, rate, explore) and one rule: no control accepts typed text. The three exceptions are the feedback message (ADR 0043), the private notes (ADR 0044) and a person's own name and roaster for a bag (ADR 0058).

## Three words

The app and the website use one word for each thing (M2-T148).

| Thing | English | German |
| --- | --- | --- |
| The pack the person owns | Bag | Packung (never "Beutel") |
| The product inside, which the catalogue knows | Coffee | Kaffee ("bean" and "Bohne" are not used for it) |
| One preparation that is logged | Brew | Brew ("der Brew", "die Brews"; not "Zubereitung", "Brühung" or "Brühvorgang") |

"Zubereitungsart" stays where it means the method. This is about the words people read: this document, the data model, the API and the code keep "bean" for the catalogue entry.

## Input model

| Allowed control | Used for |
| --- | --- |
| Camera scan | Barcode (EAN-13, UPC-A), optional label photo |
| Single or multi pick list | Method, milk, origin, species, process, variety, flavour notes, equipment |
| Slider or segmented scale | Rating criteria, roast level |
| Stepper or wheel | Dose, water, temperature, grind setting |
| Timer | Brew time |
| Date picker | Roast date, purchase date |
| Toggle | Buy again |

Consequences: there is no username, no display name, no bean nickname, no comment and no support form in the app. Identity comes from Sign in with Apple. Support runs through a mailto link outside the app.

The machine-readable lists live in `contracts/vocabulary/v<N>/` (latest published: v6; the app bundles v5 until M2-T140). They are the single source of truth for the app, the API and the tests.

## F1 Scan and catalogue

1. The user scans the barcode on the bag. Scanning runs on the device (Apple VisionKit), so it costs nothing.
2. The app asks the backend for the barcode. A known bean returns from the shared bean catalogue.
3. Unknown barcode: the app asks the backend, which looks the barcode up in Open Food Facts for name, brand and image (the phone sends only the barcode; docs/05, Barcode lookup). Each barcode is fetched once and cached for all users, and each user has a daily lookup limit. The image is copied once into the photo bucket with all metadata stripped, and the app loads it from our API, never from Open Food Facts (ADR 0011). A hit is shown for confirmation; once the user confirms, the backend stores it as an unverified catalogue entry. The name and brand are shown as Open Food Facts text. Open Food Facts is credited, with the licences for data (ODbL) and pictures (CC BY-SA), on the page "Sources" in Settings; no credit line stands under a photo (M2-T146, owner 2026-12-04, ADR 0011 addendum).
4. No hit, or no barcode: the user describes the bean by pick lists (origin, species, process, variety, roast level) and photographs the label (the screen and the camera say to get the whole package in, with some space around it; after a shot no shelf label can be made from, a note offers to retake it, and the photo is used all the same, M2-T166). There is no roaster vocabulary list: the roaster comes from the Open Food Facts brand or is set by the operator (ADR 0006). The photo goes to a private review queue. The operator turns it into a verified catalogue entry. Planned (ADR 0067, milestone M7): a bag without a barcode can instead be picked as country, then roaster, then coffee, from lists our server looks up at CoffeeDB at that moment (server data, not vocabulary; no copy of the catalogue, answers cached for at most 24 hours), which prefill these pick lists for the user to confirm. A saved coffee keeps its name. A server-side switch turns this on or off; off, the app does not offer it.
5. The purchase is saved to the user's shelf: bean, purchase date, roast date, bag size (pick list: 250 g, 500 g, 1 kg), price band (pick list). A bag can be marked finished by hand (a button that stays on or off on the bag screen, and a swipe action; the optional flag `finished`: absent means false, the server returns it as stored, a client treats absent as false and always sends the current value on a PUT, ADR 0038): the shelf scene of the title screen shows only the bags that are not finished, and the shelf section lists every bag, the current ones first and then the finished ones. A finished bag keeps its brews and averages; the flag is never set automatically. The user can order the current bags in the shelf scene; the optional integer `position` of the shelf entry (lower is earlier, only current bags have one, ADR 0041) is stored and returned as given, and the first bag is the default for Add Brew. A bag with a photo of its package can look like it on the shelf (M2-T156, ADR 0065, owner 2026-12-04 and 2026-12-05): the same photo the bag screen shows (own label photo first, else the Open Food Facts picture). The bag takes the package's main colour. Where the front of the package can be cut out and straightened safely it is the bag's label, with the name and score on a cream strip under it; otherwise the label is cream with bands of the second colour and the name and score where they always are. Without a photo, or when no package can be told from its background, the bag looks as before. What VoiceOver reads is unchanged. In the shelf scene a horizontal swipe or the arrows turn the page; during a swipe the row follows the finger (M2-T143), and on lifting it carries on at once at the finger's speed and slows down without overshooting, in at most about a quarter of a second, while the arrows keep their calmer slide (M2-T158; the title swipe of the bag screen finishes the same way); a tap on a bag opens a small menu at it with "Set as primary" (moves it first and shows the first page, M2-T153; not offered for the first bag) and "More" (opens the bag), and there is no long press (ADR 0041, 2026-12-03). On the bag screen, below the action buttons, the user can give the bag its own bean characteristics (species, origin, process, roast level on the five swatches, variety; pick lists only), also while brews exist: the optional group `attribute_overrides` of the shelf entry (ADR 0052) replaces the bean's value for that bag only, never changes the shared bean or the brews, is shown only to its owner, never feeds an aggregate, and is always sent with the current value on a PUT. "Use the coffee's value" removes one; the taste reference reads the bag's value first, then the operator's, then the picked one.

The order of the screens (owner, 2026-12-03, M2-T118 and M2-T121). **Bag screen:** the bag's name (the largest text) and its score, with a photo of the package to the left at the size of a bag on the title screen's shelf (M2-T129, owner 2026-12-03): the person's own photo of that bag if they took one (while adding it, or on this screen, M2-T166), else the Open Food Facts picture through our API (credited on the Sources page of Settings), else none; one row of action buttons (log a brew, repeat the last brew when there is one, finished, remove; remove is off while the bag has brews: greyed out, and a tap shows why, which VoiceOver reads on the button, M2-T147), all captions in one size; then the groups. "Information" (the brews link; this bag's last brew with its recipe; days since roast, dates, bag size, price, status; at its bottom "Wrong coffee?", which puts the bag on another coffee, also while it has brews (see "Wrong coffee with brews" below, M2-T152); it has no info icon and no row repeats the coffee's name, M2-T148), directly under it the taste reference card without a header, and "Characteristics"; "Information" and "Characteristics" start open; "Repeat" (recipes), "My brews of this coffee", "Photos of this Bag" (the brew photos of this bag's brews, from the device; a tap opens the photo viewer), "Dates", "Bag and price" and "Order on the shelf" start closed, and nothing about that is stored. **Turning to another bag (M2-T144).** On a stored bag's screen a left or right swipe on the title area (photo, name, score) shows the next or previous bag of the title screen's shelf, in its order and without wrap-around; the whole screen (title, buttons, sections, the bag's colour) follows the finger and the neighbouring bag's screen comes in beside it (M2-T159), finishing or springing back like the shelf (M2-T143, M2-T158). A finished bag is not on the shelf, so its screen turns to none. The screen is replaced, not pushed: "back" returns to where the person came from. With changes that are not saved yet the swipe does not turn and says why, so nothing is lost. Vertical scrolling is unaffected; VoiceOver has "Previous bag" and "Next bag" on the name; with Reduce Motion the bag changes at once. **The bag's colour (M2-T145).** A stored bag's screen has a see-through layer (a bit stronger since M2-T160), between the background and the content, in the colour of that bag's picture on the title screen's shelf (kraft, black or cream; a finished bag keeps its colour). With Reduce Transparency or Increase Contrast there is no layer. **The package behind the bag screen (M2-T156, ADR 0065).** Where the bag's photo gives a look, the layer above is replaced by a soft blur of the package: its colours stay where they are on the package (top stays top, left stays left), darkened only as far as cream text needs (at least 4.5 : 1 against every pixel). With Reduce Transparency or Increase Contrast there is neither. **Confirm screen** (a barcode Open Food Facts knows): the coffee's name (the largest text), the section "Coffee" (the question, picture and brand), the section "Details" (the picks, always open), then the reference, dates and bag groups. On both, section titles are smaller than the name and the text in the sections smaller again. The rating, photo viewer, brew form, recipe, choose and describe screens use the same section and text sizes (M2-T155, ADR 0062).

**The bag's own photo, after the fact (M2-T166, ADR 0066, owner 2026-12-05).** On a stored bag's screen, finished ones too, "Information" offers above "Wrong coffee?" the button "Add Photo" (no own photo yet), or "Retake Photo" and "Remove Photo" (which asks first). Camera only; with camera access denied it offers Settings; without a camera there is nothing. Adding takes 3 taps from the bag screen ("Add Photo", the shutter, "Use Photo"). A change applies at once, like "Finished", not with "Save", and does not change the coffee; while another coffee is chosen and not saved the camera button is off, since saving it removes the photo. The photo stays on the phone only: never uploaded, queued, synced or exported. The header photo, the shelf look and the background follow at once; after a removal the bag falls back to the catalogue picture or none. **Instruction and check (owner, 2026-12-05).** Wherever the bag's photo is taken (this control, the describe screen and the extra label photos of a saved coffee), the instruction names the rules of a shelf label, "Photograph the front of the package: all of it in view, with some space around it, and the words sharp and readable." (M2-T167), under the button and on the camera, where it covers no camera control. After the shot the phone checks with the steps of M2-T156 whether the package is found and its front can be the shelf label; if not, a short note beside "Retake Photo" says which rule failed (no words: not the front; a word at the border: not all in view; the package fills the photo: no space around it; the package too small: words not readable), or the general note where no reason is known. VoiceOver reads the note once when it appears. The note blocks nothing, the photo is kept (on the describe screen it is attached and sent as before), nothing is said when the check cannot run, and nothing is uploaded because of it. Under the bag screen's photo button a line says that the photo is saved at once, without "Save" (M2-T167). A photo whose bag is put on another coffee (saved or pulled) while it is written is not kept.

**Wrong coffee with brews (ADR 0064, owner 2026-12-04; server M2-T150, deployed to dev in M2-T151; app M2-T152).** "Wrong coffee?" works also while the bag has brews, and always changes the coffee of the same bag (it does not add a new bag and remove the old one), whether the new coffee is one already on the phone or one scanned or described ("Scan or describe another coffee": the flow's Save puts this bag on it, with the bag's own dates shown). With brews it first says, in an alert with Cancel, how many brews and ratings move (the bag's brews on this phone that are not removed, and how many of them are rated). It works offline; the change is sent with the bag's next sync. The bag's brews, ratings, brew photos and notes then belong to the new coffee, also brews logged offline and sent later; recipes do not change. The bag keeps its dates, size, price, finished state, order, own characteristics, own name and own roaster; the app's own package photo is removed. Personal statistics follow at once, community numbers at the next nightly rebuild (the 5-rater minimum applies as always), and give-to-get follows the new coffee at once. "Remove" stays off while the bag has brews.

**Your own name and roaster for a bag (ADR 0058, M2-T128; free).** On the bag screen a pencil next to the name opens two short fields: the person's own name for the bag and their own roaster (each one line, at most 40 characters). Save writes them on the device; an emptied field removes the value. The bag then shows its own name (shelf, list, bag choice, brew and rating screens, photo gallery) and, where a roaster is shown, its own roaster; the catalogue's name and roaster (the Open Food Facts brand) stay visible on the bag screen. A bag whose bean has neither name nor brand (a described bean, a barcode not answered yet) is asked for a name while it is added and cannot be added without one; such a name can be changed but not removed. The roaster is never required. Both are kept only in the app's local store (in the device backup): never sent, synced, exported, aggregated, logged or shown to anyone else; the shared catalogue does not change. On another device, and for a bag added earlier, the catalogue's name or the composed name from the bean's details is shown. They are removed with the bag, with account deletion and with "Remove Data of Other Accounts"; a sign-out keeps them.

Label photos are never shown to other users, so they need no public moderation. The app keeps a small copy of the person's own label photo of a bag on the phone to show on that bag's screen (M2-T129), or a photo taken on that screen, which is never uploaded at all (M2-T166): only to them, never uploaded again, synced or exported, excluded from the device backup, and deleted with the bag, when the bag is put on another bean, and with the account or "Remove Data of Other Accounts". The pictures that make a bag look like its package (M2-T156) are made on the phone from this copy or from the Open Food Facts picture, with what iOS includes (no generative AI, no service, nothing uploaded); they are a cache on the phone only, never synced or exported, and go with the bag, when its photo changes and with the account.

## F2 Brew log

A brew references a bean on the shelf and a method. Fields depend on the method; all are optional except method.

| Field | Control | Values |
| --- | --- | --- |
| Method | Pick list | Espresso, moka pot, V60, Chemex, Kalita, batch filter, AeroPress, French press, cold brew, cezve, siphon, fully automatic machine |
| Grinder | Pick list | Curated grinder models, or "pre-ground" |
| Grind setting | Stepper | Grinder's own scale, plus a normalised 1 to 10 coarseness |
| Dose | Stepper | 5.0 to 100.0 g in 0.1 steps |
| Water ("In the cup" / "In der Tasse" for espresso, where it is the yield) | Stepper | 10 to 1,500 g |
| Water temperature | Stepper | 80 to 100 °C, or "cold" |
| Brew time | Timer | Seconds |
| Water type | Pick list | Tap, filtered, bottled, remineralised |
| Milk | Pick list | None, dairy, oat, soy, almond, cashew, hazelnut, macadamia, coconut, rice, pea, other plant (see ADR 0003) |

The form has no section headings; its rows follow the order of a brew: the bag (and what a repeat was copied from), method, dose, water and ratio, grinder and grind, water temperature and type, brew time, milk, keeping it as a recipe, Save. The app computes ratio and days since roast. A brew can be saved as a recipe. "Repeat Last Brew" is one tap on the bag screen and a saved recipe two (open "Recipes", then the recipe), which meets the 30-second target.

The recipe list also offers "Reference Recipes" ("Referenzrezepte"; called starting points until 2026-12-03): reference recipes from published sources (ADR 0034), bundled with the app, shown by method. They are numbers only (method, dose, water, temperature or cold, time, grind), labelled as reference recipes and never as community data, ratings or raters. Opening one shows its numbers, with the ones that were not published as a single value marked as estimated; one action copies it into the user's own recipes, where it is an ordinary recipe (no name, synced, repeated with one tap). A recipe the user already has with the same numbers is not copied again; the screen says it is already there. Only recipes of methods the app knows and whose fields the method allows are shown. Reference recipes need no network and cost nothing.

A brew can have up to 6 photos, taken with the camera or picked from the photo library. They are kept on the device only: never uploaded, never exported, with no caption (ADR 0033). By default they are not in the device backup either; a Settings toggle ("Include brew photos in the device backup", off by default, per device, not synced) puts them in the backup of that phone that the user already has with Apple (ADR 0033, addendum M2-T45).

## F3 Rating

Each brew is scored on eight criteria, 1 to 10 in half steps up to vocabulary v5. From v6 the scale is five beans, 1 to 5 in half steps (ADR 0057): the API accepts it, the app switches with M2-T140, and a stored rating keeps its own scale (`contracts/README.md`, "Converting scores between versions"). They follow the attribute set used in professional cupping, reduced to what a home drinker can judge.

| Criterion | Question shown to the user |
| --- | --- |
| Aroma | How good does it smell? |
| Flavour | How good does it taste overall on the palate? |
| Aftertaste | How pleasant is what lingers? |
| Acidity | How pleasant is the brightness? |
| Body | How pleasant is the mouthfeel? |
| Sweetness | How sweet does it come across? |
| Balance | How well do the parts fit together? |
| Overall | How much did you enjoy this cup? |

Three additions keep the picture complete without text:

- **Intensity** of acidity, body and bitterness, each low, medium or high. This separates "how much" from "how good".
- **Flavour notes:** up to five picks from a closed two-level vocabulary (for example fruity > berry, nutty > hazelnut), about 80 terms.
- **Buy again:** yes or no.

The vocabulary and criteria are versioned. A rating stores the version it was made with, so later changes do not corrupt old aggregates.

### Personal statistics (free)

The user's own statistics are computed on the device from the local store and work offline (ADR 0027). They use the F4 measures on the user's own brews; removed brews count nowhere and only rated brews count for scores:

- brews in total and per ISO week for the last 8 weeks;
- the taste profile: the mean per criterion, overall and per method, a method once it has 2 rated brews;
- the 5 most-picked flavour notes;
- the best method and the best bean by mean overall score, each with at least 2 rated brews; on a tie, more rated brews win, then the most recent;
- the buy-again share among the ratings that answer it (ADR 0026).

Means have one decimal in the device locale. Without rated brews a section shows an empty state, not zeros.

A menu picker at the top (M2-T50, ADR 0027 addendum) chooses "All methods" or one method that has rated brews; every number on the screen is then that of the chosen method only, and a method below the 2-rated-brew threshold shows the empty state of its taste profile. The choice is kept on the device as one method id or "all"; an unknown or no longer offered id means "All methods".

#### My brews of this coffee (free)

The shelf entry screen (one bag) shows "My brews of this coffee" (M2-T44, ADR 0027 addendum), computed on the device and offline:

- the mean of each rating criterion, in vocabulary order, over the rated, not removed brews of this shelf entry (not of other bags of the same bean), with the mean overall score and the number of rated brews; ratings made with an older vocabulary version count;
- a breakdown by method for each method with at least 2 rated brews of this entry;
- one decimal in the device locale, each value with a simple bar; VoiceOver reads "Aroma, 7.5 of 10";
- no rated brew: "Rate a brew to see your averages here", no zeros; exactly one rated brew: its values, labelled as one brew, not as an average;
- the community mean and number of raters for the bean will sit next to each value (M4, paid rules apply); until then nothing is shown there.

#### Averages in context (free, M2-T48)

The same numbers appear where the user looks at them, without scrolling to the section above:

- **Rating sliders:** under each slider a marker and its number show the mean of the user's other rated brews of this shelf entry ("Your average for this coffee 7.5"), but only after the user has set that slider in this rating, so the average does not anchor the score. The brew being rated is left out. A brew opened with a rating shows its markers at once. The marker never changes the slider; VoiceOver reads it as "Your average for this coffee, 7.5 of 10". A second marker for the community's mean is reserved for M4 and hidden until it exists.
- **Top of the coffee's screen:** "Overall 7.4, rated brews 3" at the very top, under the bag's name; a tap opens and scrolls to the section above. Shown with at least one rated brew.
- **Brew list:** each rated brew shows its own overall score and the coffee's average ("avg 7.4"); unrated brews show neither, and one rated brew shows no average.

## F4 Explore (paid)

- Bean page: number of raters, mean and spread per criterion on the beans scale, 1 to 5 (ratings of the 1 to 10 scale are converted, ADR 0057; served as rounded numbers only, never raw sums or counts), most-picked flavour notes, buy-again share. Each optional part (buy-again, each intensity, the notes, each recipe parameter) is shown only when at least 5 distinct users contributed to that part, so one user cannot be read out of a part of a bean that has five raters overall.
- Method breakdown: overall score per method for this bean.
- Top recipes: the parameter ranges (ratio, temperature, grind, time) of the top-scoring quarter of brews per method. Paid. The nightly rebuild computes the top-scoring quarter of cups per bean and method from the `overall` score (ties are never split; a tie that swallows the quarter gives no result; at least 20 raters of the method) and stores only bucket counts of the parameters; `GET /beans/{bean_id}/recipes/top` serves, per parameter with at least 5 distinct raters in the top group, a range from bucket edges, never a count (ADR 0047, M4-T13).
- Rankings: top beans filtered by origin, process, roast level, method, price band. Origin is ranked by country; origin, process and roast level rank only beans whose attributes are operator-verified. A bean can rank in several price bands, because a price band belongs to a purchase (shelf entry), not to a bean.
- An aggregate is shown only when at least 5 distinct users contributed to it.
- How cups count (ADR 0035): every cup counts. A user's plausible cups of one bean on one UTC day share one vote (each of n cups weighs 1/n), and at most 10 cups of a bean per user per day count. Automatic plausibility rules leave out implausible brews (not consented, unrated, in the future, before the roast date, a burst of brews, a dose above the bag, straight-lining, over the daily cap; a closed list of reason ids in `contracts/`). A left-out brew is never changed or flagged in the user's own log, and there is no review queue.
- Freshness: the community numbers are rebuilt every night, so they are up to a day old (longer after a failed run, and not shown at all once an item is more than 3 days old, which happens after a few failed runs). Withdrawing sharing removes the user's ratings from the community numbers at the next successful nightly update; the personal log is not changed.
- Give-to-get: a free user sees the overall community score for beans they have rated themselves. The mechanism (ADR 0046 point 4, M4-T11): the user has at least one rated, not removed brew of that bean in their own log, which the server derives from the user's own brews (there is no per-bean rater list, and no client claim is read). A brew's coffee is that of the bag it is on, so a bag moved to another coffee takes this with it (ADR 0064).
- Feedback (ADR 0043, M4-T14, M4-T15): the one place the app takes typed text. `POST /feedback` stores one message (1 to 1,000 characters, a topic from a pick list, an optional satisfaction score, the app version) under the user, at most 5 a day. It is write-only: no route returns it to a user, it is in no aggregate, ranking or placement, and only the operator reads it (admin page, M4-T36). The user's own export (`GET /export`, item type `feedback`: `created_at`, `topic`, `satisfaction`, `message`, oldest first) includes their messages, written so a spreadsheet cannot run a leading `=`, `+`, `-`, `@`, TAB, CR or `'` as a formula (the contract's quoting rule). The app prepares the text before sending: it turns CR and CRLF into LF and a tab into a space, drops the characters the server would refuse (other control characters, line and paragraph separators, bidirectional controls, noncharacters) and trims as the server does. Messages are deleted with the account and automatically 12 months after they were sent; one past that time is no longer exported even if the table has not removed it yet.
- Placement counters (ADR 0043, M4-T16): the app sends anonymous counts of how often a placed or affiliate entry was shown, tapped or opened in the store, as placement ids and event ids only, at most 20 per batch and once a day, after consent. The server keeps one counter per placement and UTC day with no user id; ids the operator has not registered are ignored; a per-user daily cap applies. No app user can read the counters. In the app (M4-T28) an event is held only after the consent line of M4-T29 is accepted (until that text exists nothing is recorded or sent); one placement and event count once per UTC day; one batch of at most 20, oldest first, is tried at most once a day on the next foreground; a failed batch is kept for the next day; held events older than 7 days are dropped and at most a week of full batches is held. They are kept in one defaults key on the device (not in the store, the backup of the log or the export) and forgotten by "Remove local data" and account deletion.
- Welcome (M2-T124): after onboarding, the first time the app is opened or a person signs in, and again at every later app start until "Do not show again" is set, a sheet over the title screen says what the first month includes (everything, ADR 0039) and the two ways to go on afterwards: free use (logging, rating, photos, own statistics, export) or the subscription, monthly or yearly (community averages, rankings, private notes), with the paywall's coverage sentence. No price is written; "View plans" opens the paywall, where StoreKit gives the prices. While the first month is not known yet it is described, not said to run; after it, or when subscribed, it is never said to run (and a subscribed person sees no "View plans"). It never opens over a brew, the scanner, a pushed screen or another sheet; the confirmation of pending beans waits until it is closed. "Do not show again" is kept on the device only, per account (the account id's hash), and forgotten when that account is deleted. "Watch how it works" opens the explainer video in the browser (no player), on the welcome and as a row in Settings; its address is a build setting (`CUPMARK_EXPLAINER_VIDEO_URL`), empty until the owner has published the video, and while it is empty both are hidden. Its subscription wording follows the release gate of the subscription offer (M4-T24 to T26, issue #276).
- Private notes (ADR 0044, M4-T19, M4-T20; paid tier): one typed note of up to 2,000 characters on a recipe, a brew or a nearby place, written in the note editor, kept only in the app's local store (in the device backup) and never sent, synced, exported or counted. A row on the recipe screen, the brew screen and the place sheet shows the note or "Add a note". Trial and subscribed users add, edit, read and delete; after the subscription ends (or for a free user) the note stays readable and deletable and adding or editing is replaced by the upgrade entry. A nearby tile still opens Apple Maps on a tap (M2-T73b); it opens the place sheet (name, "Open in Apple Maps", the note row) only where the sheet has a purpose: the user may write notes, or the place already has a note, and the place has a map identifier (iOS 18 and later).

## Non-functional requirements

| Area | Requirement |
| --- | --- |
| Offline | Scan, brew and rate work offline and sync later; the device holds a full copy of the user's own data |
| Speed | API responses under 300 ms at the 95th percentile, cold starts excluded |
| Privacy | EU data residency; no advertising SDKs; no third-party analytics; account deletion in the app (it also deletes the brew photos on the device) |
| Durability | No loss of a confirmed write; recovery to any point in the last 35 days |
| Accessibility | Dynamic Type and VoiceOver on every control |
| Localisation | All labels are keys; German and English at launch |
