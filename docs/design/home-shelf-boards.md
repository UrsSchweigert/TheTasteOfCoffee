# The lower shelves of the title screen (M14-T49)

Owner request of 2026-12-10: the "Highlight of the day" and the community bags stand on a wooden shelf like the one at the very top of the app, with the same look and the same bags. Owner, same day: four bags stand on each lower (community) shelf, drawn a bit smaller than on the title shelf; the Highlight keeps its three bags; every bag gets a proper label. This note decides the open points before the build. It extends `title-screen-look.md` (the shelf scene) and `home-element-system.md` (one column, kind D) and changes nothing else on the screen: the order of the blocks, the heads, the rows, the identifiers of the bags and what a tap opens stay.

## Which sections get a shelf

Two sections show bags under the title shelf today, and both become a shelf (a "board"):

| Section | Today | Becomes |
| --- | --- | --- |
| "Highlight of the day" (`home-new-today-header`, bags `home-new-today-card`) | a tile row of up to three cards: a 72 pt bag on a `Surface` card, the coffee's name and the roaster written under it | one board, three bags |
| "Community" (`home-community-header`, bags `home-community-bag`) | one strip of up to five cards (the best places of `GET /rankings`, paid only, M7-T127): a 72 pt bag, name, maker and the community score written under it | one board, four bags per board width, the fifth reached by scrolling |

No other strip of the title screen holds bags: the nearby strips hold places (roasters and coffee shops, photos with a scrim), not coffees, and keep their tiles. "Your collection" holds rows. So no other section gets a board.

## The art: reused as is, no new art

The board is the title shelf's own art, `TitleShelfBack` (1200 by 60 px) and `TitleShelfFront` (1200 by 50 px), drawn in the same two layers (back, the bags each with `TitleBagShadow`, front) and at the same scale as the title scene (`HomeSceneLayout.scale`: the column's width over 1200, never more than the title scene's height limit). The wood is as thick as on the title shelf; only the bags are smaller. No shorter board is cut: a cut board would be a new asset and its grain would differ from the top one. With more bags than fit the board is as wide as its bags and the art is stretched along it, as the title shelf stretches it to every phone's width (at most 5/4 of the column for five community bags; the grain runs along the board, so a stretch is not visible as a distortion). No new art, so no owner approval is needed.

## How many bags, and how big

The title shelf's geometry in art pixels: 60 px from each end to the first and last bag, 40 px between two bags, three bags fill 1200 px (each 333.3 px wide, the 250 by 340 art drawn a third larger). A board of `n` bags uses the same numbers: each bag is `(1200 - 2 x 60 - (n - 1) x 40) / n` px wide.

