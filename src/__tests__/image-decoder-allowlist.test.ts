import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import rawSharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createGenerationImagePreview } from '@/lib/generation-media-preview';
import sharp, { IMAGE_DECODER_FORMATS, sniffRasterFormat } from '@/lib/image-decoder';
import { createPostMediaPreview } from '@/lib/post-media-preview';
import { encodeSupportPhoto } from '@/lib/support-photos';

/**
 * Security audit, 2026-11-26. An upload is admitted on the type it declares:
 * Storage and `upload-finalization.ts` read the Content-Type the client sent,
 * never the bytes. So a file stored as `image/png` can be anything, and sharp
 * picks its decoder from the bytes. Before this rule an SVG labelled as a PNG
 * went to librsvg (GHSA-wq5f-xc86-pv6w: memory corruption, possible remote
 * code execution) from the publish, profile, support and template paths.
 *
 * The rule: the server decodes only what begins as one of the raster formats
 * it stores, whatever a file calls itself, and only through
 * `src/lib/image-decoder.ts`, which reads the first bytes before sharp does.
 */

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>',
);

function sample() {
  return rawSharp({ create: { width: 64, height: 48, channels: 3, background: '#7c3aed' } });
}

/** A Storage stand-in that fails the test if anything is written to it. */
function storageThatMustStayEmpty() {
  const upload = vi.fn(async () => ({ error: null }));
  return {
    upload,
    supabase: {
      storage: { from: () => ({ upload, download: async () => ({ error: null, data: null }) }) },
    } as never,
  };
}

describe('the server decodes only the raster formats it stores', () => {
  it('reads JPEG, PNG, WebP, GIF and AVIF', async () => {
    const inputs = {
      jpeg: await sample().jpeg().toBuffer(),
      png: await sample().png().toBuffer(),
      webp: await sample().webp().toBuffer(),
      gif: await sample().gif().toBuffer(),
      heif: await sample().avif().toBuffer(),
    };
    for (const [format, bytes] of Object.entries(inputs)) {
      const metadata = await sharp(bytes).metadata();
      expect(metadata.format).toBe(format);
      expect(IMAGE_DECODER_FORMATS).toContain(format);
      expect(sniffRasterFormat(bytes)).toBe(format);
      // A decode to pixels, not only a header read.
      await expect(sharp(bytes).resize(8).webp().toBuffer()).resolves.toBeInstanceOf(Buffer);
    }
  });

  it('refuses SVG and TIFF bytes before any decoder sees them', async () => {
    const tiff = await sample().tiff().toBuffer();
    expect(() => sharp(SVG)).toThrow(/unsupported image format/i);
    expect(() => sharp(new Uint8Array(SVG))).toThrow(/unsupported image format/i);
    expect(() => sharp(SVG.buffer.slice(SVG.byteOffset, SVG.byteOffset + SVG.byteLength) as ArrayBuffer))
      .toThrow(/unsupported image format/i);
    expect(() => sharp(tiff)).toThrow(/unsupported image format/i);
  });

  it('refuses markup hidden behind a GIF, WebP or HEIF signature, and compressed SVG', () => {
    // GIF's, WebP's and HEIF's opening bytes can all be printable text, and
    // libvips takes a file whose first bytes are text and that carries `<svg`
    // near the start for SVG.
    for (const disguise of [
      Buffer.concat([Buffer.from('GIF89a'), SVG]),
      Buffer.concat([Buffer.from('RIFF\x10\x00\x00\x00WEBP'), SVG]),
      Buffer.concat([Buffer.from('    ftypavif'), Buffer.from('<SVG xmlns="http://www.w3.org/2000/svg"/>')]),
      Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    ]) {
      expect(sniffRasterFormat(disguise)).toBeNull();
      expect(() => sharp(disguise)).toThrow(/unsupported image format/i);
    }
  });

  it('reads a file\'s first bytes too, and takes no stream', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'magicbooklet-image-decoder-'));
    try {
      const svgFile = path.join(directory, 'picture.png');
      const pngFile = path.join(directory, 'real.png');
      await writeFile(svgFile, SVG);
      await writeFile(pngFile, await sample().png().toBuffer());
      expect(() => sharp(svgFile)).toThrow(/unsupported image format/i);
      await expect(sharp(pngFile).metadata()).resolves.toMatchObject({ format: 'png' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    // A stream's bytes cannot be read ahead of the decoder.
    expect(() => (sharp as unknown as () => unknown)()).toThrow(/unsupported image format/i);
    expect(() => sharp({ failOn: 'error' })).toThrow(/unsupported image format/i);
  });

  it('leaves the library whole for code that draws its own SVG', async () => {
    // Next's ImageResponse rasterises the SVG it draws with the same sharp in
    // the same process. Switching the SVG loader off process-wide (the first
    // form of this rule) broke the blog's social cards at build.
    const drawn = await rawSharp(SVG).png().toBuffer();
    expect((await rawSharp(drawn).metadata()).format).toBe('png');
  });

  it('still builds pictures from raw pixels and from nothing', async () => {
    const { data, info } = await sharp(await sample().png().toBuffer()).raw().toBuffer({ resolveWithObject: true });
    await expect(sharp(data, { raw: info }).png().toBuffer()).resolves.toBeInstanceOf(Buffer);
    await expect(
      sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).webp().toBuffer(),
    ).resolves.toBeInstanceOf(Buffer);
  });
});

