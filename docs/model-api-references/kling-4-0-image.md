# Kling Image 4.0 — verified provider evidence (2026-12-12)

Captured on 2026-12-12 from `https://docs.kie.ai/market/kling-4-0/image.md` (OpenAPI body) and the
market page `https://kie.ai/kling-image-4-0` (`pricingDesc`). Raw copies:
`UGC copy/archive/kie-models-2026-12-12/evidence/` (`full_kling-4-0_image.md`,
`pricing-kling-image-4-0-2026-12-12.txt`). Listed by Kie on 2026-11-18. Credits are Kie credits
1:1 (1 credit = $0.005).

## Provider id

| Shape | `model` enum | `required` |
| --- | --- | --- |
| Text and references | `kling-4-0/image` | `prompt` |

One endpoint for both: "omit `image_urls` for pure text-to-image" (:17-21). A zero-cost probe
(`input: {}`) answered `422 prompt is required` on 2026-12-12: live, no task created (balance
4278.49 before and after; `archive/kie-models-2026-12-12/probe-results.txt`).

`kling-4-0/long-image` (one long web or product page per task, 42.5–155 credits) is a different
product and is not offered.

## Inputs

The body is `additionalProperties: false` (:63, :87), so a field it does not name is refused.

- `prompt` — "required, max 20000 characters" (:90-107). "When reference images are provided,
  mention them as `@image_1`, `@image_2` … in the same order as `image_urls`; mention elements as
  `@name`. Mentioning an image that was not provided returns a parameter error and the task is not
  created." Kling 4.0 video reads mentions the same way (`kling-4-0.md`), so the app's
  `kling4ProviderPrompt` (`src/lib/kling-4-prompt.ts`) rewrites each picture's @handle to its
  `@image_N` and the start refuses an `@` that would name nothing.
- `image_urls` — "Reference images (optional, up to 10)", `maxItems: 10`; "jpg, jpeg, png; max
  20MB each" (:108-125).
- `elements` — named subjects of 2–4 pictures each; with `image_urls` "together cannot exceed 10
  items" (:126-196). Not sent: the image creators have no multi-picture subject.
- `mode` — `default` (count 1–9) or `series` (a coherent set, count 2–10) (:197-211). Sent as
  `default`.
- `resolution` — `2k`, `4k`, `8k`, lowercase; default `2k` (:212-222). "`2k` / `4k` usually return
  PNG, `8k` returns JPEG" (:24-25).
- `aspect_ratio` — `auto`, `9:16`, `2:3`, `3:4`, `1:1`, `4:3`, `3:2`, `16:9`, `21:9`; default
  `auto` (:223-239).
- `count` — integer 1–10, default 1 (:240-251). Sent as 1: the app stores one picture per run.

## Price (`pricingDesc`, 2026-12-12)

```
2K: 11.3 credits ($0.0565), 4K: 17 credits ($0.085), 8K: 28.3 credits ($0.1415) per output image, in default or series mode. Each reference image or element adds 0.5 credits ($0.0025). All tiers about 10% below Kling's official pricing.
```

Per image: **2K 11.3, 4K 17**, plus **0.5 for every reference picture**. "About 10% below Kling's
official pricing" is Kie's standing rate, the wording Kling 4.0's page carries; no dated offer. A
run is charged whole credits, so 2K is 12 and 4K is 17 before references.

## Shipped (2026-12-12)

App id `kling-4.0-image`, maker Kuaishou, a hand-written body (the prompt rewrite does not fit the
declarative adapter): `prompt` (handles as `@image_N`), `image_urls` when there are references,
`resolution` lowercased, `aspect_ratio`, `mode: default`, `count: 1`. 2K and 4K; 8K is left out
for the same reason as Nano Banana 3's (`nano-banana-3.md`). Enhance has its own playbook.