| Board | Bags per board width | Bag width | On a 393 pt phone (361 pt column) | Board height there | On the 375 by 667 pt phone |
| --- | --- | --- | --- | --- | --- |
| Title shelf (unchanged) | 3 | 333.3 px | 100 pt | 150 pt | 89 pt wide bags, 133 pt |
| Highlight | 3 | 333.3 px | 100 pt (the title shelf's bags exactly) | 150 pt | 89 pt, 133 pt |
| Community | 4 | 240 px (72 %) | 72 pt | 111 pt | 64 pt, 99 pt |

The board's height is the title scene's formula with the board's bag: bag height minus the 56 px the bags stand into the back layer, plus the front layer's 100 px (`HomeShelfBoardLayout.boardHeight`). So the Highlight board is as high as the title scene and the community board lower; neither is more than 20 % of the screen's height at the standard text sizes. The smallest bag (community, a 320 pt wide phone with Display Zoom) is about 55 by 75 pt (320 by 568 pt, where the height limit decides), so every bag keeps a 44 pt target.

## One, two, three, many bags; scrolling

- Fewer bags than the board holds: the board is not stretched and the bags keep their size; they stand from the leading end in the server's order, the rest of the board is empty wood (owner, 2026-12-10). One Highlight bag stands at the place of the first of three.
- More bags than fit (the fifth community bag; at the largest text sizes, below): the board scrolls sideways as one piece, bags and wood together. The scroll view is as wide as the screen with the column's 16 pt content margin (a kind D strip of `home-element-system.md`): at rest the board starts on the column; scrolled, it runs to the screen's edge, and a bag cut by the edge is the sign that it scrolls. A board that fits does not bounce.
- The order is the server's (the day's order, the ranking's places); the phone never reorders.
- The community shelf does not scroll as one long board any more: see "Pages of the community shelf" (M14-T54). The paragraph above stays true for the Highlight's board.

## Pages of the community shelf (M14-T54)

Owner, 2026-12-10, after the phone check: "The community coffees are on a giant shelf rather than a paginated swipe shelf." The community bags now stand on pages of the shelf (`HomeShelfPagedBoard`, the pure model `HomeShelfPages` in `Home/HomeShelfBoard.swift`):

- Each page is one board of the column's width, the same art, height, bag size, label and shadow as above, holding up to four bags (`communityBagsPerBoard`). The last page holds the rest and leaves the rest of its board empty, as a board with fewer bags always did. No bags: no shelf (unchanged).
- At the accessibility text sizes the bags are 1.3 times larger, so a page holds as many of them as fit the column (`HomeShelfBoardLayout.bagsPerPage`, at least one): a page never scrolls inside itself and no bag is cut by the screen's edge.
- The pages sit side by side in a horizontal scroll view with the system's paging (`scrollTargetBehavior(.paging)`), each page the scroll view's width; a sideways swipe turns one page, a vertical swipe scrolls the screen. At rest a page starts on the column.
- With more than one page the title shelf's page dots stand under the board (the same plate and dots, a 44 pt row): one VoiceOver element "Shelf pages" / "Regalseiten" with the value "1 of 2" that turns the page with a swipe up or down. One page has no dots.
- VoiceOver: each page is a container named "On a shelf" once; each bag a button with its label and identifier as before (`home-community-bag`); each page has the identifier `home-community-shelf`, the dots `home-community-pages`.
- Reduce Motion: a page turned by VoiceOver jumps without animation; the user's own swipe is the system's scroll.
- While the ranking loads, the held place is as high as the shelf of five bags: the board and the dots row.
- Checked by `HomeShelfPagesTests` (one page, several pages, a short last page, empty, no page scrolls, the held height) and `HomeShelfBoardUITests` (a swipe reaches the second page; at the largest text size every bag is on a page).

## The label on every bag

Today the community and Highlight bags have a blank cream label and the name under the bag (M7-T108). Now every bag has the title shelf's label, drawn by the same view (`BagFigure` with a title, M2-T90, M2-T65, M2-T167), truncated the same way (the name wraps, then shrinks to 60 %; at most 16 pt):

- Highlight: the coffee's name; no score (the day's coffees have none, and a score would make them look rated).
- Community: the coffee's name (the same name the card wrote under the bag before, `CommunityShelfModel`) and the community score (`Overall` mean in the locale's format, as on the title shelf's label).
- A bag whose coffee has a package picture shows it as today: a cut front is the label with the cream strip and the name under it (the title shelf's photo label). Where no front could be cut, or the picture gives no look, the whole picture stands in the label's upper part and the name on the cream strip under it (a new composition `pictureStrip`, the same strip as the photo label). A bag with no picture is the stock bag (kraft, black, cream in turn) with the name written on its label. Never an empty label.
- The texts are the catalogue's and the server's own, response only, drawn on the phone (invariant 1: no field, nothing typed, nothing stored). Nothing is written under the bags any more; the roaster and the maker are in each bag's VoiceOver label.

## Empty and locked

- Highlight shows the usable cards (M14-T57, corrected by M14-T58, owner 2026-12-10/11): the day's candidates in the server's order; a card is removed only when it has settled unusable (no picture, or a poor look, which stays out for the session without a new request). A card whose look is still pending stays, drawn as the stock bag with its name, and takes its look when it arrives (observed state, no second reveal). The first three usable cards stand; a removed card is replaced by the next candidate. Looks of the candidates are made first, capped at the gate's time limit (1.5 s, `HomeLookWait`); the cap decides nothing, it only starts the reveal. Hidden only when every candidate has settled unusable.
- Empty (no coffee of the day, the lookup off, a failed read; no paid access or no ranking for the community bags): no board. The Highlight section shows nothing, head included, as today; Community keeps its head and its row and has no board. Held while loading (M14-T48): an empty place of the board's exact height, no spinner; it collapses with the group when the answer is empty.
- Locked (ADR 0093: the Highlight is paid; a free person after a 403): the same board with three stock bags (kraft, black, cream) and no texts on them, and the teaser's one line and its paywall button on a state card under the board. The locked board holds no CoffeeDB data at all (no name, picture, count or country): its bags carry no label text, which is the one place a bag has no name, because there is none to write. The layout model has this state (`HomeShelfBoardContent.locked`, three bags, no data); the teaser itself (the line, the paywall, the 403 state) is built by M12-T62, which uses this board.

## Head, column, colours

The board stands under its section's head (kind A) at `itemGap`, like any row; the head, the community row and the gaps are unchanged (`HomeGapUITests`). The board's leading edge at rest is the column's (16 pt). It uses the art and `Cream`, `Espresso` and the colour sets already used by the title shelf, the same in light and dark (ADR 0040: the app is always dark); no new colour pairing (the label texts are `Espresso` on the cream label, 9.9:1, as on the title shelf).

## Accessibility

- Each bag is a button: its label is what VoiceOver read before (Highlight: "coffee, roaster, highlight of the day"; Community: "place, coffee and maker, score"), its identifier unchanged. The bag picture is decoration.
- The board is one container whose label is "On a shelf" / "Im Regal": VoiceOver says it once when it enters the section's bags, not for every bag.
- Dynamic Type: at accessibility sizes the bags are drawn 1.3 times larger (the label's text is capped at 16 pt, so a larger label is what keeps it readable) and the board scrolls instead of shrinking them; the board grows with them and never clips. Below the accessibility sizes the bags keep their size.
- Reduce Motion: the board adds no motion of its own; it appears with the held group (M14-T48), a plain fade with Reduce Motion.
- Targets: every bag at least 44 by 44 pt (the smallest is about 55 by 75 pt).

## How it is checked

- Unit tests `HomeShelfBoardLayoutTests`: the bag width per board, one, two, three and many bags (the board's width, whether it scrolls), empty, locked, the height limit, the 44 pt minimum, the larger bags at accessibility sizes.
- UI tests `HomeShelfBoardUITests`: the bags of both sections are reachable buttons with their labels, stand on the board's line, inside the board, four community bags fit the column's width, and the board starts on the column. `HomeColumnUITests` and `HomeGapUITests` measure the board instead of the old cards; the bag look tests of the Highlight read the new labels.
- The owner looks at it on the phone (a `human` issue): the boards look like the top one, the bags look the same, the labels are readable, nothing jumps (M14-T48).