describe('an SVG stored as a PNG is not rendered', () => {
  it('makes no post preview', async () => {
    const { supabase, upload } = storageThatMustStayEmpty();
    await expect(createPostMediaPreview({
      body: new Blob([SVG], { type: 'image/png' }),
      contentType: 'image/png',
      storagePath: 'post_media/11111111-1111-4111-8111-111111111111/post/picture.png',
      supabase,
    })).rejects.toThrow(/unsupported image format/i);
    expect(upload).not.toHaveBeenCalled();
  });

  it('makes no creation preview', async () => {
    const { supabase, upload } = storageThatMustStayEmpty();
    await expect(createGenerationImagePreview({
      body: new Blob([SVG], { type: 'image/png' }),
      storagePath: 'generated_images/11111111-1111-4111-8111-111111111111/picture.png',
      supabase,
    })).rejects.toThrow(/unsupported image format/i);
    expect(upload).not.toHaveBeenCalled();
  });

  it('is an unreadable support photo', async () => {
    await expect(encodeSupportPhoto(SVG)).resolves.toEqual({ ok: false, code: 'PHOTO_UNREADABLE' });
  });
});

/**
 * 2026-12-05: a gpt-image-2 creation (`fc387af2`) never got its grid preview
 * ("Input buffer contains unsupported image format", three attempts). The
 * picture was a valid PNG; right after IHDR it carried a `caBX` chunk, the
 * C2PA content credentials OpenAI signs its pictures with, and that manifest's
 * `c2pa.icon` assertion is an `image/svg+xml` logo starting at byte 305. The
 * first form of the rule refused any first kilobyte holding `<svg`, so every
 * picture ChatGPT makes was refused.
 */
const C2PA_ICON = Buffer.from(
  'jumb\x00\x00\x00\x1ejumdc2pa\x00c2pa.assertions\x00jumdc2pa.icon\x00bfdbimage/svg+xml\x00bidb'
  + '<svg width="716" height="716" viewBox="0 0 716 716" fill="none" xmlns="http://www.w3.org/2000/svg">'
  + '<path d="M0 0h716v716H0z" fill="#000"/></svg>',
  'latin1',
);

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A PNG shaped as ChatGPT's are: the credentials chunk straight after IHDR (signature 8 bytes, IHDR 25). */
async function pngWithContentCredentials() {
  const png = await sample().png().toBuffer();
  return Buffer.concat([png.subarray(0, 33), pngChunk('caBX', C2PA_ICON), png.subarray(33)]);
}

