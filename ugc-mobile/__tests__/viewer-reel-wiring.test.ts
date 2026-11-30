import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Source pins for how the reel screen wires the libraries whose behaviour is
 * tested on its own (`use-showcase-lane-source`, `viewer-position`,
 * `viewer-session-items`, `reel-feed-events`). The screen is not rendered in
 * tests; these hold it to the calls those tests are about.
 */
const viewer = readFileSync('app/viewer.tsx', 'utf8');

/** The source from `from` through the first `to` after it. */
function slice(from: string, to: string) {
  const start = viewer.indexOf(from);
  if (start < 0) throw new Error(`app/viewer.tsx no longer contains: ${from}`);
  const end = viewer.indexOf(to, start);
  if (end < 0) throw new Error(`app/viewer.tsx has no "${to}" after: ${from}`);
  return viewer.slice(start, end + to.length);
}

describe('the reel reads the lane it was opened from', () => {
  it('reads a lane only when the route names one, and keeps the cold-link loader for the rest', () => {
    expect(viewer).toContain('const lane = useMemo(() => readViewerLane(source, laneParam), [laneParam, source]);');
    expect(viewer).toContain('const laneBacked = !libraryBacked && Boolean(lane);');
    expect(viewer).toContain('useShowcaseLaneSource({');
    expect(viewer).toContain('enabled: Boolean(source) && !gridBacked,');
    // The focus refresh that asked for a new session on every return.
    expect(viewer).toContain('if (!isFocused || gridBacked) return;');
  });

  it('pages on from its last post and closes the lane at its end', () => {
    expect(viewer).toContain('const pagedGrid = laneBacked ? laneSource : creatorBacked ? creatorReel : null;');
    expect(slice('onEndReached={grid?.hasNextPage ? () => {', '} : undefined}')).toContain('pagedGrid.fetchNextPage();');
    expect(viewer).toContain('ListFooterComponent={endSlide ? (');
    expect(viewer).toContain('onRetry={pagedGrid ? pagedGrid.retryNextPage : retryNeighbours}');
  });

  // A link, a push, a deep link or a recipe from search: the post alone until
  // the reader swipes on. Behaviour: `viewer-reel-actions.test.tsx`, "a reel a
  // link opened", and `immersive-preview-source-data.test.ts`.
  it('reads the For you page under a post a link opened only once the reader swipes on', () => {
    expect(viewer).toContain("const linkRoute = source === 'showcase-feed' && !gridBacked && !routeFeedSessionId;");
    // From what the reel holds, not the route alone (review of #919).
    expect(viewer).toContain("withNeighbours: !linkRoute || neighboursStatus === 'success' || !isLinkedPostAlone(queryClient.getQueryData(sourceQueryKey)),");
    expect(viewer).toContain("const linkedPost = linkRoute && (neighboursStatus !== 'idle' || isLinkedPostAlone(loaderQuery.data))");
    // The read belongs to the source key it was asked for.
    expect(viewer).toContain('neighbours.variables && hashKey(neighbours.variables.key) === sourceKeyHash');
    // At rest only: a request or its answer mid-swipe cost Android its snap (Pixel_9a, 2026-11-24).
    expect(slice('onMomentumScrollEnd={(event) => {', 'if (endSlide && nextIndex >= items.length) {')).toContain('askForNeighbours();');
    expect(viewer).not.toContain('askForNeighbours} ');
    // A drag's start and its let-go build slides at most (lib/reel-slide-build.ts): they read and write nothing.
    const dragStart = slice('onScrollBeginDrag={(event) => {\n          if (!slidesStaged) return;', 'onMomentumScrollBegin={() => {');
    for (const call of ['askForNeighbours', 'retryNeighbours', '.mutate(', 'refetch(', 'fetchNextPage(', 'invalidateQueries(']) {
      expect(dragStart).not.toContain(call);
    }
  });

  // A For you refetch is a new ranked page: the posts the reel holds stay
  // (`immersive-preview-source-data.test.ts`, "keeps a For you reel's posts").
  it("keeps a For you reel's posts through a refetch, in the reel's own cache", () => {
    expect(slice('const data = await loadImmersiveSourceData({', "        : data;")).toContain(
      "return source === 'showcase-feed'\n        ? keepReelPagePosts(queryClient.getQueryData<ImmersiveSourceData>(sourceQueryKey), data, initialId)"
    );
  });

  it("keeps a lane's posts when the lane's refresh leaves them out, and never refreshes it twice", () => {
    expect(viewer).toContain('reconcileViewerSessionItems(sessionItems.ordered, sourceItems, { keepMissing: laneBacked })');
    expect(slice('onSourceRefresh: () => {', '},')).toContain('if (!laneBacked) void sourceQuery.refetch();');
  });

  // Home and Explore key their lanes by the backend identity, a guest's
  // included (audit 04-3); the reel reads, edits and seeds from those same
  // lanes. Behaviour: `viewer-reel-actions.test.tsx`, "a guest's reel".
  it('keys the lanes it reads and edits by the identity, and keeps what is registered-only on the account', () => {
    expect(viewer).toContain('const { api, user, identityUserId } = useAuth();');
    expect(slice('const viewerFeedQueryKey = useMemo(', ');')).toContain('createShowcaseFeedViewerQueryKey(identityUserId)');
    expect(slice('const laneSource = useShowcaseLaneSource({', '});')).toContain('userId: identityUserId,');
    expect(viewer.match(
      /readCachedImmersiveSourceSnapshot\(queryClient, source, user\?\.id, initialId, routeFeedSessionId, identityUserId\)/g
    )).toHaveLength(2);
    expect(viewer).not.toContain('createShowcaseFeedViewerQueryKey(user?.id)');
    expect(viewer).toContain("queryKey: ['profile', user?.id],");
    expect(viewer).toContain("['profile-saved-media', user?.id]");
  });

  // Audit 02-6: the reel used to read a 48-post window of its own and stop
  // there. Behaviour: `use-creator-reel-source.test.tsx`, and
  // `viewer-reel-actions.test.tsx`, "a reel opened on a creator's page".
  it("reads and pages the creator page's own grid, and drops a post missing from it", () => {
    expect(viewer).toContain("const creatorBacked = source === 'creator-profile' && Boolean(creatorUsername);");
    expect(slice('const creatorReel = useCreatorReelSource({', '});')).toContain('enabled: creatorBacked,');
    expect(viewer).toContain('const grid = libraryBacked ? library : laneBacked ? laneSource : creatorBacked ? creatorReel : null;');
    // The grid is no ranked session: a post its pages no longer hold is gone.
    expect(viewer).toContain('{ keepMissing: laneBacked }');
    expect(slice('const data = await loadImmersiveSourceData({', '});')).toContain('initialId,');
  });

  it('comes back to the same lane after sign-in', () => {
    expect(slice('const returnPathFor = (item: ImmersivePreviewItem) => immersiveViewerReturnPath({', '});')).toContain('lane: laneParam,');
    // Every sign-in the reel starts goes through it.
    expect(viewer.match(/immersiveViewerReturnPath\(/g)).toHaveLength(1);
  });
});

describe('Not interested, Hide, Report and Block move the reader on', () => {
  it('chooses the next post from the list as it was, then removes', () => {
    const removal = slice('const removeFromReel = (target: ShowcaseFeedRemovalTarget) => {', '\n  };');
    const pick = removal.indexOf('pickViewerItemAfterRemoval(items, activeIndex,');
    const settle = removal.indexOf('if (next) setSavedPosition(initialViewerPosition(next));');
    const remove = removal.indexOf('removeViewerSessionItems(current.ordered, target)');
    expect(pick).toBeGreaterThan(-1);
    expect(settle).toBeGreaterThan(pick);
    expect(remove).toBeGreaterThan(settle);
    expect(removal).toContain('removeShowcaseFeedItemsFromInfiniteData(data, target)');
    // The old target, read against the list from before the removal.
    expect(viewer).not.toContain('Math.min(current, remainingItems.length - 1)');
  });

  // D1 (2026-10-14): an app guest's choice is kept under its own id, so nothing
  // the reel says may call it a visit's. The Undo notice announces the choice.
  // Behaviour: `viewer-reel-actions.test.tsx`, "Undo after Not interested or Hide".
  it('says nothing of a visit about a choice', () => {
    expect(viewer).not.toContain('for this visit');
  });

  it('uses it for a report as for a dismissal', () => {
    expect(slice('const dismissRecommendation = (', 'removal.restore();')).toContain('const removal = removeFromReel(target);');
    expect(slice('const takeOutReportedPost = (reported: ImmersivePreviewItem) => {', '};'))
      .toContain('removeFromReel({ postId: reported.showcasePostId })');
    expect(slice('const actionCallbacksFor = (item: ImmersivePreviewItem): ViewerActionCallbacks => ({', '\n  });'))
      .toContain('onReported: takeOutReportedPost,');
  });

  // A block used to close the reel (audit 02-4), and one made in a reel opened
  // on the creator's own page went back to it (audit 02-5). Behaviour:
  // `viewer-reel-actions.test.tsx`, "Block user from the reel" and "a reel
  // opened on a creator's page".
  it('uses it for a block, every post by the creator, and stays open on what is left', () => {
    const takeOut = slice('const takeOutBlockedCreator = (creatorId: string) => {', '\n  };');
    expect(takeOut).toContain('const removal = removeFromReel({ creatorId });');
    expect(takeOut).toContain('if (removal.remaining) return;');
    expect(takeOut).toContain('requestAnimationFrame(creatorBacked && creatorReel.creatorId === creatorId ? leaveToExplore : leaveViewer);');
    expect(slice('function leaveToExplore() {', '}')).toContain("router.replace('/(tabs)/showcase' as never);");
    expect(slice('const actionCallbacksFor = (item: ImmersivePreviewItem): ViewerActionCallbacks => ({', '\n  });'))
      .toContain('onBlocked: takeOutBlockedCreator,');
    expect(viewer).not.toContain('onBlocked: () => zoom.dismiss()');
  });
});

describe("the ••• menu's Save and sign-in", () => {
  it("saves through the rail's optimistic Save, and comes back to the post from sign-in", () => {
    const callbacks = slice('const actionCallbacksFor = (item: ImmersivePreviewItem): ViewerActionCallbacks => ({', '\n  });');
    expect(callbacks).toContain('authReturnTo: returnPathFor(item),');
    expect(callbacks).toContain('onSave: (saved) => saveItem(saved),');
  });

  it('brings a signed-out heart, double-tap or owner action back to the post', () => {
    // A guest's heart is the sign-up sheet (owner, 2026-11-08); an owner action still signs in.
    expect(slice('const saveItem: SaveItemHandler', 'return;\n    }'))
      .toContain('openSignUpSheet(router, returnPathFor(item));');
    expect(slice('const runOwnerAction = (action: string, item: ImmersivePreviewItem) => {', 'return;\n    }'))
      .toContain("router.push({ pathname: '/auth', params: { returnTo: returnPathFor(item) } } as never);");
    expect(viewer).not.toContain("router.push('/auth')");
    // A double-tap saves through the same handler, and Details signs in to this post too.
    expect(viewer).toContain("onSave(item, 'double-tap');");
    expect(slice('<PostDetailsPage', '/>')).toContain('authReturnTo={authReturnTo}');
  });
});

describe("the reel's feed events", () => {
  it('times the post on screen without restarting when a new session arrives', () => {
    const attention = slice("if (!initialPositionReady || !isFocused || onEndSlide || source !== 'showcase-feed'", ']);');
    const deps = attention.slice(attention.lastIndexOf('}, ['));
    expect(deps).toBe('}, [activeItem?.id, initialPositionReady, isFocused, onEndSlide, recordViewerFeedEvent, source]);');
    expect(attention).toContain('const leaveEvent = reelLeaveEventType(durationMs);');
    expect(attention).not.toContain("'quick_skip' : 'dwell'");
    // The submitter reads the session as it sends, so its identity holds: the
    // holder it reads from is one object for the life of the reel.
    expect(slice('const submitViewerFeedEvent = useCallback((', ']);')).toMatch(/\}, \[api, feedEventContext\]\);$/);
    expect(viewer).toContain('const [feedEventContext] = useState(() => createFeedEventContext({ feedSessionId, algorithmVersion }));');
    expect(viewer).toContain('feedEventContext.write({ feedSessionId, algorithmVersion });');
  });

  it("reports a post's resources opened from its Details card and its unlock sheet", () => {
    expect(viewer).toContain('const resourcesCardItem = detailsOpenForActive && activeItem?.details?.unlock ? activeItem : null;');
    expect(viewer).toContain('if (resourcesCardItem) recordResourceOpen(resourcesCardItem);');
    expect(viewer).toContain('if (unlockRemixSheetItem) recordResourceOpen(unlockRemixSheetItem);');
  });
});

describe('a reel with nothing to show', () => {
  it('says so in final words and offers a way on', () => {
    const empty = slice('if (!items.length) {\n    // Loaded, and nothing left to show', '</ViewerShell>');
    expect(empty).toContain('title="Nothing to show here"');
    expect(empty).toContain('<SecondaryButton label="Try again"');
    expect(viewer).not.toContain('or is still loading');
  });
});

describe("the reel's watch progress", () => {
  it('tells the visit whether the reader had moved the clip by hand, for a reel opened again from the tile it closed into', () => {
    const listener = slice("const subscription = player.addListener('timeUpdate', (event) => {", '});');
    expect(listener).toContain('movedByReader: wasVideoMovedByReader(player),');
  });
});

describe("the reel's vertical list", () => {
  it('ignores the iOS status-bar tap, which would throw the reader back to the first post', () => {
    // A tap on the band above Back (the status bar) scrolled the reel to
    // offset 0 on iOS (owner's recording, 2026-11-10).
    expect(slice('<FlatList\n        keyboardShouldPersistTaps="never"', 'renderItem={')).toContain('scrollsToTop={false}');
  });
});
