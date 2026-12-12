---
name: social-channel-youtube
description: Prepare a private YouTube Shorts brief for social-compose, including title, description, audience review and video checks.
---

# YouTube Shorts

Prepare a local review package only.
Flag any missing or ambiguous brand channel.
Never upload, schedule or publish from this skill, even with private visibility.

## Tell one complete story

Use the vertical 9:16 cut and start on the action a viewer came to see.
When adapting a longer film, keep one complete action and remove any reference to earlier scenes.
Keep the release claim as narrow as the footage.
If the answer is unclear, ask which action the viewer should understand by the final frame.

> Sýndu foreldri hvernig má lesa sömu blaðsíðuna á tveimur tungumálum.
> Haltu myndinni á síðunni á meðan textinn breytist.
> Gefðu lesandanum tíma til að lesa báðar útgáfur.

Use this Yarnkin direction only when both versions of the chosen page are verified and cleared.
A possible title is `Sama blaðsíða á íslensku og ensku | Yarnkin`.
Return the title, a short description adding context, opening frame, shot timings, subtitles and a thumbnail suggestion.
Check that the action is legible with sound off and that platform controls leave subtitles visible.
Check Icelandic names and timing against the audio.
Preview once with sound and once muted.
Verify rights to voice, book pages, footage and music.

## Separate audience from visibility

Read `youtube.settings.dto.ts` and `youtube.provider.ts` under `libraries/nestjs-libraries/src`.
Check the connected channel's current schema before a later handoff.

- The local provider expects one MP4, a title of 2 to 100 characters and a description up to 5,000 characters.
  It has no separate Shorts switch.
- Record the intended visibility (`type` of `public`, `private` or `unlisted`) separately from the Postiz draft state.
  Leave an unresolved choice open for review.
- Confirm the audience designation for this exact edit, especially for Yarnkin.
  If missing, ask “What made-for-kids designation do you approve for this exact cut?”
  Record an explicit owner decision for `selfDeclaredMadeForKids` (`yes` or `no`).
  The provider maps an omitted value to false.
  Hold the handoff until the decision is clear.
