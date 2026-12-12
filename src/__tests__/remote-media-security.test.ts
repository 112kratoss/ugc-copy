import { describe, expect, it, vi } from 'vitest';

import {
  downloadAllowlistedRemoteMedia,
  isPrivateOrSpecialIp,
  MAX_PROVIDER_IMAGE_OUTPUT_BYTES,
  MAX_REMOTE_MEDIA_BYTES,
  openAllowlistedRemoteMedia,
  remoteMediaByteLimit,
  RemoteMediaSecurityError,
  RemoteMediaTooLargeError,
} from '@/lib/remote-media-security';
import {
  isCanonicalStorageObjectPath,
  isStorageObjectOwnedByUser,
} from '@/lib/storage-ownership';

describe('remote media security', () => {
  it('rejects hosts outside the explicit allowlist before fetching', async () => {
    const fetcher = vi.fn();
    await expect(downloadAllowlistedRemoteMedia({
      url: 'https://attacker.invalid/input.png',
      kind: 'image',
      allowedHosts: ['media.example.test'],
      lookup: vi.fn(),
      fetcher,
    })).rejects.toBeInstanceOf(RemoteMediaSecurityError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('says which answer a refused request got, so a caller can tell a busy host from a refusal', async () => {
    const download = (status: number) => downloadAllowlistedRemoteMedia({
      url: 'https://media.example.test/voice.m4a',
      kind: 'audio',
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetcher: vi.fn(async () => new Response('nope', { status })),
    });
    await expect(download(503)).rejects.toMatchObject({ name: 'RemoteMediaSecurityError', status: 503 });
    await expect(download(404)).rejects.toMatchObject({ status: 404, message: 'Remote media request failed with status 404.' });
    // A refusal of the link or the bytes is no answer of the host's.
    await expect(downloadAllowlistedRemoteMedia({
      url: 'https://attacker.invalid/voice.m4a', kind: 'audio', allowedHosts: ['media.example.test'], lookup: vi.fn(), fetcher: vi.fn(),
    })).rejects.toMatchObject({ status: null });
  });

  it('rejects allowlisted hosts that resolve to private addresses', async () => {
    const fetcher = vi.fn();
    await expect(downloadAllowlistedRemoteMedia({
      url: 'https://media.example.test/input.png',
      kind: 'image',
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '169.254.169.254', family: 4 }],
      fetcher,
    })).rejects.toThrow('private or unsafe');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects oversized bodies before buffering them', async () => {
    await expect(downloadAllowlistedRemoteMedia({
      url: 'https://media.example.test/input.png',
      kind: 'image',
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetcher: vi.fn(async () => new Response('small', {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'content-length': String(30 * 1024 * 1024),
        },
      })),
    })).rejects.toThrow('exceeds the allowed size');
  });

  // A Kling Image 4.0 render at 4K came back as a 40.8 MB PNG (2026-12-12) and
  // was refused at the 25 MB a picture anyone uploads may be.
  describe('a provider\'s picture', () => {
    const openPicture = (bytes: number, options: { providerImageOutput?: boolean; kind?: 'image' | 'video' } = {}) =>
      openAllowlistedRemoteMedia({
        url: 'https://media.example.test/render.png',
        kind: options.kind ?? 'image',
        ...(options.providerImageOutput ? { providerImageOutput: true } : {}),
        allowedHosts: ['media.example.test'],
        lookup: async () => [{ address: '8.8.8.8', family: 4 }],
        fetcher: vi.fn(async () => {
          const head = new Uint8Array(64);
          head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
          return new Response(head, {
            status: 200,
            headers: { 'content-type': 'image/png', 'content-length': String(bytes) },
          });
        }),
      });

    it('over the upload cap is refused with an error that says it is a size refusal', async () => {
      const refusal = openPicture(41 * 1024 * 1024);
      await expect(refusal).rejects.toBeInstanceOf(RemoteMediaTooLargeError);
      await expect(openPicture(41 * 1024 * 1024)).rejects.toBeInstanceOf(RemoteMediaSecurityError);
    });

    it('is admitted under the provider ceiling when the caller says it is a provider output', async () => {
      const media = await openPicture(41 * 1024 * 1024, { providerImageOutput: true });
      expect(media.contentLength).toBe(41 * 1024 * 1024);
      await media.body.cancel();

      await expect(openPicture(MAX_PROVIDER_IMAGE_OUTPUT_BYTES + 1, { providerImageOutput: true }))
        .rejects.toBeInstanceOf(RemoteMediaTooLargeError);
    });

    // A host that sends no Content-Length is refused while the body streams.
    it('is refused mid-download, with the same error, when no length was announced', async () => {
      const media = await openAllowlistedRemoteMedia({
        url: 'https://media.example.test/render.png',
        kind: 'image',
        maxBytes: 64,
        allowedHosts: ['media.example.test'],
        lookup: async () => [{ address: '8.8.8.8', family: 4 }],
        fetcher: vi.fn(async () => {
          const chunks = [new Uint8Array(40), new Uint8Array(40)];
          chunks[0]!.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
          return new Response(new ReadableStream({
            start(controller) {
              for (const chunk of chunks) controller.enqueue(chunk);
              controller.close();
            },
          }), { status: 200, headers: { 'content-type': 'image/png' } });
        }),
      });
      expect(media.contentLength).toBeNull();
      await expect(new Response(media.body).arrayBuffer()).rejects.toBeInstanceOf(RemoteMediaTooLargeError);
    });

    it('widens only a picture: other kinds keep their own cap', () => {
      expect(MAX_PROVIDER_IMAGE_OUTPUT_BYTES).toBe(100 * 1024 * 1024);
      expect(remoteMediaByteLimit('image', undefined, { providerImageOutput: true })).toBe(MAX_PROVIDER_IMAGE_OUTPUT_BYTES);
      expect(remoteMediaByteLimit('image', 4096, { providerImageOutput: true })).toBe(4096);
      expect(remoteMediaByteLimit('image')).toBe(MAX_REMOTE_MEDIA_BYTES.image);
      expect(remoteMediaByteLimit('audio', undefined, { providerImageOutput: true })).toBe(MAX_REMOTE_MEDIA_BYTES.audio);
      expect(remoteMediaByteLimit('video', undefined, { providerImageOutput: true })).toBe(MAX_REMOTE_MEDIA_BYTES.video);
    });
  });

  it('holds a file a caller knows the size of to that size, and never to more than its kind allows', async () => {
    expect(remoteMediaByteLimit('video', 4096)).toBe(4096);
    expect(remoteMediaByteLimit('video', MAX_REMOTE_MEDIA_BYTES.video * 2)).toBe(MAX_REMOTE_MEDIA_BYTES.video);
    expect(remoteMediaByteLimit('video', 0)).toBe(MAX_REMOTE_MEDIA_BYTES.video);
    expect(remoteMediaByteLimit('video', Number.NaN)).toBe(MAX_REMOTE_MEDIA_BYTES.video);
    expect(remoteMediaByteLimit('video')).toBe(MAX_REMOTE_MEDIA_BYTES.video);

    const open = (maxBytes?: number) => openAllowlistedRemoteMedia({
      url: 'https://media.example.test/clip.mp4',
      kind: 'video',
      ...(maxBytes === undefined ? {} : { maxBytes }),
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      // An MP4's own first box (`ftyp`), so the opener's signature check passes.
      fetcher: vi.fn(async () => {
        const bytes = new Uint8Array(64);
        bytes.set([0, 0, 0, 0x20, ...Buffer.from('ftypisom')]);
        return new Response(bytes, {
          status: 200,
          headers: { 'content-type': 'video/mp4', 'content-length': '64' },
        });
      }),
    });
    await expect(open(32)).rejects.toThrow('exceeds the allowed size');
    const media = await open(64);
    expect(media.contentLength).toBe(64);
    await media.body.cancel();
  });

  it('downloads allowlisted public media with a timeout and manual redirects', async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    });
    const result = await downloadAllowlistedRemoteMedia({
      url: 'https://media.example.test/input.png',
      kind: 'image',
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetcher,
    });
    expect(result.blob.size).toBe(8);
    expect(result.blob.type).toBe('image/png');
  });

  // A staged track an installed iPhone app sent under its picker's name is served
  // under that name; it is read, checked and kept under the listed one.
  it.each([
    { served: 'audio/x-m4a', listed: 'audio/mp4', bytes: [0, 0, 0, 0x1c, ...Array.from('ftypM4A ', (c) => c.charCodeAt(0))] },
    { served: 'audio/vnd.wave', listed: 'audio/wav', bytes: Array.from('RIFF\u0000\u0000\u0000\u0000WAVE', (c) => c.charCodeAt(0)) },
  ])('takes audio served as $served under $listed', async ({ served, listed, bytes }) => {
    const result = await downloadAllowlistedRemoteMedia({
      url: 'https://media.example.test/voice-memo',
      kind: 'audio',
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetcher: vi.fn(async () => new Response(new Uint8Array(bytes), {
        status: 200,
        headers: { 'content-type': served },
      })),
    });
    expect(result.blob.type).toBe(listed);
  });

  it('rejects content that does not match its declared media type', async () => {
    await expect(downloadAllowlistedRemoteMedia({
      url: 'https://media.example.test/not-really-an-image.png',
      kind: 'image',
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetcher: vi.fn(async () => new Response('<html>not an image</html>', {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })),
    })).rejects.toThrow('do not match');
  });

  it('fails closed with a security error when a fetch adapter omits response headers', async () => {
    await expect(downloadAllowlistedRemoteMedia({
      url: 'https://media.example.test/input.png',
      kind: 'image',
      allowedHosts: ['media.example.test'],
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetcher: vi.fn(async () => ({
        ok: true,
        status: 200,
      }) as Response),
    })).rejects.toMatchObject({
      name: RemoteMediaSecurityError.name,
      message: 'Remote response is not valid image media.',
    });
  });

  it('recognizes private IPs and rejects cross-user or traversal storage paths', () => {
    expect(isPrivateOrSpecialIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrSpecialIp('10.0.0.1')).toBe(true);
    expect(isPrivateOrSpecialIp('::1')).toBe(true);
    expect(isPrivateOrSpecialIp('ff02::1')).toBe(true);
    expect(isPrivateOrSpecialIp('2001:db8::1')).toBe(true);
    expect(isPrivateOrSpecialIp('2606:4700:4700::1111')).toBe(false);
    expect(isPrivateOrSpecialIp('8.8.8.8')).toBe(false);
    expect(isCanonicalStorageObjectPath('user-1/generation/file.png')).toBe(true);
    expect(isCanonicalStorageObjectPath('user-1/%2e%2e/victim/file.png')).toBe(false);
    expect(isCanonicalStorageObjectPath('user-1/%25252e%25252e/victim/file.png')).toBe(false);
    expect(isStorageObjectOwnedByUser('victim-1/file.png', 'user-1')).toBe(false);
    expect(isStorageObjectOwnedByUser('user-1/file.png', 'user-1')).toBe(true);
  });
});
