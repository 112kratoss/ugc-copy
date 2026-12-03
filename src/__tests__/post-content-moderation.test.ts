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

  it("reads a post's words only: no picture or clip is signed, downloaded or sent", async () => {
    // Owner, 2026-12-03: the picture check at posting is removed. A harmless
    // picture was covered as mature whenever OpenAI took over four seconds to
    // fetch it, and the prompt checks are the ones the owner keeps.
    const storage = storageMock();
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual' as const, input: 'text' as const }));

    await expect(checkPostContent({
      adminSupabase: storage.client,
      texts: ['Steamy night', null, '  ', 'a caption'],
      media: [
        { storagePath: `generated_images/${USER}/photo.jpg`, kind: 'image' },
        { storagePath: `generated_videos/${USER}/clip.mp4`, kind: 'video' },
        { storagePath: 'posts/post-1/photo.jpg', kind: 'image' },
        { storagePath: 'private-posts/post-1/clip.mp4', kind: 'video' },
      ],
    }, { moderate })).resolves.toEqual({ sexual: true, minors: false, checked: true, configured: true });

    expect(moderate).toHaveBeenCalledWith({
      prompts: ['Steamy night', 'a caption', 'Steamy night\na caption'],
      imageUrls: [],
      mode: 'full',
    });
    expect(storage.signed).toEqual([]);
    expect(storage.downloaded).toEqual([]);
  });

  it('says which posts were rated sexual about a minor', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual/minors' as const, input: 'text' as const }));
    await expect(checkPostContent({ adminSupabase: storageMock().client, texts: ['…'], media: [] }, { moderate }))
      .resolves.toEqual({ sexual: true, minors: true, checked: true, configured: true });
  });

  it('says unchecked when OpenAI cannot answer for the words, and never for a file', async () => {
    // A file nobody reads cannot leave a post unchecked, however many there are
    // and whether or not storage would hand them over.
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    const clips = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ storagePath: `private-posts/post-1/${name}.mp4`, kind: 'video' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock({ downloadFails: true, signFails: true }).client,
      texts: ['a title'],
      media: [{ storagePath: `generated_images/${USER}/photo.jpg`, kind: 'image' }, ...clips],
    }, { moderate: allowed })).resolves.toEqual({ sexual: false, minors: false, checked: true, configured: true });

    const unchecked = vi.fn(async () => ({
      outcome: 'unchecked' as const, reason: 'aborted', textUnchecked: true, checkedImages: 0, uncheckedImages: 0,
    }));
    await expect(checkPostContent({ adminSupabase: storageMock().client, texts: ['x'], media: [] }, { moderate: unchecked }))
      .resolves.toEqual({ sexual: false, minors: false, checked: false, configured: true });
  });

  // A post with no words at all (a picture posted with an empty title and caption) has nothing to
  // read: it is answered for, uncovered, and no request is made for it.
  it('answers for a post with no words without asking, and leaves it uncovered', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    try {
      const verdict = await checkPostContent({ adminSupabase: storageMock().client, texts: [null, '   ', undefined] });
      expect(verdict).toEqual({ sexual: false, minors: false, checked: true, configured: true });
      expect(postNeedsCover(verdict)).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('is clean when OpenAI allows everything it was shown', async () => {
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock().client,
      texts: ['A lighthouse at dawn'],
      media: [{ storagePath: `generated_images/${USER}/photo.jpg`, kind: 'image' }],
    }, { moderate: allowed })).resolves.toEqual({ sexual: false, minors: false, checked: true, configured: true });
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
