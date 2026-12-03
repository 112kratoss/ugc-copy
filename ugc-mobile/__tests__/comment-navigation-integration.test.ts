import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('comment authentication return integration', () => {
  it('attaches the shared thread to text posts and restores inline comment intent', () => {
    const source = readFileSync('app/post/[id].tsx', 'utf8');

    expect(source).toContain('requestedCommentsPostId');
    expect(source).toContain('requestedReplyToId');
    expect(source).toContain('restoredCommentContextRef');
    expect(source).toContain('<PostComments');
    expect(source).toContain('presentation="inline"');
    expect(source).toContain('contentHeader={(');
    expect(source).toContain('commentsRef.current?.scrollToComments()');
    expect(source).toContain('router.setParams({ comments: undefined, replyTo: undefined }');
    expect(source).toContain('Comments become available when this post is public.');
    expect(source).toContain('Comments are unavailable while this post is archived.');
    expect(source).not.toContain('<CommentsSheet');
    expect(source).not.toContain('<ScrollView');
  });

  it('routes text-card Comment actions to the attached thread and keeps media on the sheet', () => {
    const homeSource = readFileSync('components/home-dashboard.tsx', 'utf8');
    const profileFeedSource = readFileSync('components/profile-media-feed.tsx', 'utf8');

    expect(homeSource).toContain("if (getHomeFeedCardOpenTarget(card) === 'post')");
    expect(homeSource).toContain('openCard(card, { comments: true })');
    expect(profileFeedSource).toContain("item.previewKind === 'text' && item.sourceType !== 'generation'");
    expect(profileFeedSource).toContain('openItem(item, { comments: true })');
    // The sheet and each card's native menu take one set of callbacks, and its
    // Comments routes a text card to the thread too.
    expect(profileFeedSource).toMatch(
      /const actionCallbacksFor = \(item: ImmersivePreviewItem\)[\s\S]*?openItem\(item, \{ comments: true \}\)/
    );
    expect(profileFeedSource).toContain('{...actionCallbacksFor(activeItem)}');
    // Home's thread host draws the comments sheet in one pane and the same
    // thread as a panel beside the feed in two (W4); Profile keeps the sheet.
    const paneSource = readFileSync('components/home-comments-pane.tsx', 'utf8');
    expect(homeSource).toContain('<HomeCommentsPane');
    expect(paneSource).toContain("presentation={panel ? 'panel' : 'sheet'}");
    expect(profileFeedSource).toContain('<CommentsSheet');
    // In one pane a written post still opens its attached thread and media the
    // sheet; only beside the feed does the panel take both, before either.
    expect(homeSource).toMatch(
      /onComments=\{\(\) => \{[\s\S]*?if \(commentsPanel\) \{[\s\S]*?return;\s*\}\s*if \(getHomeFeedCardOpenTarget\(card\) === 'post'\) \{\s*openCard\(card, \{ comments: true \}\);\s*return;\s*\}\s*setCommentsReplyToId\(null\);\s*setCommentsItem\(card\.item\);/
    );
  });

  it('consumes comment and reply return params in the immersive viewer', () => {
    const source = readFileSync('app/viewer.tsx', 'utf8');

    expect(source).toContain('requestedCommentsPostId = normalizeParam(params.comments)');
    expect(source).toContain('requestedReplyToId = normalizeParam(params.replyTo)');
    expect(source).toContain('setCommentsReplyToId(requestedReplyToId)');
    expect(source).toContain('setCommentsOpenItemId(target.id)');
    expect(source).toContain('router.setParams({ comments: undefined, replyTo: undefined }');
  });

  it('restores the originating home-feed discussion after sign-in', () => {
    const source = readFileSync('components/home-dashboard.tsx', 'utf8');

    expect(source).toContain('useLocalSearchParams');
    expect(source).toContain('setCommentsReplyToId(requestedReplyToId)');
    expect(source).toContain('setCommentsItem(target)');
    // The thread host Home draws, sheet or panel, returns a sign-in to Home.
    const paneSource = readFileSync('components/home-comments-pane.tsx', 'utf8');
    expect(source).toContain('<HomeCommentsPane');
    expect(paneSource).toContain('authReturnTo="/(tabs)/index"');
  });

  it('updates viewer comment counts locally instead of reranking the source feed', () => {
    const source = readFileSync('app/viewer.tsx', 'utf8');
    const commentsStart = source.indexOf('<CommentsSheet');
    const commentsEnd = source.indexOf('<UnlockRemixPrompt', commentsStart);
    const commentsSource = source.slice(commentsStart, commentsEnd);
    // The sheet and the thread in the details panel share one writer of the count.
    const writerStart = source.indexOf('const applyCommentCount = ');
    const writer = source.slice(writerStart, source.indexOf('\n  };\n', writerStart));

    expect(commentsSource).toContain('applyCommentCount(activeItem, commentCount)');
    expect(writer).toContain('applyCommentCountToSourceData');
    expect(writer).not.toContain('sourceQuery.refetch');
    expect(source.match(/onCommentCountChange=\{\(commentCount\) => applyCommentCount\(activeItem, commentCount\)\}/g)).toHaveLength(2);
  });
});
