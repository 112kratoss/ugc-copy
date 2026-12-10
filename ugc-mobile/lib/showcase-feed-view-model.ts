import { RAIL_WIDTH, SIDEBAR_WIDTH, type AppShellLayout } from './app-shell-layout';
import type { ToolAccent } from '@/lib/theme';
import type { ShowcaseFeedItem } from '@/lib/types';
import { postName } from './placeholder-title';
import { resourceKindLabel } from './post-resource-bundle-view-model';
import { FREE_RECIPE_LABEL, formatUnlockCreditPrice } from './pricing';
import { isTextOnlyShowcasePost } from './showcase-display';
import { getShowcaseRemixAccess } from './showcase-remix-access';
import { appTheme } from './theme';
import { adaptiveGridColumns, windowClassFor, type AdaptiveGrid, type WindowClass } from './window-class';

export interface ShowcaseMasonryCard {
  id: string;
  item: ShowcaseFeedItem;
  title: string;
  creatorLabel: string;
  creatorAvatar: string | null;
  mediaUrl: string | null;
  previewUrl: string | null;
  /**
   * Not drawn by the pin but read off the list's viewability tokens: on iOS
   * the tab bar takes its tint from the card nearest it
   * (`selectBottomVisibleAmbientSource`, lib/tab-bar-ambient.ts).
   */
  previewThumbhash: string | null;
  mediaKind: 'image' | 'video' | null;
  badge: string;
  accent: ToolAccent;
  unlock: ShowcaseMasonryUnlock | null;
  aspectRatio: number | null;
  height: number;
}

export interface ShowcaseMasonryUnlock {
  label: string;
  summary: string;
  ctaLabel: string;
  accent: ToolAccent;
}

export interface ShowcaseGridLayout {
  /** How many columns the grid has at this window width (`SHOWCASE_GRID`). */
  columns: number;
  columnGap: number;
  pinGap: number;
  mediaRadius: number;
}

/** What Explore's list pads its grid by on each side. */
export const SHOWCASE_GRID_PADDING = 8;

/**
 * Explore's columns: two on a phone, as always; in a wider window as many as
 * keep a pin about the size a phone shows it (189.7 wide on the Pixel 9a and
 * S24). Beside the navigation that is three unfolded (a frame of 621), and on
 * a tablet three upright and five sideways, the sidebar open or folded (frames
 * of 584 and 720, 1064 and 1200): a fold widens the pins and never deals the
 * masonry's posts into other columns, in any window that holds the sidebar
 * (`showcaseColumnCountWidth`). Upright, a fourth column at 720 would
 * draw pins of 168, under the 180 floor; sideways, a cell of 215 (the lowest
 * that keeps that floor) would give 1200 six pins of 189, but the count would
 * then change as the sidebar folds. 216 rather than 220 gives the frames a
 * camera cutout narrows a column more: four of 182 on a phone held sideways
 * (777) where 220 drew three of 246 (W3).
 */
export const SHOWCASE_GRID: AdaptiveGrid = {
  compact: 2,
  cellWidth: 216,
  insetWidth: SHOWCASE_GRID_PADDING * 2,
  max: 6,
};

const MIN_SHOWCASE_MEDIA_HEIGHT = 104;
const MAX_SHOWCASE_MEDIA_HEIGHT = 320;
/** 320 over the phone's 189.7-wide pin: the tallest shape a pin's picture takes. */
const MAX_SHOWCASE_MEDIA_RATIO = MAX_SHOWCASE_MEDIA_HEIGHT / 189.7;
const FALLBACK_VIDEO_ASPECT_RATIO = 16 / 9;

/**
 * Each item's card, for as long as the item object lives. FlashList re-renders
 * a pin whose item is a new object, and every page, save and refetch rebuilds
 * the lane's cards; a save writes a new object for the saved post alone
 * (`applyShowcaseSaveStateToFeedResponse`), and a refetch keeps the objects of
 * the posts it did not change. A card is built from its item and nothing else,
 * and items are never edited in place, so the same item object always has the
 * same card.
 */
const masonryCardCache = new WeakMap<ShowcaseFeedItem, ShowcaseMasonryCard>();

/**
 * Showcase is the media grid. Text-only posts belong to the home feed, which
 * can render a written post at full width — the grid can only offer them a
 * media-shaped tile. The filter lives here rather than in the screen so the
 * "every masonry card has media" invariant holds for anything that builds one.
 */
