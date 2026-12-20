# 0096 The public name is Mokiva; the internal name stays Cupmark

- Status: accepted (owner, 2026-12-11: the name Mokiva may appear anywhere in the repository; "Mokiva shall be the signature"; the status word after the name, Trial or Premium; the three questions of the design note answered in the owner's decisions of the batch)
- Date: 2026-12-11
- Decided by: owner (the name and the signature); lead under ADR 0014 for the keep-list below
- Task: M7-T129 (rename) and M14-T51 (signature), batch `ios-brand-1`. Design: `docs/design/brand-rename-and-signature.md`.

## Context

The working name Cupmark is used by another coffee app. The owner chose the new public name Mokiva before the release. Renaming everything would touch identifiers that people never see but that the store, the sign-in, the purchases and the live AWS resources depend on. Those identifiers keep the old name.

## Decision

1. **The public name is Mokiva.** Every name a person sees says Mokiva: the app strings (English and German), the Info.plist texts (the name under the icon, the camera and location prompts), the export file (`mokiva-export-YYYY-MM-DD.csv`), the look log header, the StoreKit test group, the What's new notes, and UI-test fixture place names that a screenshot could show. A test (`RetiredWordsTests`) finds no `Cupmark` in the catalogue values or in the Info.plist texts.
2. **Where the name is a title, it is the signature.** The handwritten signature `BrandSignature` (the owner's approved rendering, the PNG of `site/assets/brand/`, copied unchanged, never recoloured, redrawn or stretched) stands for the name where the app shows it as a title: the Home title plate and the sign-in header. Only `BrandSignatureView` draws it. The repository's file-name check for picture sets (`scripts/ios-scripts.test.mjs` [now `scripts/ios-*.test.mjs`, split by area in M19-T47]) exempts this one set, because its picture is the name by design; its file name is `brand-signature.png`. Plain text uses of the name stay text (system alerts, the share sheet, the name under the icon, the catalogue).
3. **The status word.** On Home, after the signature, a word from the existing entitlement: `Trial` in the server's free month, `Premium` with a subscription; nothing on the free tier or after a subscription ended. Two catalogue keys, the same word in English and German. No new API field, no StoreKit call, no price, date or count of days. Subscriptions should be named "Premium" in App Store Connect (owner action, see the `human` issue of the batch), so the word and the paywall agree.
4. **The sign-in card title is "Welcome" / "Willkommen"**, because the signature carries the name.
5. **The Brand rule.** The `Brand*` image sets are never recoloured. A dark tint of the signature on a light ground is not used in this batch; if one is ever needed, it is drawn from the same asset as a template, and this ADR gets a line first.

## What stays Cupmark (the keep-list)

| Stays | Why |
| --- | --- |
| Bundle id `app.cupmark.Cupmark` and the test bundles | the App Store record, the purchases and the server's transaction check (`backend/src/apple/signed-data.ts`, `APP_BUNDLE_ID`) are tied to it; it cannot change for a published app |
| Xcode project, target, scheme, module `Cupmark` (`PRODUCT_NAME`), the folders `ios/Cupmark*`, the file `ios/StoreKit/Cupmark.storekit` | not seen by anyone; renaming breaks every path, script and `@testable import` |
| Keychain services `app.cupmark.Cupmark.auth.<stage>` and the deletion service, the notification names, the `Logger` subsystem, the launch arguments `-Cupmark...`, the Info.plist keys `Cupmark...` (`CupmarkStage`, `CupmarkRedirectURL` and the rest), the multipart boundary | a new keychain name would sign everybody out and lose a pending account deletion; the launch arguments and keys are read by tests and scripts |
| URL scheme `cupmark://auth` and `cupmark://signout` | the Cognito callback URLs; a change needs an infra deploy and is not seen |
| All `cupmark-` AWS resources, the `Cupmark` IAM names, the `/cupmark/<stage>/...` parameters, the `project=cupmark` tag | invariant 9 and the guardrail policies are written against them |
| The repository name, the `contracts/` titles ("Cupmark API"), the operator's admin page | not seen by app users |
| The User-Agent of the server's calls to Open Food Facts and the picture fetcher (`Cupmark/<version>`) | not seen by app users; may change in a later backend task |

## Consequences

- The name under the icon, the App Store name and the subtitle are set by the owner in App Store Connect (a `human` issue). The App Store name must be at most 30 characters and must not be a keyword list. A prod build waits for the owner's trademark check and the store name; dev builds go ahead.
- Old screenshots, the TestFlight "What to test" text and the old site pages still say Cupmark until they are redone (M18-T12).
- The privacy and consent texts now say Mokiva. The operator (the controller) is unchanged, so no new consent is asked; this is an assumption for the lawyer (`docs/design/privacy-lawyer-checklist.md`).
