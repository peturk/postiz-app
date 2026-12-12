---
name: social-channel-facebook
description: Prepare Facebook Page color, plain text, photo or video drafts in Postiz for Yarnkin, Sporbók or Reiknís.
---

# Facebook Page

Read the current integration schema and check Page identity and access separately.
A listed channel alone proves neither authorization nor health.
Use `post_type=post` for feed.
A requested Story needs an attachment and a separate review.

| Purpose | Treatment |
| --- | --- |
| Quick choice, favorite, incomplete line or moment | Use an approved brand color preset from the brand skill and an empty image array. Keep the body within 130 characters. |
| Text without a locked preset | Use a private plain-text preview. Do not borrow a preset from another brand. |
| Still or demo | Use a 4:5 feed cut, no preset, one uploaded attachment and a caption that adds a detail. |

Lead with a detail that earns the next sentence.
For a demonstration, ask which visible result matters only when unclear.
If the visual needs an explanation, include it in the caption.
The Facebook provider may omit alt text.
Use one optional first comment for context or a verified link, never to split an incomplete thought.
No reaction instructions, forced replies, tags, token votes or reach promises.
Use Page-original cleared material.
Check media and control overlays on a phone.

> Hvað sér sá sem tekur við verkinu á morgun?
> Láttu myndina sýna staðinn og textann segja hvað er eftir.

Check `facebook.dto.ts` and `facebook.provider.ts` against the connected account before handoff.
Upload through Postiz only after verifying the matching destination.
Hold drafts on a failed grant, stale time or uncertain result.
Check the calendar before retrying.
Community replies and profile edits need their own approval.