export function buildShowcaseMasonry(items: ShowcaseFeedItem[]) {
  return items
    .filter((item) => !isTextOnlyShowcasePost(item))
    .map((item) => {
      let card = masonryCardCache.get(item);
      if (!card) {
        card = showcaseToMasonryCard(item);
        masonryCardCache.set(item, card);
      }
      return card;
    });
}

/**
 * The width Explore counts its columns from: its frame, or in a window that
 * holds the sidebar, the frame the open sidebar leaves, whether it is open or
 * folded to the rail. The count then holds as the sidebar folds in every such
 * window and the fold only widens the pins, which counting from each frame did
 * only at the two tablets measured: windows 852 to 987, 1068 to 1203 and 1284
 * to 1419 wide dealt the posts into a column more as it folded (#1022's review,
 * note 1; the emulator at 1180×800 drew four open and five folded, W6).
 */
export function showcaseColumnCountWidth(shell: Pick<AppShellLayout, 'frame' | 'holdsSidebar' | 'navigation'>): number {
  if (!shell.holdsSidebar || shell.navigation !== 'rail') return shell.frame.width;
  return shell.frame.width - (SIDEBAR_WIDTH - RAIL_WIDTH);
}

/**
 * Explore's grid at this width: the width it is laid out in, Explore's content
 * frame (`lib/use-content-frame.tsx`), the room the navigation leaves it.
 * `windowClass` is the window's class, which a width given alone is read as:
 * beside the rail a frame under 600 is a medium window's, and gets the wider
 * grid fitted to it (#1018's review, finding 4).
 */
export function getShowcaseGridLayout(
  width: number,
  windowClass: WindowClass = windowClassFor(width),
  countWidth = width,
): ShowcaseGridLayout {
  const compactPhone = width < 380;

  return {
    columns: adaptiveGridColumns(countWidth, SHOWCASE_GRID, windowClass),
    columnGap: compactPhone ? 7 : 8,
    pinGap: compactPhone ? 14 : 16,
    mediaRadius: appTheme.radii.md,
  };
}

/**
 * The width of a pin: the list's width inside its padding shared between the
 * columns, less the gap, which every cell pads by half on each side
 * (`MasonryCardCell`). Half the gap too little, the pin's picture and the
 * rectangle a reel shrinks back into stood 4 dp past the card's right edge,
 * clipped there at rest; a closing reel landed that much wide and then snapped
 * in (owner, S24, 2026-11-07).
 */
export function showcaseCardWidth(
  width: number,
  horizontalPadding: number,
  columnGap: number,
  columns = SHOWCASE_GRID.compact,
) {
  return (width - horizontalPadding * 2) / columns - columnGap;
}

/**
 * The tallest a pin's picture is drawn. In the phone's two columns it is 320,
 * which a 9:16 clip on the 189.7-wide pin just about fills. With more columns
 * it keeps that shape rather than that height: a pin wider than a phone's under
 * the same 320 would cut a tall picture to a wide strip. And with more columns
 * it is never taller than half the frame (`showcaseWideMediaCap`), given the
 * frame's height.
 */
export function showcaseMaxMediaHeight(columnWidth: number, columns: number, frameHeight?: number) {
  if (columns <= SHOWCASE_GRID.compact) return MAX_SHOWCASE_MEDIA_HEIGHT;
  return showcaseWideMediaCap(columnWidth, frameHeight);
}

/**
 * How much of the frame's height a picture may take in a grid wider than a
 * phone's: half. A short wide window (a tablet held sideways with its sidebar
 * folded, the Duo's open screen, a window in Stage Manager) widens the pins
 * without making the window any taller, and by shape alone a 9:16 clip was
 * drawn 470pt tall in a 600pt window, so no pin was ever seen whole (#1037's
 * review, note 3: windows 852 to 987 with the sidebar folded). On a phone a
 * pin's picture takes about two fifths of the screen.
 */
export const SHOWCASE_MEDIA_FRAME_HEIGHT_SHARE = 0.5;

/**
 * The tallest a picture is drawn in a grid wider than a phone's: the phone's
 * tallest shape at this pin's width (`showcaseMediaShapeCap`), and never taller
 * than half the frame, though never under the phone's own 320. Without the
 * frame's height, the shape alone. Explore's grid and search's both take it.
 */
