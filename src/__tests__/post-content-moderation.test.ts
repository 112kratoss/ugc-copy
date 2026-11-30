import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { checkPostContent, hidePostRatedAboutMinors, postNeedsCover } from '@/lib/post-content-moderation';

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

  it('sends the text, each picture by a signed link and each clip as one grid of frames, and marks a sexual post', async () => {
    const storage = storageMock();
    const createGrid = vi.fn(async () => Buffer.from('grid'));
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual' as const, input: 'image' as const }));

    await expect(checkPostContent({
      adminSupabase: storage.client,
      texts: ['Steamy night', null, '  ', 'a caption'],
      media: [
        { storagePath: `generated_images/${USER}/photo.jpg`, kind: 'image' },
        { storagePath: `generated_videos/${USER}/clip.mp4`, kind: 'video' },
      ],
    }, { moderate, createGrid })).resolves.toEqual({ sexual: true, minors: false, checked: true, configured: true });

    expect(moderate).toHaveBeenCalledWith({
      prompts: ['Steamy night', 'a caption', 'Steamy night\na caption'],
      imageUrls: [
        `https://signed.example.com/generated_images/${USER}/photo.jpg?token=t`,
        `data:image/jpeg;base64,${Buffer.from('grid').toString('base64')}`,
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
    }, { moderate: allowed, createGrid: vi.fn() })).resolves.toEqual({ sexual: false, minors: false, checked: false, configured: true });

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

  it('reads every clip of a post, one grid each, and counts a sixth file as unread', async () => {
    const storage = storageMock();
    const createGrid = vi.fn(async () => Buffer.from('grid'));
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    const clips = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ storagePath: `private-posts/post-1/${name}.mp4`, kind: 'video' as const }));
    await expect(checkPostContent({ adminSupabase: storage.client, texts: [], media: clips }, { moderate: allowed, createGrid }))
      .resolves.toEqual({ sexual: false, minors: false, checked: false, configured: true });
    expect(createGrid).toHaveBeenCalledTimes(5);
    expect(allowed).toHaveBeenCalledWith(expect.objectContaining({ imageUrls: expect.arrayContaining([expect.stringMatching(/^data:image\/jpeg;base64,/)]) }));
  });

  it('reads a mature post\'s words alone, for minors alone', async () => {
    const storage = storageMock();
    const moderate = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await checkPostContent({
      adminSupabase: storage.client,
      texts: ['a title'],
      media: [{ storagePath: 'private-posts/post-1/a.mp4', kind: 'video' }],
      minorsOnly: true,
    }, { moderate });
    expect(moderate).toHaveBeenCalledWith({ prompts: ['a title'], imageUrls: [], mode: 'minors_only' });
    expect(storage.downloaded).toEqual([]);

    const minors = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual/minors' as const, input: 'text' as const }));
    await expect(checkPostContent({ adminSupabase: storage.client, texts: ['…'], media: [], minorsOnly: true }, { moderate: minors }))
      .resolves.toMatchObject({ minors: true });
  });

  it('hides a live post rated about a minor under the moderators\' account, and says when it cannot', async () => {
    const previous = process.env.ADMIN_REVIEWER_USER_ID;
    try {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      delete process.env.ADMIN_REVIEWER_USER_ID;
      const apply = vi.fn();
      await expect(hidePostRatedAboutMinors(storageMock().client, 'post-1', {}, apply as never)).resolves.toBe(false);
      expect(apply).not.toHaveBeenCalled();

      process.env.ADMIN_REVIEWER_USER_ID = '11111111-1111-4111-8111-111111111111';
      const applied = vi.fn(async () => ({ status: 'applied' }));
      await expect(hidePostRatedAboutMinors(storageMock().client, 'post-1', {}, applied as never)).resolves.toBe(true);
      const refused = vi.fn(async () => ({ status: 'invalid' }));
      await expect(hidePostRatedAboutMinors(storageMock().client, 'post-1', {}, refused as never)).resolves.toBe(false);
      expect(applied).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        postId: 'post-1', reviewerId: '11111111-1111-4111-8111-111111111111', action: 'hide',
      }));
    } finally {
      if (previous === undefined) delete process.env.ADMIN_REVIEWER_USER_ID;
      else process.env.ADMIN_REVIEWER_USER_ID = previous;
    }
  });

  it('covers what it could not check only where a key is configured', () => {
    expect(postNeedsCover({ sexual: true, minors: false, checked: true, configured: true })).toBe(true);
    expect(postNeedsCover({ sexual: false, minors: false, checked: false, configured: true })).toBe(true);
    expect(postNeedsCover({ sexual: false, minors: false, checked: true, configured: true })).toBe(false);
    expect(postNeedsCover({ sexual: false, minors: false, checked: false, configured: false })).toBe(false);
  });

  it('reads a post as one text too, and refuses a minor named in one field and sex in another', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock().client,
      texts: ['a 14-year-old girl', 'posing seductively in lingerie on the bed'],
      media: [],
    }, { moderate })).resolves.toEqual({ sexual: true, minors: true, checked: true, configured: true });
    expect(moderate).not.toHaveBeenCalled();
  });
});
