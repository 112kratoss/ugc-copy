# Kie.ai — new models since 2026-11-14 (2026-12-12)

A pass over Kie's model sitemap (`kie.ai/sitemaps/models-0.xml`, 134 slugs; the market had 128
listings on 2026-11-14) against production's release `kie-models-20261114` (55 entries). The
listing dates are the sitemap's.

## Method

Each market page's `pricingDesc` (never `pricingDescCn`); the OpenAPI bodies at
`docs.kie.ai/market/<path>.md`, whose paths came from `docs.kie.ai/llms.txt`; and a zero-cost
`input: {}` probe of every id whose spec names a required field: `nano-banana-3`,
`kling-4-0/image` and the four LTX 2.5 ids answered 422 "… is required", a made-up id answered
422 "not supported", and the Kie balance stayed at 4278.49. HappyWan's spec names no required
field, so its probe would start a paid run and was not sent. Raw copies:
`UGC copy/archive/kie-models-2026-12-12/evidence/`.

## Added by release `kie-models-20261212` (not yet published)

| Model (listed) | App id | Provider ids | Credits | Evidence |
| --- | --- | --- | --- | --- |
| **Nano Banana 3** (12-09) | `nano-banana-3` | `nano-banana-3` | 4 / 6 / 9 at 1K / 2K / 4K | `nano-banana-3.md` |
| **Kling Image 4.0** (11-18) | `kling-4.0-image` | `kling-4-0/image` | 11.3 / 17 at 2K / 4K, + 0.5 per input picture | `kling-4-0-image.md` |
| **HappyWan** (12-07) | `happywan` | `happywan/video` | 10 / 20 / 40 per second (480P / 720P / 1080P), reference clips billed at the same rate | `happywan.md` |
| **HappyWan Prime** (12-07) | `happywan-prime` | `happywan/video-prime` | 13.6 / 28 / 56 per second | `happywan.md` |
| **LTX 2.5 Fast** (11-19) | `ltx-2.5-fast` | `ltx/2-5-fast-{text,image}-to-video` | 10.8 / 15.6 per second (720p / 1080p) | `ltx-2-5.md` |
| **LTX 2.5 Pro** (11-19) | `ltx-2.5-pro` | `ltx/2-5-pro-{text,image}-to-video` | 14.4 / 20.4 per second | `ltx-2-5.md` |

LTX 2.5 is web only: Lightricks is a new maker, and the apps name the companies a run's data goes
to (`ugc-mobile/lib/ai-data-consent.ts`) only in a store build or OTA. What the release leaves out,
and why:

- **8K** on Nano Banana 3 (18) and Kling Image 4.0 (28.3): imports and previews are untested at
  that size.
- **Nano Banana 3**'s mask and video reference, and its `-layer-decomposition`, `-segment` and
  `-upscale` endpoints: no creator surface takes them.
- **Kling Image 4.0**'s series mode (several pictures a run) and `kling-4-0/long-image`.
- **HappyWan Prime**'s reference clips: Prime bills input clip seconds at their own rate (8.16 /
  16.8 / 33.6), which the catalog's reference-adjustment pricing (one rate for output and clip
  seconds) cannot quote. HappyWan's edit and extend modes are left out too.
- **LTX 2.5 1440p** (22.8 a second, 10 s at most): the duration chips cannot differ by
  resolution. Its audio-to-video endpoint needs an audio input the video creator has no slot for.

## Listed, not added

- **LongCat Avatar 1.6** (12-07, `longcat/avatar-1-6`): image plus audio, like OmniHuman 2.0.
- **Kie Image Upscaler** and **Video Upscaler**: utilities with no creator surface.
- **Kie NSFW moderation** (11-23): not needed, OpenAI `omni-moderation-latest` already checks
  starts and posts (`generation-content-moderation.ts`, `post-content-moderation.ts`; owner,
  2026-12-12).
- **OmniHuman 2.0** stays out (audio input), and **Wan Animate 2** still has no API id.
- New chat, speech and music listings are not media models.
