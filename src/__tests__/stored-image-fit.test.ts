import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import decodeImage from '@/lib/image-decoder';
import { fitImageForStorage, STORED_IMAGE_MAX_BYTES } from '@/lib/stored-image-fit';

async function writeUncompressedPng(
  filePath: string,
  width: number,
  height: number,
  channels: 3 | 4,
  { opaque = false }: { opaque?: boolean } = {},
) {
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      pixels[offset] = Math.floor((x * 255) / width);
      pixels[offset + 1] = Math.floor((y * 255) / height);
      pixels[offset + 2] = (x * y) % 251;
      if (channels === 4) pixels[offset + 3] = opaque || x < width / 2 ? 255 : 0;
    }
  }
  await decodeImage(pixels, { raw: { width, height, channels } })
    .png({ compressionLevel: 0 })
    .toFile(filePath);
}

describe('fitting a picture to what a creation may store', () => {
  let directory: string;
  let opaque: string;
  let transparent: string;
  let opaqueWithAlpha: string;
  let opaqueBytes: number;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'stored-image-fit-'));
    opaque = join(directory, 'opaque.png');
    transparent = join(directory, 'transparent.png');
    opaqueWithAlpha = join(directory, 'opaque-rgba.png');
    await writeUncompressedPng(opaque, 640, 480, 3);
    await writeUncompressedPng(transparent, 640, 480, 4);
    await writeUncompressedPng(opaqueWithAlpha, 640, 480, 4, { opaque: true });
    opaqueBytes = (await stat(opaque)).size;
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('is the generated_images bucket limit', () => {
    expect(STORED_IMAGE_MAX_BYTES).toBe(26_214_400);
  });

  it('leaves a picture that already fits as it is', async () => {
    await expect(fitImageForStorage(opaque, { maxBytes: opaqueBytes })).resolves.toBeNull();
  });

  it('re-encodes an opaque picture as a JPEG of the same size in pixels', async () => {
    const maxBytes = Math.floor(opaqueBytes / 4);
    const fitted = await fitImageForStorage(opaque, { maxBytes });

    expect(fitted).toMatchObject({ contentType: 'image/jpeg', extension: 'jpg' });
    expect(fitted!.body.byteLength).toBeLessThanOrEqual(maxBytes);
    await expect(decodeImage(fitted!.body).metadata()).resolves.toMatchObject({
      format: 'jpeg',
      width: 640,
      height: 480,
    });
  });

  it('keeps a transparent picture transparent, as a WebP', async () => {
    const fitted = await fitImageForStorage(transparent, { maxBytes: 200 * 1024 });

    expect(fitted).toMatchObject({ contentType: 'image/webp', extension: 'webp' });
    await expect(decodeImage(fitted!.body).metadata()).resolves.toMatchObject({
      format: 'webp',
      width: 640,
      height: 480,
      hasAlpha: true,
    });
  });

  // Kling Image 4.0's PNGs carry an alpha channel with every pixel opaque.
  it('treats a picture with an alpha channel but no see-through pixel as opaque', async () => {
    const fitted = await fitImageForStorage(opaqueWithAlpha, { maxBytes: 200 * 1024 });

    expect(fitted).toMatchObject({ contentType: 'image/jpeg', extension: 'jpg' });
    await expect(decodeImage(fitted!.body).metadata()).resolves.toMatchObject({ format: 'jpeg', hasAlpha: false });
  });

  it('turns a picture by its EXIF orientation, as its preview is turned', async () => {
    const turned = join(directory, 'turned.jpg');
    await decodeImage(opaque).jpeg({ quality: 100 }).withMetadata({ orientation: 6 }).toFile(turned);

    const fitted = await fitImageForStorage(turned, { maxBytes: (await stat(turned)).size - 1 });

    await expect(decodeImage(fitted!.body).metadata()).resolves.toMatchObject({ width: 480, height: 640 });
  });

  it('keeps every frame of an animation, as an animated WebP', async () => {
    const frames = 3;
    const pixels = Buffer.alloc(120 * 90 * frames * 4);
    for (let index = 0; index < pixels.length; index += 4) {
      pixels[index] = (index / 4) % 256;
      pixels[index + 1] = Math.floor(index / (120 * 90 * 4)) * 80;
      pixels[index + 3] = 255;
    }
    const animation = join(directory, 'animation.gif');
    await decodeImage(pixels, { raw: { width: 120, height: 90 * frames, channels: 4, pageHeight: 90 } })
      .gif({ delay: [100, 100, 100], loop: 0 })
      .toFile(animation);

    const maxBytes = (await stat(animation)).size - 1;
    const fitted = await fitImageForStorage(animation, { maxBytes });

    expect(fitted).toMatchObject({ contentType: 'image/webp', extension: 'webp' });
    expect(fitted!.body.byteLength).toBeLessThanOrEqual(maxBytes);
    await expect(decodeImage(fitted!.body, { animated: true }).metadata()).resolves.toMatchObject({ pages: frames });
  });

  it('refuses a see-through picture longer than a WebP can be, as a size problem', async () => {
    const wide = join(directory, 'wide.png');
    await writeUncompressedPng(wide, 16_400, 8, 4);

    await expect(fitImageForStorage(wide, { maxBytes: 1024 })).rejects.toThrow('exceeds the allowed size');
  });

  it('refuses, in the words the import alert reads as a size problem, when nothing fits', async () => {
    await expect(fitImageForStorage(opaque, { maxBytes: 512 })).rejects.toThrow('exceeds the allowed size');
  });
});
