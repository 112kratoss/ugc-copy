import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { checkPostContent, postNeedsCover, videoModerationSeekSeconds } from '@/lib/post-content-moderation';

function storageMock(options: { signFails?: boolean; downloadFails?: boolean } = {}) {
  const signed: string[] = [];
  const downloaded: string[] = [];
  const client = {
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (filePath: string) => {
          signed.push(`${bucket}/${filePath}`);
          return options.signFails
            ? { data: null, error: { message: 'nope' } }
            : { data: { signedUrl: `https://signed.example.com/${bucket}/${filePath}?token=t` }, error: null };
        },
        download: async (filePath: string) => {
          downloaded.push(`${bucket}/${filePath}`);
          return options.downloadFails
            ? { data: null, error: { message: 'nope' } }
            : { data: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' }), error: null };
        },
      }),
    },
  };
  return { client: client as never, signed, downloaded };
}

const USER = '28677503-bfbe-4e99-9105-b8f0c7e0e507';

describe('checkPostContent', () => {
  it('asks nothing, and reads no media, when no key is configured', async () => {
    const previous = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const storage = storageMock();
      await expect(checkPostContent({
        adminSupabase: storage.client,
        texts: ['a title'],
        media: [{ storagePath: `generated_videos/${USER}/clip.mp4`, kind: 'video' }],
      })).resolves.toEqual({ sexual: false, minors: false, checked: false, configured: false });
      expect(storage.signed).toEqual([]);
      expect(storage.downloaded).toEqual([]);
    } finally {
      if (previous !== undefined) process.env.OPENAI_API_KEY = previous;
    }
  });

  it('sends the text, each picture by a signed link and each clip as frames, and marks a sexual post', async () => {
    const storage = storageMock();
    const createFrames = vi.fn(async () => [Buffer.from('frame-a'), Buffer.from('frame-b')]);
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual' as const, input: 'image' as const }));

    await expect(checkPostContent({
      adminSupabase: storage.client,
      texts: ['Steamy night', null, '  ', 'a caption'],
      media: [
        { storagePath: `generated_images/${USER}/photo.jpg`, kind: 'image' },
        { storagePath: `generated_videos/${USER}/clip.mp4`, kind: 'video' },
      ],
    }, { moderate, createFrames })).resolves.toEqual({ sexual: true, minors: false, checked: true, configured: true });

    expect(moderate).toHaveBeenCalledWith({
      prompts: ['Steamy night', 'a caption'],
      imageUrls: [
        `https://signed.example.com/generated_images/${USER}/photo.jpg?token=t`,
        `data:image/jpeg;base64,${Buffer.from('frame-a').toString('base64')}`,
        `data:image/jpeg;base64,${Buffer.from('frame-b').toString('base64')}`,
      ],
      mode: 'full',
    });
    expect(storage.downloaded).toEqual([`generated_videos/${USER}/clip.mp4`]);
  });

  it('says which posts were rated sexual about a minor', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual/minors' as const, input: 'text' as const }));
    await expect(checkPostContent({ adminSupabase: storageMock().client, texts: ['…'], media: [] }, { moderate }))
      .resolves.toEqual({ sexual: true, minors: true, checked: true, configured: true });
  });

  it('says unchecked when a file cannot be read or OpenAI cannot answer', async () => {
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock({ downloadFails: true }).client,
      texts: ['a title'],
      media: [{ storagePath: `generated_videos/${USER}/clip.mp4`, kind: 'video' }],
    }, { moderate: allowed, createFrames: vi.fn() })).resolves.toEqual({ sexual: false, minors: false, checked: false, configured: true });

    const unchecked = vi.fn(async () => ({
      outcome: 'unchecked' as const, reason: 'aborted', textUnchecked: true, checkedImages: 0, uncheckedImages: 0,
    }));
    await expect(checkPostContent({ adminSupabase: storageMock().client, texts: ['x'], media: [] }, { moderate: unchecked }))
      .resolves.toEqual({ sexual: false, minors: false, checked: false, configured: true });
  });

  it('is clean when OpenAI allows everything it was shown', async () => {
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock().client,
      texts: ['A lighthouse at dawn'],
      media: [{ storagePath: `generated_images/${USER}/photo.jpg`, kind: 'image' }],
    }, { moderate: allowed })).resolves.toEqual({ sexual: false, minors: false, checked: true, configured: true });
  });

  it("reads a post's own media from its buckets: showcase_media, and post_media when private", async () => {
    const storage = storageMock();
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await checkPostContent({
      adminSupabase: storage.client,
      texts: [],
      media: [
        { storagePath: 'posts/post-1/photo.jpg', kind: 'image' },
        { storagePath: 'private-posts/post-1/photo.jpg', kind: 'image' },
        { storagePath: 'showcase/gen-1/cover.webp', kind: 'image' },
      ],
    }, { moderate: allowed });
    expect(storage.signed).toEqual([
      'showcase_media/posts/post-1/photo.jpg',
      'post_media/private-posts/post-1/photo.jpg',
      'showcase_media/showcase/gen-1/cover.webp',
    ]);
  });

  it('reads every clip of a post, frames spread across each one\'s length', async () => {
    const storage = storageMock();
    const createFrames = vi.fn(async (_blob: Blob, seconds?: readonly number[]) => (seconds ?? []).map((s) => Buffer.from(`f${s}`)));
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await checkPostContent({
      adminSupabase: storage.client,
      texts: [],
      media: [
        { storagePath: 'private-posts/post-1/a.mp4', kind: 'video', durationSeconds: 20 },
        { storagePath: 'private-posts/post-1/b.mp4', kind: 'video', durationSeconds: 8 },
        { storagePath: 'private-posts/post-1/c.mp4', kind: 'video' },
      ],
    }, { moderate: allowed, createFrames });
    expect(storage.downloaded).toHaveLength(3);
    expect(createFrames.mock.calls[0][1]).toEqual([1.25, 3.75, 6.25, 8.75, 11.25, 13.75, 16.25, 18.75]);
    expect(createFrames.mock.calls[1][1]).toEqual([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5]);
    expect(createFrames.mock.calls[2][1]).toHaveLength(8);
  });

  it('covers what it could not check only where a key is configured', () => {
    expect(postNeedsCover({ sexual: true, minors: false, checked: true, configured: true })).toBe(true);
    expect(postNeedsCover({ sexual: false, minors: false, checked: false, configured: true })).toBe(true);
    expect(postNeedsCover({ sexual: false, minors: false, checked: true, configured: true })).toBe(false);
    expect(postNeedsCover({ sexual: false, minors: false, checked: false, configured: false })).toBe(false);
  });

  it('spreads a clip\'s frames evenly, and uses the default seconds when its length is unknown', () => {
    expect(videoModerationSeekSeconds(9, 3)).toEqual([1.5, 4.5, 7.5]);
    expect(videoModerationSeekSeconds(null, 3)).toEqual([0.5, 3.5, 9]);
    expect(videoModerationSeekSeconds(undefined, 20)).toEqual([0.5, 1.5, 2.5, 3.5, 7, 9, 12, 15]);
  });
});