export function showcaseWideMediaCap(columnWidth: number, frameHeight?: number) {
  const byShape = showcaseMediaShapeCap(columnWidth);
  if (frameHeight === undefined || !(frameHeight > 0)) return byShape;
  const byFrame = Math.max(MAX_SHOWCASE_MEDIA_HEIGHT, Math.round(frameHeight * SHOWCASE_MEDIA_FRAME_HEIGHT_SHARE));
  return Math.min(byShape, byFrame);
}

/**
 * The tallest a picture is drawn in a pin this wide, by shape: the phone's
 * tallest (320 over the 189.7-wide pin), and never less than the phone's 320.
 * For a grid in a window wider than a phone, whatever its column count.
 */
export function showcaseMediaShapeCap(columnWidth: number) {
  return Math.max(MAX_SHOWCASE_MEDIA_HEIGHT, Math.round(columnWidth * MAX_SHOWCASE_MEDIA_RATIO));
}

export function showcaseToMasonryCard(item: ShowcaseFeedItem): ShowcaseMasonryCard {
  const accent = item.creationMode === 'motion' ? 'motion' : categoryAccent(item.category);
  const unlock = cardUnlock(item);
  const cover = item.mediaItems?.[0];
  const preview = cover?.preview;

  return {
    id: item.id,
    item,
    title: cardTitle(item),
    creatorLabel: item.creator.username || item.creator.name,
    creatorAvatar: item.creator.avatar,
    mediaUrl: item.mediaUrl,
    previewUrl: preview?.previewUrl ?? cover?.previewUrl ?? null,
    previewThumbhash: preview?.thumbhash ?? cover?.previewThumbhash ?? null,
    mediaKind: item.mediaKind,
    badge: unlock?.label ?? cardBadge(item),
    accent,
    unlock,
    aspectRatio: getCardAspectRatio(item),
    height: cardHeight(item),
  };
}

function cardTitle(item: ShowcaseFeedItem) {
  const textPost = item.category === 'text' || item.postFormat === 'text';
  return postName(
    [item.title, ...(textPost ? [item.body, item.prompt] : [item.prompt, item.body])],
    item.creationMode === 'motion' ? 'motion'
      : item.mediaKind === 'video' || item.category === 'video' ? 'video'
      : textPost ? 'text'
      : 'image',
  );
}

export function getShowcaseMediaHeight(
  card: ShowcaseMasonryCard,
  columnWidth: number,
  resolvedAspectRatio?: number | null,
  maxHeight = MAX_SHOWCASE_MEDIA_HEIGHT,
) {
  const aspectRatio = normalizeAspectRatio(resolvedAspectRatio)
    ?? card.aspectRatio
    ?? (card.mediaKind === 'video' && card.previewUrl ? FALLBACK_VIDEO_ASPECT_RATIO : null);
  if (!aspectRatio) return card.height;

  return Math.round(Math.max(
    MIN_SHOWCASE_MEDIA_HEIGHT,
    Math.min(maxHeight, columnWidth / aspectRatio)
  ));
}

/**
 * Splits freshly measured aspect ratios into the ones that may be applied now
 * and the ones that have to wait.
 *
 * A resolved ratio changes a card's height, and Collections is explicit about
 * what that costs: "If possible, try to avoid changing the layout while people
 * are viewing and interacting with it, unless it's in response to an explicit
 * action." Roughly a third of the live feed reaches the grid without media
 * dimensions — every legacy generation cover carries `width: null` — so those
 * cards are laid out at a placeholder height and measured afterwards. Applying
 * the measurement the moment it lands is what makes a resting feed resize
 * itself under the reader.
 *
 * So a ratio for a card that is currently on screen is held. When it may land
 * is the screen's call: Explore releases it only once the card is below the
 * last card on screen, or at a refresh, since a card above the screen moves the
 * ones being read too (`partitionAspectRatiosByViewport`, app/(tabs)/showcase.tsx).
 * The cost of the rule is that such a card keeps its placeholder height, and
 * therefore a cover crop, until then — a wrong crop is a smaller harm than a
 * moving page.
 */
