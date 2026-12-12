/**
 * The picture a creation stores, fitted to the size a creation may store.
 *
 * A provider can hand back a picture larger than any picture this app keeps: a
 * 4K render of a busy photo is a PNG of 40 MB and more (Kling Image 4.0,
 * 2026-12-12). The `generated_images` bucket refuses anything over 25 MB, and
 * every reader of a creation's picture (a remix's or an edit's input, a
 * workflow step, the input check) holds it to the same 25 MB. So the import
 * stores such a picture re-encoded at the same size in pixels, rather than
 * raising a limit that every one of those readers would then meet.
 *
 * No `server-only`, as `image-decoder.ts`: scripts may load it under tsx.
 */
import { stat } from 'node:fs/promises';

import decodeImage from '@/lib/image-decoder';

/** The `generated_images` bucket's `file_size_limit` (migration 20260714100500). */
export const STORED_IMAGE_MAX_BYTES = 25 * 1024 * 1024;

/**
 * Tried in order, the first that fits is kept. 92 is indistinguishable from the
 * PNG at full size; the lower steps are there for a picture so busy that 92
 * still does not fit, which no 4K render measured so far has been.
 */
const QUALITY_LADDER = [92, 85, 78] as const;

/** The longest side a WebP can have. */
const WEBP_MAX_DIMENSION = 16_383;

export type FittedImage = {
  body: Buffer;
  contentType: 'image/jpeg' | 'image/webp';
  extension: 'jpg' | 'webp';
};

/**
 * Whether any pixel is see-through. An alpha channel alone does not say so:
 * Kling Image 4.0 writes RGBA PNGs whose every pixel is opaque.
 */
async function hasTransparency(filePath: string): Promise<boolean> {
  const { hasAlpha } = await decodeImage(filePath).metadata();
  if (!hasAlpha) return false;
  const { isOpaque } = await decodeImage(filePath).stats();
  return !isOpaque;
}

/**
 * Null when the file at `filePath` already fits. Otherwise the picture as a
 * JPEG, or a WebP when it has transparency, at the best quality that fits.
 * Throws, in the words the import alert reads as a size problem, when none does.
 */
export async function fitImageForStorage(
  filePath: string,
  { maxBytes = STORED_IMAGE_MAX_BYTES }: { maxBytes?: number } = {},
): Promise<FittedImage | null> {
  const { size } = await stat(filePath);
  if (size <= maxBytes) return null;

  const tooLarge = () => new Error(`Picture of ${size} bytes still exceeds the allowed size after re-encoding.`);
  const { pages = 1, width = 0, height = 0 } = await decodeImage(filePath).metadata();
  // An animation keeps every frame, so it goes to WebP as one; a JPEG would keep the first.
  const animated = pages > 1;
  const webp = animated || await hasTransparency(filePath);
  // WebP's own limit; past it the picture cannot be kept see-through, nor moving.
  if (webp && Math.max(width, height) > WEBP_MAX_DIMENSION) throw tooLarge();

  for (const quality of QUALITY_LADDER) {
    // `.rotate()` sets an EXIF orientation into the pixels, as the preview does,
    // since the re-encode keeps no metadata to say it.
    const image = decodeImage(filePath, { sequentialRead: true, animated }).rotate();
    if (webp) {
      const body = await image.webp({ quality, alphaQuality: 100 }).toBuffer();
      if (body.byteLength <= maxBytes) return { body, contentType: 'image/webp', extension: 'webp' };
    } else {
      // 4:4:4 keeps lettering crisp: product pages and posters carry text.
      const body = await image
        .removeAlpha()
        .jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:4:4' })
        .toBuffer();
      if (body.byteLength <= maxBytes) return { body, contentType: 'image/jpeg', extension: 'jpg' };
    }
  }

  throw tooLarge();
}
