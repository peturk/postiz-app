---
name: social-type-clip
description: Produce short silent feature clips, screen demonstrations or an occasional launch film with approved brand assets.
---

# Feature clip

Choose two or three distinct moments from a public demo, an authorized recording or the brand's own material.
Use the problem or object, the visible action and the resulting state.
Keep the exact control text.
Use invented operational data with ordinary names, and add no sample label to it.
Inspect the full recording for identifiers, notices and unrelated tabs.
If footage is missing, return a shot list and the one capture needed.
Never fabricate a product screen or generate a replacement mascot.

> Sýndu fyrst það sem skiptir máli.
> Haltu myndinni kyrri á meðan hægt er að lesa textann.
> Endaðu á því sem breyttist.

## Render

Save two or three approved PNGs beside a JSON file like this one.

```json
{"brand":"reiknis","scenes":[
  {"file":"before.png","title":"Hvaða færsla á við?","line":"Bankaskráin er lesin inn handvirkt í Reiknís."},
  {"file":"after.png","title":"Færsla 1042.","line":"Hér er línan pöruð við bókaða færslu."}
]}
```

Run `node .agents/skills/social-type-clip/scripts/render.cjs brief.json new-output-directory` from the repo root.
Use a fresh directory because a repeat replaces matching output names.
The renderer reads official assets from yarnkin, available and accounting under ~/git or SOCIAL_REPOS.
Use the accounting checkout's Playwright Chromium installation and ffmpeg on PATH.
It emits full-size stills and silent 12-second H.264 cuts at 30 fps in 4:5 and 9:16.
Review every frame change, first and final holds, spelling, phone legibility, crop and control overlays.
Provide a plain-language description and timed text.
For speech also deliver checked captions and a transcript.
Return the local files for approval.

## Flagship film

Use the production notes in `docs/agents/fleet/2026-09-24-sporbok-brand-kit/PIPELINE.md` and `2026-09-25-yarnkin-films/README.md` for the corresponding brand.
Check archived claims, source paths and current art before reuse.
For Reiknís stay with a labeled demo and the Lyng kit.
Confirm rights, cost and voice before generating or licensing anything.
Check spoken Icelandic by ear and inspect the audio mix and every cut before review.

## Inspect the export

Use the [finished media review](../social-compose/SKILL.md#review-finished-media) before handoff.
Keep different text or numeric values on separate frames.
Use a clean cut or let the old words clear completely before the new ones appear.
The standard renderer requires ffprobe alongside ffmpeg.