export function partitionAspectRatioUpdates(
  updates: Record<string, number>,
  onScreenCardIds: ReadonlySet<string>,
): { apply: Record<string, number>; hold: Record<string, number> } {
  const apply: Record<string, number> = {};
  const hold: Record<string, number> = {};

  for (const [cardId, aspectRatio] of Object.entries(updates)) {
    if (onScreenCardIds.has(cardId)) {
      hold[cardId] = aspectRatio;
    } else {
      apply[cardId] = aspectRatio;
    }
  }

  return { apply, hold };
}

/**
 * Folds resolved ratios into the committed map, returning the *same* object
 * when nothing actually changed so the screen can skip a re-render of every
 * mounted cell on a pointer comparison.
 */
export function mergeAspectRatios(
  current: Record<string, number>,
  updates: Record<string, number>,
): Record<string, number> {
  let next: Record<string, number> | null = null;

  for (const [cardId, aspectRatio] of Object.entries(updates)) {
    if (current[cardId] === aspectRatio) continue;
    next = next ?? { ...current };
    next[cardId] = aspectRatio;
  }

  return next ?? current;
}

function cardBadge(item: ShowcaseFeedItem) {
  if (item.asset?.accessMode === 'free') return FREE_RECIPE_LABEL;
  if (item.asset) return formatUnlockCreditPrice(item.asset.priceUsdCents);
  if (canRecreateShowcaseItem(item)) return 'Remix';
  // A text post is "Text", beside Image, Video and Motion (decision 10,
  // 2026-10-17); "Prompt" names a real prompt only.
  if (item.category === 'text' || item.postFormat === 'text') return 'Text';
  if (item.creationMode === 'motion') return 'Motion';
  if (item.mediaKind === 'video' || item.category === 'video') return 'Video';
  return 'Image';
}

export function cardUnlock(item: ShowcaseFeedItem): ShowcaseMasonryUnlock | null {
  if (item.asset) {
    const free = item.asset.accessMode === 'free';
    return {
      // In credits, as the unlock is paid in the app: never a cash price.
      label: free ? FREE_RECIPE_LABEL : formatUnlockCreditPrice(item.asset.priceUsdCents),
      summary: resourceSummary(item.asset.resourceKinds, item.asset.allowRemix),
      ctaLabel: free ? 'Get resources — Free' : 'View recipe',
      accent: free ? 'workflow' : 'commerce',
    };
  }

  if (canRecreateShowcaseItem(item)) {
    return {
      label: 'Remixable',
      summary: 'Use this post as a starting point',
      ctaLabel: 'Remix',
      accent: 'motion',
    };
  }

  return null;
}

/** Remixable with nothing in the way; a post behind an unlock wears the unlock's badge instead. */
function canRecreateShowcaseItem(item: ShowcaseFeedItem) {
  return getShowcaseRemixAccess(item) === 'open';
}

function resourceSummary(kinds: string[] | undefined, allowRemix: boolean) {
  const labels = (kinds ?? []).map(resourceKindLabel).filter(Boolean);
  const unique = Array.from(new Set(labels));
  if (allowRemix && !unique.includes('Remix')) unique.push('Remix');
  return unique.length ? unique.join(' + ') : 'Creator resources';
}

function cardHeight(item: ShowcaseFeedItem) {
  const variant = stableHeightVariant(item);
  if (item.category === 'text' || item.postFormat === 'text') return [188, 214, 240][variant];
  if (item.creationMode === 'motion') return [236, 268, 304][variant];
  if (item.mediaKind === 'video' || item.category === 'video') return [226, 260, 292][variant];
  return [218, 248, 284][variant];
}

function getCardAspectRatio(item: ShowcaseFeedItem) {
  const cover = item.mediaItems?.[0];
  return ratioFromDimensions(cover?.width, cover?.height)
    ?? ratioFromDimensions(cover?.preview?.width, cover?.preview?.height);
}

function ratioFromDimensions(width: number | null | undefined, height: number | null | undefined) {
  if (!width || !height) return null;
  return normalizeAspectRatio(width / height);
}

function normalizeAspectRatio(value: number | null | undefined) {
  if (!value || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function categoryAccent(category: ShowcaseFeedItem['category']): ToolAccent {
  if (category === 'video') return 'video';
  if (category === 'text') return 'amber';
  return 'image';
}

function stableHeightVariant(item: ShowcaseFeedItem) {
  const key = `${item.category}:${item.id}:${item.title || item.prompt}`;
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return hash % 3;
}
