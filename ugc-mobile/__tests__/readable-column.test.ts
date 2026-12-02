import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  capMediaFrame,
  feedMediaMaxHeight,
  HOME_FEED_COLUMN_MAX_WIDTH,
  homeFeedColumn,
  readableColumnInset,
  readableColumnWidth,
  WIDE_WINDOW_MEDIA_HEIGHT_SHARE,
} from '../lib/readable-column';
import { MEDIUM_WINDOW_MIN_WIDTH, READABLE_COLUMN_MAX_WIDTH, readableColumnMaxWidth } from '../lib/window-class';

const mobileRoot = path.resolve(__dirname, '..');
const source = (file: string) => fs.readFileSync(path.join(mobileRoot, file), 'utf8');

/** Every compact width a phone or a split-screen half can have, to the dp. */
const COMPACT_WIDTHS = Array.from({ length: MEDIUM_WINDOW_MIN_WIDTH - 280 }, (_, index) => 280 + index);

describe('the readable column', () => {
  it('is the whole window on every compact window, so a phone pads its pages as it always has', () => {
    for (const width of COMPACT_WIDTHS) {
      expect(readableColumnMaxWidth(width)).toBeNull();
      expect(readableColumnWidth(width)).toBe(width);
      expect(readableColumnInset(width)).toBe(0);
    }
  });

  it('is at most 640 on a wider window, centred by an equal margin each side', () => {
    expect(READABLE_COLUMN_MAX_WIDTH).toBe(640);
    // The first medium width is narrower than the column: no margin yet.
    expect(readableColumnWidth(600)).toBe(600);
    expect(readableColumnInset(600)).toBe(0);
    // Phase 0's sizes: an unfolded foldable, a tablet upright, sideways, and a phone sideways.
    expect(readableColumnWidth(701)).toBe(640);
    expect(readableColumnInset(701)).toBe(30.5);
    expect(readableColumnInset(800)).toBe(80);
    expect(readableColumnInset(1280)).toBe(320);
    expect(readableColumnInset(923)).toBe(141.5);
  });

  it('only ever moves the column further in as the window widens', () => {
    let last = 0;
    for (let width = 280; width <= 2400; width += 1) {
      const inset = readableColumnInset(width);
      expect(inset).toBeGreaterThanOrEqual(last);
      expect(readableColumnWidth(width) + inset * 2).toBe(width);
      last = inset;
    }
  });
});

describe("Home's column", () => {
  it('gives every compact window the page Home has always drawn: min(width, 430) against the left edge', () => {
    expect(HOME_FEED_COLUMN_MAX_WIDTH).toBe(430);
    for (const width of COMPACT_WIDTHS) {
      expect(homeFeedColumn(width)).toEqual({ width: Math.min(width, 430), inset: 0 });
    }
  });

  it('centres the same 430 page on a foldable or a tablet, in any orientation', () => {
    expect(homeFeedColumn(600)).toEqual({ width: 430, inset: 85 });
    expect(homeFeedColumn(701)).toEqual({ width: 430, inset: 135.5 });
    expect(homeFeedColumn(800)).toEqual({ width: 430, inset: 185 });
    expect(homeFeedColumn(1280)).toEqual({ width: 430, inset: 425 });
  });

  it('keeps one width across every wide window, so a turn between two of them changes no card', () => {
    for (let width = MEDIUM_WINDOW_MIN_WIDTH; width <= 2400; width += 7) {
      expect(homeFeedColumn(width).width).toBe(430);
    }
  });
});

describe('the feed picture cap', () => {
  it('puts no cap on a compact window, whatever its height', () => {
    for (const width of COMPACT_WIDTHS) {
      expect(feedMediaMaxHeight(width, 300)).toBeNull();
      expect(feedMediaMaxHeight(width, 923)).toBeNull();
    }
  });

  it("caps a wide window's pictures at 80% of its height", () => {
    expect(WIDE_WINDOW_MEDIA_HEIGHT_SHARE).toBe(0.8);
    // A phone held sideways: Home drew a 4:5 picture 490 tall in a 411 window.
    expect(feedMediaMaxHeight(923, 411)).toBe(329);
    expect(feedMediaMaxHeight(1280, 800)).toBe(640);
    expect(feedMediaMaxHeight(701, 841)).toBe(673);
  });

  it('caps and centres: a frame past the cap keeps its shape, narrower, and nothing within it changes', () => {
    const frame = { width: 392, height: 490 };
    expect(capMediaFrame(frame, null)).toBe(frame);
    expect(capMediaFrame(frame, 490)).toBe(frame);
    expect(capMediaFrame(frame, 640)).toBe(frame);
    const capped = capMediaFrame(frame, 329);
    expect(capped).toEqual({ width: 263, height: 329 });
    // The shape the phone gives the frame, within a rounding.
    expect(Math.abs(capped.width / capped.height - frame.width / frame.height)).toBeLessThan(0.005);
  });

  it("leaves a phone's feed card as it was: the cap is read only past compact, and a capped frame alone is centred", () => {
    const dashboard = source('components/home-dashboard.tsx');
    expect(dashboard).toContain('const column = homeFeedColumn(width, windowClass);');
    expect(dashboard).toContain('const mediaMaxHeight = feedMediaMaxHeight(width, frameHeight, windowClass);');
    // The old cap, inline, is gone: the rule lives in one place.
    expect(dashboard).not.toContain('Math.min(width, 430)');
    const card = source('components/home-feed-card.tsx');
    expect(card).toContain('mediaMaxHeight = null,');
    expect(card).toContain('const mediaCapped = mediaFrame.width < mediaWidth;');
    expect(card).toContain('style={mediaCapped ? CAPPED_MEDIA_PLACE : undefined}');
  });
});

