import { describe, expect, it, vi } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { creationShareLinkSheetInput, creationShareLinkTitle, shareCreationByLink } from '@/lib/creation-share-link';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { SHARE_CREATION_LINK_FAILED } from '@/lib/post-publish-policy/post-visibility';

const source = {
  title: null,
  prompt: 'A lighthouse on a cliff at dusk, waves below',
  model: 'nano-banana',
  category: 'image',
  creationMode: null,
};

describe('the title a creation shared by link goes out under', () => {
  it("is the creation's own title where it has one", () => {
    expect(creationShareLinkTitle({ ...source, title: '  Lighthouse study  ' })).toBe('Lighthouse study');
  });

  it("is the composer's suggestion where it has none: the opening of its prompt", () => {
    expect(creationShareLinkTitle(source)).toBe('Lighthouse on a cliff at dusk, waves below');
  });

  it('names what was made for a motion transfer, whose prompt says how to move', () => {
    expect(creationShareLinkTitle({ ...source, category: 'video', creationMode: 'motion' })).not.toContain('lighthouse');
  });

  it('keeps an own title within the length a post takes', () => {
    expect(creationShareLinkTitle({ ...source, title: 'x'.repeat(140) })).toHaveLength(100);
  });
});

describe('sharing a creation by link', () => {
  it('asks the publish route for a post shared by link, with no recipe inputs', async () => {
    const publishGeneration = vi.fn(async () => ({
      success: true,
      postId: 'post-7',
      visibility: 'unlisted' as const,
      showcasePath: '/showcase/post-7',
      ownerPath: null,
      resourceBundlePath: null,
    }));

    await expect(shareCreationByLink({ api: { publishGeneration }, generationId: 'gen-1', titleSource: source }))
      .resolves.toEqual({ postId: 'post-7', showcasePath: '/showcase/post-7' });
    expect(publishGeneration).toHaveBeenCalledWith({
      generationId: 'gen-1',
      visibility: 'unlisted',
      title: 'Lighthouse on a cliff at dusk, waves below',
      shareInputMediaForRemix: false,
      onlyIfUnposted: true,
    });
  });

  it("names the post's page where the answer gives no path", async () => {
    const publishGeneration = vi.fn(async () => ({
      success: true,
      postId: 'post-7',
      visibility: 'unlisted' as const,
      showcasePath: null,
      ownerPath: null,
      resourceBundlePath: null,
    }));

    await expect(shareCreationByLink({ api: { publishGeneration }, generationId: 'gen-1', titleSource: null }))
      .resolves.toEqual({ postId: 'post-7', showcasePath: '/showcase/post-7' });
    // With nothing to suggest from, the server keeps the creation's own title.
    expect(publishGeneration).toHaveBeenCalledWith({
      generationId: 'gen-1',
      visibility: 'unlisted',
      shareInputMediaForRemix: false,
      onlyIfUnposted: true,
    });
  });

  it('hands out no link for an answer that is not a post shared by link', async () => {
    const publishGeneration = vi.fn(async () => ({
      success: true,
      postId: 'post-7',
      visibility: 'private' as const,
      showcasePath: null,
      ownerPath: '/post/post-7',
      resourceBundlePath: null,
    }));

    await expect(shareCreationByLink({ api: { publishGeneration }, generationId: 'gen-1', titleSource: source }))
      .rejects.toThrow(SHARE_CREATION_LINK_FAILED);
  });

  // A card can read unposted when it is not (a reel opened from a push, Home's list leaving an
  // archived post out). The server writes nothing over the post that is there; where that post is
  // on show, its link is what the press was for (PR 1020's max review, 2026-12-03).
  it('hands out the link of a post the creation already has, where it is on show', async () => {
    const documented = mobileApiContract.endpoints.publishGeneration.sharedByLink.alreadyPosted;
    const publishGeneration = vi.fn(async () => {
      throw Object.assign(new Error(documented.response.error), { status: documented.status, details: documented.response });
    });

    await expect(shareCreationByLink({ api: { publishGeneration }, generationId: 'gen-1', titleSource: source }))
      .resolves.toEqual({ postId: documented.response.postId, showcasePath: documented.response.showcasePath });
  });

  it('passes on the refusal where the post it already has is not on show', async () => {
    const documented = mobileApiContract.endpoints.publishGeneration.sharedByLink.alreadyPosted;
    const publishGeneration = vi.fn(async () => {
      throw Object.assign(new Error(documented.notOnShow.error), { status: documented.status, details: documented.notOnShow });
    });

    await expect(shareCreationByLink({ api: { publishGeneration }, generationId: 'gen-1', titleSource: source }))
      .rejects.toThrow(documented.notOnShow.error);
  });

  it("passes on the server's own refusal", async () => {
    const publishGeneration = vi.fn(async () => { throw new Error('This creation cannot be shared.'); });

    await expect(shareCreationByLink({ api: { publishGeneration }, generationId: 'gen-1', titleSource: source }))
      .rejects.toThrow('This creation cannot be shared.');
  });
});

// The link goes out alone. A reel item's title falls back to the creation's prompt, and Android
// puts a share's title in the message: an untitled creation's whole prompt, a paid version's
// included, went into the chat above the link (PR 1020's max review, 2026-12-03).
describe('what the share sheet is given for a creation shared by link', () => {
  const url = 'https://magicbooklet.com/showcase/post-7?src=creations';

  it('is the link alone on Android', () => {
    expect(shareLinkContent(creationShareLinkSheetInput(url), 'android')).toEqual({ message: url });
  });

  it('is the link alone on iOS', () => {
    expect(shareLinkContent(creationShareLinkSheetInput(url), 'ios')).toEqual({ url });
  });
});
