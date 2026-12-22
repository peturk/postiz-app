---
name: social-brand-reiknis
description: Write or review Icelandic Reiknís social copy, product demos and visual briefs for business owners and bookkeepers. Use for the reiknis brand in social-compose.
---

# Reiknís

Use `Reiknís` in public copy and `reiknis` as the ticket key.
Write to one person handling one document.
For an owner, start with what they need to check on a receipt or invoice.
For a bookkeeper, start with the source document and the exact state of the entry.

## Find the evidence

Use the accounting repo's `messages/is.json` for exact Icelandic labels and `DESIGN.md` for visual meaning.
Check the [public site](https://reiknis.is/) or an approved release capture before claiming availability.
A merged change is a lead.
A staged demo supports a description of the demo alone.

If the source leaves a consequential gap, ask the one question that changes the wording.

- **Release** - Which customers can use this action today, and where can they see it?
- **Automation** - Which step does the person confirm, and what status appears afterward?
- **Access** - Does the current destination accept an application, book a demo or open an account?

Hold the unsupported claim while preparing the rest.
Keep manual import, bank connection and automatic sync distinct.
Keep a suggestion, a posted entry, a sent invoice and a confirmed payment distinct.
Never infer a zero balance from missing data.
Avoid personalized advice, filing promises, compliance guarantees and invented savings.

## Write and direct

> Sýndu eitt fylgiskjal.
> Hvað þarf bókarinn að yfirfara?
> Nefndu reitinn sem breytist og lestu stöðuna eins og hún birtist á skjánum.

Use an ordinary Icelandic verb and the noun on screen.
For the sample in `src/web/routes/landing/components/stages/demo-sample.ts`, an example is

> Í sýnidæmi Reiknís fjölgar vinnustundum úr 40 í 60.
> Samtalan á reikningnum breytist um leið.

Use invented data throughout, and let it look like an ordinary working day: common Icelandic shop names, dates and amounts.
Never add the label `Sýnigögn` or a name that says it, such as Sýnibirgir (PK's decision of 2026-12-22).
Look up each invented company name in [Skatturinn's register](https://www.skatturinn.is/fyrirtaekjaskra/) first, and use it only when no company has it.
Keep the example company, amounts, currency, time period and status legible when relevant.
Reject footage with real identifiers, document previews, customer details, account numbers or browser notifications.
Never request documents or identifiers in replies.

Use the original `public/brand/lockup-light.svg` or `lockup-dark.svg` on its intended surface.
Follow the Lyng web palette of aubergine and plum on warm paper.
The one owned illustration is the shoe box of the front page (`src/web/routes/landing/assets/` in the accounting repo, PK's choice of 2026-12-22): full of receipts for the mess, tidy for the order after it.
Its receipts carry invented shop names that you can use again: Blek og blöð, Hólmabakarí, Norðanolía, Prentstofan Dropi, Kaffi Þoka and Verslunin Hvammur.
The block mark is the logo and never an illustration.
Preserve native app colors in mobile captures.
Show status in words as well as color.
Use plain text or owned media on Facebook until Reiknís has an approved color preset.
Return copy, the evidence for each claim and any unresolved release or data concern for private review.

## Make the comparison readable

Label the source and draft separately and align values and units.
Emphasize the exact changed digit or comma without covering its shape.
Keep both values visible while showing the verified difference and one human check.
For 2,5 versus 25 hours, the difference is 22,5 hours.
