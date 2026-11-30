import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { checkPostContent } from '@/lib/post-content-moderation';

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
      })).resolves.toEqual({ sexual: false, minors: false, checked: false });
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
    }, { moderate, createFrames })).resolves.toEqual({ sexual: true, minors: false, checked: true });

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
      .resolves.toEqual({ sexual: true, minors: true, checked: true });
  });

  it('publishes as asked, marked unchecked, when a file cannot be read or OpenAI cannot answer', async () => {
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock({ downloadFails: true }).client,
      texts: ['a title'],
      media: [{ storagePath: `generated_videos/${USER}/clip.mp4`, kind: 'video' }],
    }, { moderate: allowed, createFrames: vi.fn() })).resolves.toEqual({ sexual: false, minors: false, checked: false });

    const unchecked = vi.fn(async () => ({
      outcome: 'unchecked' as const, reason: 'aborted', textUnchecked: true, checkedImages: 0, uncheckedImages: 0,
    }));
    await expect(checkPostContent({ adminSupabase: storageMock().client, texts: ['x'], media: [] }, { moderate: unchecked }))
      .resolves.toEqual({ sexual: false, minors: false, checked: false });
  });

  it('is clean when OpenAI allows everything it was shown', async () => {
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock().client,
      texts: ['A lighthouse at dawn'],
      media: [{ storagePath: `generated_images/${USER}/photo.jpg`, kind: 'image' }],
    }, { moderate: allowed })).resolves.toEqual({ sexual: false, minors: false, checked: true });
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
});