/** A JPEG with the same credentials where C2PA puts them in a JPEG, an APP11 segment straight after SOI. */
async function jpegWithContentCredentials() {
  const jpeg = await sample().jpeg().toBuffer();
  const data = Buffer.concat([Buffer.from('JP'), C2PA_ICON]);
  const segment = Buffer.concat([Buffer.from([0xff, 0xeb, (data.length + 2) >> 8, (data.length + 2) & 0xff]), data]);
  return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

describe('a PNG or JPEG carrying content credentials is read', () => {
  it('reads ChatGPT\'s PNG, with the SVG logo inside its credentials', async () => {
    const bytes = await pngWithContentCredentials();
    expect(bytes.subarray(0, 1024).toString('latin1')).toContain('<svg');
    expect(sniffRasterFormat(bytes)).toBe('png');
    expect((await sharp(bytes).metadata()).format).toBe('png');
    await expect(sharp(bytes).resize(8).webp().toBuffer()).resolves.toBeInstanceOf(Buffer);
  });

  it('reads a JPEG with the same credentials', async () => {
    const bytes = await jpegWithContentCredentials();
    expect(bytes.subarray(0, 1024).toString('latin1')).toContain('<svg');
    expect(sniffRasterFormat(bytes)).toBe('jpeg');
    expect((await sharp(bytes).metadata()).format).toBe('jpeg');
  });

  it('makes the creation\'s preview', async () => {
    // A Storage stand-in that keeps what is uploaded, for the read-back check.
    const stored = new Map<string, Blob>();
    const upload = vi.fn(async (filePath: string, body: Blob) => {
      stored.set(filePath, body);
      return { error: null };
    });
    const download = async (filePath: string) => ({ error: null, data: stored.get(filePath) ?? null });
    const supabase = { storage: { from: () => ({ upload, download }) } } as never;
    const result = await createGenerationImagePreview({
      body: new Blob([await pngWithContentCredentials()], { type: 'image/png' }),
      storagePath: 'generated_images/11111111-1111-4111-8111-111111111111/picture.png',
      supabase,
    });
    expect(result?.previewStoragePath).toMatch(/^generated_images\/11111111-1111-4111-8111-111111111111\/picture\.preview\./);
    expect(upload).toHaveBeenCalled();
  });

  async function polyglots() {
    const png = await sample().png().toBuffer();
    return [
      await pngWithContentCredentials(),
      await jpegWithContentCredentials(),
      Buffer.concat([png.subarray(0, 8), SVG]),
      Buffer.concat([png.subarray(0, 33), SVG]),
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), SVG]),
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), SVG]),
    ];
  }

  it('hands a PNG or JPEG carrying markup to its own decoder', async () => {
    for (const bytes of await polyglots()) {
      const outcome = await rawSharp(bytes).metadata().then(
        (metadata) => metadata.format,
        (error: Error) => error.message,
      );
      // A picture, or its own decoder's refusal; never librsvg's XML errors.
      expect(outcome).not.toMatch(/svg|xml|rsvg/i);
      expect(['png', 'jpeg'].includes(outcome ?? '') || /corrupt header|jpeg/i.test(outcome ?? '')).toBe(true);
    }
  });

  it('rests on libvips\' SVG loader refusing what opens like a PNG or JPEG, whatever loads first', () => {
    // libvips takes a file for SVG only when its first 24 bytes are plain text
    // and `<svg` follows near the start. A PNG opens on 0x89 and a JPEG on
    // 0xff. The test above passes whichever loader libvips tries first, and
    // librsvg's own parse failure would read as a refusal there (review of
    // #1040). So this one switches the PNG and JPEG loaders off, which
    // `sharp.block` does for the whole process, hence a child process: with
    // nothing else to claim them, each file must find no loader at all. Were
    // the SVG loader to claim one, the answer would be `svg` or librsvg's
    // XML error, and an update of libvips that loosened its SVG sniff fails
    // here before it reaches the server.
    const probe = `
      const sharp = require('sharp');
      sharp.block({ operation: ['VipsForeignLoadPng', 'VipsForeignLoadJpeg'] });
      const inputs = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      (async () => {
        const answers = {};
        for (const [name, base64] of Object.entries(inputs)) {
          answers[name] = await sharp(Buffer.from(base64, 'base64')).metadata()
            .then((metadata) => 'format ' + metadata.format, (error) => 'error ' + error.message.split('\\n')[0]);
        }
        process.stdout.write(JSON.stringify(answers));
      })();
    `;
    return (async () => {
      const inputs: Record<string, string> = {
        // Controls: the block holds, and the SVG loader is still on.
        cleanPng: (await sample().png().toBuffer()).toString('base64'),
        svg: SVG.toString('base64'),
      };
      (await polyglots()).forEach((bytes, index) => {
        inputs[`polyglot${index}`] = bytes.toString('base64');
      });
      const answers = JSON.parse(execFileSync(process.execPath, ['-e', probe], {
        cwd: process.cwd(),
        input: JSON.stringify(inputs),
        encoding: 'utf8',
      })) as Record<string, string>;
      expect(answers.cleanPng).toMatch(/^error .*unsupported image format/i);
      expect(answers.svg).toBe('format svg');
      for (const [name, answer] of Object.entries(answers)) {
        if (!name.startsWith('polyglot')) continue;
        expect({ name, answer }).toEqual({ name, answer: expect.stringMatching(/^error .*unsupported image format/i) });
      }
    })();
  });
});

describe('every decode goes through the allowlist', () => {
  const root = path.join(process.cwd(), 'src');
  const DECODER = path.join(root, 'lib', 'image-decoder.ts');

  function sourceFiles(directory: string): string[] {
    return readdirSync(directory).flatMap((name) => {
      const file = path.join(directory, name);
      if (statSync(file).isDirectory()) return name === '__tests__' ? [] : sourceFiles(file);
      return /\.(ts|tsx|mts|mjs)$/.test(name) ? [file] : [];
    });
  }

  it('imports sharp in one module only', () => {
    // A type-only import decodes nothing. Anything else reaches the library
    // without the check image-decoder.ts makes first.
    const direct = /(?:(?:import|export)\s+(?!type\b)[^;]*?from\s+['"]sharp['"]|import\(\s*['"]sharp['"]\s*\)|require\(\s*['"]sharp['"]\s*\))/;
    const offenders = sourceFiles(root)
      .filter((file) => file !== DECODER && direct.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(root, file));
    expect(offenders).toEqual([]);
  });

  it('runs on a sharp that carries the librsvg fix', () => {
    const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const [major, minor, patch] = manifest.dependencies.sharp.replace(/^[^0-9]*/, '').split('.').map(Number);
    // 0.35.5 ships librsvg 2.63.2. The check keeps an upload's SVG from the
    // decoder either way; the version covers the SVG the app draws itself.
    expect(major > 0 || minor > 35 || (minor === 35 && patch >= 5)).toBe(true);
  });
});