describe('screens in the readable column', () => {
  // The stack screens that stretched edge to edge on a tablet (Phase 0, `android-21`
  // and the plan's list), each through the one hook. `Screen` carries every page built on it.
  const SCREENS = [
    'components/ui.tsx',
    'app/(tabs)/pricing.tsx',
    'app/(tabs)/studio.tsx',
    'app/support.tsx',
    'components/support-hub-updates.tsx',
    'components/support-hub-roadmap.tsx',
    'components/edit-profile-screen.tsx',
    'app/post/new.tsx',
    'components/media-creation-screen.tsx',
    'app/credit-history.tsx',
  ];

  it('reads the column from the hook, never from a width compared by hand', () => {
    for (const file of SCREENS) {
      expect(source(file), file).toContain('useReadableColumn()');
    }
  });

  // Reading the hook is not enough: each padding that holds a screen's content
  // must add the inset, or the screen still stretches on a tablet.
  it.each([
    ['app/(tabs)/studio.tsx', ['paddingHorizontal: horizontalPadding + column.inset,']],
    ['components/support-hub-updates.tsx', ['paddingHorizontal: appTheme.spacing.screen + column.inset,']],
    ['components/support-hub-roadmap.tsx', ['paddingHorizontal: appTheme.spacing.screen + column.inset,']],
    ['components/edit-profile-screen.tsx', ['paddingHorizontal: horizontalPadding + column.inset,']],
    ['app/credit-history.tsx', ['paddingHorizontal: appTheme.spacing.screen + column.inset,']],
    ['app/support.tsx', [
      // The tabs, the empty thread, the thread and its composer, the jump button.
      'paddingHorizontal: appTheme.spacing.screen + column.inset,',
      "padding: appTheme.spacing.screen, paddingHorizontal: appTheme.spacing.screen + column.inset,",
      'const threadPadding = appTheme.spacing.compact + 4 + column.inset;',
      'contentContainerStyle={{ paddingHorizontal: threadPadding,',
      'right: appTheme.spacing.screen + column.inset,',
    ]],
    ['app/post/new.tsx', [
      // The form, the Undo offer, the footer's buttons, and both load failures.
      'paddingHorizontal: horizontalPadding + column.inset,',
      '<ComposerUndoBar entry={shownUndoEntry} columnInset={column.inset}',
      'marginHorizontal: appTheme.spacing.screen + columnInset,',
      'columnInset={column.inset}',
      'paddingHorizontal: 16 + columnInset,',
    ]],
  ])('pads %s by the column', (file, lines) => {
    const text = source(file);
    for (const line of lines) expect(text, `${file}: ${line}`).toContain(line);
  });

  it("keeps both of the composer's load failures in the column", () => {
    const composer = source('app/post/new.tsx');
    expect(composer.match(/gap: 12, padding: 24, paddingHorizontal: 24 \+ column\.inset \}\}>/g)).toHaveLength(2);
    // The two load failures, which draw a card and buttons; the spinners centre themselves.
    expect(composer).not.toMatch(/colors\.background, justifyContent: 'center', gap: 12, padding: 24 \}\}>/);
  });

  it('pads the thread and its composer alike', () => {
    expect(source('app/support.tsx').match(/paddingHorizontal: threadPadding,/g)).toHaveLength(2);
  });

  it('pads Screen by the column, so Settings, Invite and every page on it follow', () => {
    const ui = source('components/ui.tsx');
    const screen = ui.slice(ui.indexOf('export function Screen('), ui.indexOf('/** A display role'));
    expect(screen).toContain('const sidePadding = appTheme.spacing.screen + column.inset;');
    expect(screen.match(/paddingHorizontal: sidePadding,/g)).toHaveLength(2);
    expect(screen).not.toContain('paddingHorizontal: appTheme.spacing.screen,');
    for (const page of ['app/settings.tsx', 'app/invite.tsx']) expect(source(page), page).toContain('<Screen');
  });

  it('sizes what a screen measures from the column, not the window', () => {
    expect(source('app/(tabs)/pricing.tsx')).toContain('Math.max(280, columnWidth - appTheme.spacing.screen * 2)');
    expect(source('app/support.tsx')).toContain('Math.round((column.width - 2 * (appTheme.spacing.compact + 4)) * 0.84) - 8');
  });

  it("keeps Create's page, its Generate bar and the run's result in the column", () => {
    const create = source('components/media-creation-screen.tsx');
    // The page's layout comes from Create's own rule, which on one pane is the readable column
    // (`createLayout`, held to it for every compact and medium window in create-pane-layout.test).
    expect(create).toContain('const layout = createLayout({ width, height });');
    // Both creators' pages (video and motion, and image).
    expect(create.match(/paddingHorizontal: \(isCompact \? 16 : 20\) \+ layout\.inputsInset,/g)).toHaveLength(2);
    expect(create.match(/sides=\{inputsSides\}/g)).toHaveLength(2);
    expect(create).toContain('const inputsSides = { left: layout.inputsInset, right: layout.inputsInset + (layout.panes?.resultWidth ?? 0) };');
    expect(create).toContain('left: 14 + sides.left, right: 14 + sides.right');
    // The run over the page (one pane) keeps to the column too.
    expect(create).toContain('paddingHorizontal: 18 + column.inset, paddingBottom: safeAreaInsets.bottom + 18');
  });
});
