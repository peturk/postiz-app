---
name: social-channel-instagram
description: Adapt an approved brand idea into a private Instagram Reel, carousel, still or Story brief for social-compose. Covers instagram and instagram-standalone.
---

# Instagram

Read the brand and the evidence for the scene first.
Prepare a local review package only.
Mark a missing or ambiguous brand account as disconnected and keep the work local.
Never upload, schedule or publish from this skill.

## Pick the sequence

- **Reel** - When movement proves the change, open on the relevant object, show one action and hold its visible result.
  Use the vertical 9:16 cut and keep text clear of controls.
- **Feed** - When the detail deserves a pause, use a 4:5 still or a short carousel.
  Give each frame one job and describe each image for accessibility.
- **Story** - Use only when requested or the brief specifies a time-bound update.
  Make each frame understandable alone, including the deadline when verified.

Ask only if the answer changes the edit.
For a vague launch, ask which visible step the viewer should recognize.
If usable footage is missing, return a shot list and flag the missing source.
Never substitute invented UI or a Facebook color card.

> Sýndu fyrst myndina sem á að fylgja verkinu.
> Sýndu síðan hvar hún birtist á verkinu í Sporbók.
> Haltu síðasta rammanum kyrrum svo heiti verksins sjáist.

Use this direction only with a verified demo and fictional job details.
Let the caption add the worksite consequence instead of repeating the screen text.
Include the cover line, frame order, Icelandic subtitles for speech, caption and visual description.
Review the crop and the full sequence on mute.
Check rights to every face, sound and image.

## Check Postiz compatibility

Use `instagram.dto.ts` and the matching Instagram provider under `libraries/nestjs-libraries/src`.
Verify the connected account's schema before any later handoff.
Both providers require media and cap the caption at 2,200 characters in this repo.
Use `post_type=post` with one MP4 for a Reel, or images for a feed post.
Use `post_type=story` only for a Story.
The `instagram` provider accepts at most ten attachments.
Its audio setting applies only to a single video Reel via Facebook Login.
Omit collaborators, trial distribution and added music unless explicitly requested and cleared.
