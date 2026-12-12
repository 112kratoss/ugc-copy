# Nano Banana 3 — verified provider evidence (2026-12-12)

Captured on 2026-12-12 from `https://docs.kie.ai/market/google/nano-banana-3.md` (OpenAPI body)
and the market page `https://kie.ai/nano-banana-3` (`pricingDesc`). Raw copies:
`UGC copy/archive/kie-models-2026-12-12/evidence/` (`full_google_nano-banana-3.md`,
`pricing-nano-banana-3-2026-12-12.txt`). Listed by Kie on 2026-12-09 (models sitemap
`<lastmod>`). Credits are Kie credits 1:1 (1 credit = $0.005).

## Provider id

| Shape | `model` enum | `required` |
| --- | --- | --- |
| Text and references | `nano-banana-3` | `prompt` |

Endpoint `POST /api/v1/jobs/createTask`, the shared status and callback path. A zero-cost probe
(`{"model":"nano-banana-3","input":{}}`) answered `422 prompt is required` on 2026-12-12: the id is
live, and no task was created (balance 4278.49 before and after;
`archive/kie-models-2026-12-12/probe-results.txt`).

The page also lists `nano-banana-3-layer-decomposition`, `nano-banana-3-segment` and
`nano-banana-3-upscale`. They take one picture and return several files or no prompt, so they are
not creator models and are not offered.

## Inputs

- `prompt` — `maxLength: 20000` (:176-197). Above the app's shared 10,000, so no entry in
  `provider-prompt-limits.ts`.
- `image_input` — `maxItems: 14`, "up to 10 object images ... and up to 4 character images",
  "Accepted types: JPEG, PNG, WEBP; max 50 MB per file" (:198-230). Referred to in the prompt by
  order ("the first image", "Image 2").
- `aspect_ratio` — `1:1`, `2:3`, `3:2`, `1:4`, `4:1`, `3:4`, `4:3`, `4:5`, `5:4`, `1:8`, `8:1`,
  `9:16`, `16:9`, `21:9`, `auto`; default `auto` (:231-268). The same list as Nano Banana 2.1.
- `resolution` — `1K`, `2K`, `4K`, `8K` (uppercase K); default `1K` (:269-297).
- `output_format` — `auto`, `png`, `jpeg`, `jpg`, `webp`; default `auto` (:403-429).
- `background` (`auto` / `transparent` / `opaque`), `video_url` (a YouTube link or clip as a
  reference) and `mask_url` (masked edit) — not sent: the creators have no control for them.

The fields the app sends (`prompt`, `image_input`, `aspect_ratio`, `resolution`,
`output_format: jpg|png`) are Nano Banana 2.1's names and values, so the body is
`NANO_BANANA_ADAPTER_CONFIG`'s. One task returns one image (:73-77).

## Price (`pricingDesc`, 2026-12-12)

```
4 credits ($0.02) for 1K, 6 credits ($0.03) for 2K, 9 credits ($0.045) for 4K, and 18 credits ($0.09) for 8K — 1K/2K 40%, 4K 60% and 8K 73% below official pricing.
```

Per image, by resolution: **1K 4, 2K 6, 4K 9** (8K 18, not offered). No reference surcharge. The
"below official pricing" line is Kie's standing rate against Google's API, as on Nano Banana 2.1's
page; no "limited-time", "until" or "% off" wording.

## Shipped (2026-12-12)

App id `nano-banana-3`, maker Google, Nano Banana 2.1's adapter config, 1K/2K/4K, the 2.1 ratio
list, `jpg`/`png`, up to 14 references, its own Enhance playbook (14 references, the 2.1 grammar).

8K is left out for now: a 67-megapixel output has never gone through the import, the preview
renditions or the feed, and Kie's tier list offers 4K at the same price as 2.1 already. A later
release can add it once one 8K run has been imported end to end.
