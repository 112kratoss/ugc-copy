import { describe, expect, it } from 'vitest';

import {
  CREATE_INPUTS_MAX_WIDTH,
  CREATE_INPUTS_MIN_WIDTH,
  CREATE_PUBLISH_BESIDE_MIN_PANE,
  CREATE_PUBLISH_CARD_MAX_WIDTH,
  CREATE_PUBLISH_CARD_MIN_WIDTH,
  CREATE_RESULT_BESIDE_CARD_CHROME,
  CREATE_RESULT_MIN_MEDIA_HEIGHT,
  CREATE_RESULT_OVER_CARD_CHROME,
  CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT,
  CREATE_RESULT_PAGER_ROOM,
  CREATE_RESULT_PANE_CHROME,
  createLayout,
  createPanes,
  createPublishColumns,
  createPublishPlacement,
  createResultAspect,
  createResultMediaHeight,
  createResultMediaHeightBesideCard,
  createResultMediaHeightOverCard,
  resultAspectFromSettingsLine,
} from '../lib/create-pane-layout';
import { readableColumnInset } from '../lib/readable-column';
import { EXPANDED_WINDOW_MIN_WIDTH, TWO_PANE_MIN_HEIGHT } from '../lib/window-class';

// Create beside its result on an expanded window (foldables and tablets plan, Phase 3).

describe("Create's layout on one pane: phones and medium windows exactly as before", () => {
  it('answers every compact and medium window with the window and the readable column, as the page was laid out', () => {
    for (let width = 1; width < EXPANDED_WINDOW_MIN_WIDTH; width += 1) {
      for (const height of [411, 640, 844, 932, 1280, 2560]) {
        expect(createLayout({ width, height })).toEqual({
          panes: null,
          inputsWidth: width,
          inputsInset: readableColumnInset(width),
        });
      }
    }
  });

  it('leaves a phone at the window edge, and centres an unfolded foldable or a tablet held upright in the column', () => {
    // A phone: no margin, as ever.
    for (const width of [360, 390, 411, 440]) expect(createLayout({ width, height: 844 }).inputsInset).toBe(0);
    // 701 (an unfolded foldable) and 800 (a tablet upright) hold a 640 column, centred.
    expect(createLayout({ width: 701, height: 841 })).toEqual({ panes: null, inputsWidth: 701, inputsInset: 30.5 });
    expect(createLayout({ width: 800, height: 1280 })).toEqual({ panes: null, inputsWidth: 800, inputsInset: 80 });
  });

  it('keeps one pane on a phone turned sideways: expanded by its width, too short for two', () => {
    expect(createLayout({ width: 923, height: 411 })).toEqual({ panes: null, inputsWidth: 923, inputsInset: readableColumnInset(923) });
    expect(createLayout({ width: 1280, height: TWO_PANE_MIN_HEIGHT - 1 }).panes).toBeNull();
  });

  it('answers a window not yet measured with one pane', () => {
    expect(createPanes({ width: 0, height: 0 })).toBeNull();
    expect(createPanes({ width: Number.NaN, height: 800 })).toBeNull();
  });
});

describe('Create beside its result on an expanded window', () => {
  it('splits a tablet held sideways and an unfolded foldable turned sideways', () => {
    expect(createLayout({ width: 1280, height: 800 })).toEqual({
      panes: { inputsWidth: 520, resultWidth: 760 },
      inputsWidth: 520,
      inputsInset: 0,
    });
    expect(createPanes({ width: 841, height: 701 })).toEqual({ inputsWidth: 400, resultWidth: 441 });
  });

  it("gives the inputs a large phone's width at least, no more than reads well, and the result the rest", () => {
    expect(createPanes({ width: EXPANDED_WINDOW_MIN_WIDTH, height: 600 })?.inputsWidth).toBe(CREATE_INPUTS_MIN_WIDTH);
    expect(createPanes({ width: 2000, height: 1200 })?.inputsWidth).toBe(CREATE_INPUTS_MAX_WIDTH);
    for (let width = EXPANDED_WINDOW_MIN_WIDTH; width <= 2400; width += 11) {
      const panes = createPanes({ width, height: 800 });
      expect(panes).not.toBeNull();
      expect(panes!.inputsWidth).toBeGreaterThanOrEqual(CREATE_INPUTS_MIN_WIDTH);
      expect(panes!.inputsWidth).toBeLessThanOrEqual(CREATE_INPUTS_MAX_WIDTH);
      expect(panes!.inputsWidth + panes!.resultWidth).toBe(width);
      // The result always has at least as much room as the inputs.
      expect(panes!.resultWidth).toBeGreaterThanOrEqual(panes!.inputsWidth);
      // The inputs' pane is narrower than the readable column, so nothing insets them further.
      expect(createLayout({ width, height: 800 }).inputsInset).toBe(0);
    }
  });

  it("never lays the inputs out narrower than the creator's own compact width (380)", () => {
    for (let width = EXPANDED_WINDOW_MIN_WIDTH; width <= 2400; width += 1) {
      expect(createLayout({ width, height: 800 }).inputsWidth).toBeGreaterThanOrEqual(380);
    }
  });
});

describe("the result's height in its pane", () => {
  it('shows the result and its first action together: the pane less its heading and Post to feed', () => {
    expect(CREATE_RESULT_PANE_CHROME).toBe(150);
    // A tablet held sideways: 800 tall, the page starting 34 down, 24 kept at the foot.
    expect(createResultMediaHeight(800 - 34 - 24)).toBe(592);
    // An unfolded foldable turned sideways: 701 tall.
    expect(createResultMediaHeight(701 - 34 - 24)).toBe(493);
  });

  it('keeps Post to feed in view under a run with several outputs, the pager between them', () => {
    expect(CREATE_RESULT_PAGER_ROOM).toBe(66);
    expect(createResultMediaHeight(742, true)).toBe(742 - 150 - 66);
    expect(createResultMediaHeight(742, false)).toBe(742 - 150);
    expect(createResultMediaHeight(300, true)).toBe(CREATE_RESULT_MIN_MEDIA_HEIGHT);
  });

  it('is never drawn shorter than its floor, on the shortest window with two panes', () => {
    expect(createResultMediaHeight(TWO_PANE_MIN_HEIGHT - 60)).toBe(270);
    expect(createResultMediaHeight(300)).toBe(CREATE_RESULT_MIN_MEDIA_HEIGHT);
    expect(createResultMediaHeight(0)).toBe(CREATE_RESULT_MIN_MEDIA_HEIGHT);
  });
});

// The publish card beside a finished result (W5 of the large-screen plan, owner 2026-12-03).
describe('where a finished run offers its post', () => {
  const TALL = 9 / 16;
  const SHAPES = [0.56, 1.0, 1.05, 1.06, 1.78];

  it('answers every one-pane window with the composer, whatever the result’s shape', () => {
    for (let width = 1; width < EXPANDED_WINDOW_MIN_WIDTH; width += 1) {
      for (const height of [411, 844, 1280]) {
        for (const shape of [...SHAPES, null]) {
          expect(createPublishPlacement({ width, height }, shape)).toBe('composer');
        }
      }
    }
    // A phone sideways and the shortest side of the two-pane rule.
    expect(createPublishPlacement({ width: 923, height: 411 }, TALL)).toBe('composer');
    expect(createPublishPlacement({ width: 1280, height: TWO_PANE_MIN_HEIGHT - 1 }, TALL)).toBe('composer');
    expect(createPublishPlacement({ width: 1280, height: TWO_PANE_MIN_HEIGHT }, TALL)).toBe('beside');
    expect(createPublishPlacement({ width: EXPANDED_WINDOW_MIN_WIDTH - 1, height: 900 }, TALL)).toBe('composer');
    expect(createPublishPlacement({ width: EXPANDED_WINDOW_MIN_WIDTH, height: 900 }, TALL)).toBe('under');
  });

  it('puts the card under the result while the pane is narrower than a picture and a form side by side', () => {
    // 1061 leaves the result 615pt, 1062 leaves it 616: a 220pt picture, an 18pt gap, a 342pt form, 36 of padding.
    expect(createPanes({ width: 1061, height: 800 })?.resultWidth).toBe(CREATE_PUBLISH_BESIDE_MIN_PANE - 1);
    expect(createPanes({ width: 1062, height: 800 })?.resultWidth).toBe(CREATE_PUBLISH_BESIDE_MIN_PANE);
    expect(createPublishPlacement({ width: 1061, height: 800 }, TALL)).toBe('under');
    expect(createPublishPlacement({ width: 1062, height: 800 }, TALL)).toBe('beside');
    // The Duo open and turned (951 × 669) has 551.
    expect(createPublishPlacement({ width: 951, height: 669 }, TALL)).toBe('under');
  });

  it('puts it beside a tall or square result and under a wide one, by the web’s line (1.05)', () => {
    const tablet = { width: 1280, height: 800 };
    expect(SHAPES.map((shape) => createPublishPlacement(tablet, shape))).toEqual([
      'beside', 'beside', 'beside', 'under', 'under',
    ]);
    // A shape not known yet is laid out as a wide one: the larger picture, the card below.
    expect(createPublishPlacement(tablet, null)).toBe('under');
    expect(createPublishPlacement(tablet, Number.NaN)).toBe('under');
    expect(createPublishPlacement(tablet, 0)).toBe('under');
  });

  it('shares the pane between the picture and the card when they stand side by side', () => {
    // 1280: a 760 pane, 724 inside its padding.
    expect(createPublishColumns(760)).toEqual({ mediaWidth: 353, cardWidth: 353 });
    // The narrowest pane that holds both: the form at its least, the picture 220.
    expect(createPublishColumns(CREATE_PUBLISH_BESIDE_MIN_PANE)).toEqual({ mediaWidth: 220, cardWidth: CREATE_PUBLISH_CARD_MIN_WIDTH });
    // A very wide pane stops the form at what reads well and gives the picture the rest.
    expect(createPublishColumns(1400)).toEqual({ mediaWidth: 1400 - 36 - 18 - CREATE_PUBLISH_CARD_MAX_WIDTH, cardWidth: CREATE_PUBLISH_CARD_MAX_WIDTH });
  });

  it('caps the result over the card so the title is seen with it, never under its floor', () => {
    // 760 of pane: its heading and padding (84), the card's heading, title and pinned Publish (236) leave 440.
    expect(createResultMediaHeightOverCard(760)).toBe(760 - CREATE_RESULT_OVER_CARD_CHROME);
    expect(createResultMediaHeightOverCard(760, true)).toBe(760 - CREATE_RESULT_OVER_CARD_CHROME - CREATE_RESULT_PAGER_ROOM);
    expect(createResultMediaHeightOverCard(400)).toBe(CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT);
    // Always shorter than the result with no card under it.
    for (const height of [480, 669, 800, 1024]) {
      expect(createResultMediaHeightOverCard(height)).toBeLessThanOrEqual(createResultMediaHeight(height));
    }
  });

  it('reads a run’s shape from its settings line, and from the creation’s own size before that', () => {
    expect(resultAspectFromSettingsLine('Nano Banana · 9:16 · 2K')).toBeCloseTo(9 / 16);
    expect(resultAspectFromSettingsLine('Veo 3.1 · 16:9 · 8s')).toBeCloseTo(16 / 9);
    expect(resultAspectFromSettingsLine('Seedream · 1:1')).toBe(1);
    // No shape named (Auto, a motion clip that follows its source), or a line with a clock in it.
    expect(resultAspectFromSettingsLine('Wan 2.7 Image · Auto · 2K')).toBeNull();
    expect(resultAspectFromSettingsLine('')).toBeNull();
    expect(resultAspectFromSettingsLine('Model · 0:16')).toBeNull();
    expect(createResultAspect({ width: 1080, height: 1920 }, 'Model · 16:9')).toBeCloseTo(9 / 16);
    expect(createResultAspect({ width: null, height: null }, 'Model · 16:9')).toBeCloseTo(16 / 9);
    expect(createResultAspect(null, 'Model · Auto')).toBeNull();
  });

  it('draws a result beside the card at its own height for the column, and no taller than the pane shows whole', () => {
    // A 9:16 result in a 342pt column is 608pt tall; an 800pt pane shows it whole.
    expect(createResultMediaHeightBesideCard(800, 342, 9 / 16)).toBe(608);
    // A shorter pane holds it to what it has left under its heading.
    expect(createResultMediaHeightBesideCard(500, 342, 9 / 16)).toBe(500 - CREATE_RESULT_BESIDE_CARD_CHROME);
    // A square in a 220pt column is 220pt: no band above or below it.
    expect(createResultMediaHeightBesideCard(800, 220, 1)).toBe(220);
    // Several outputs keep the pager's row in view too.
    expect(createResultMediaHeightBesideCard(500, 342, 9 / 16, true))
      .toBe(500 - CREATE_RESULT_BESIDE_CARD_CHROME - CREATE_RESULT_PAGER_ROOM);
    // Never under the least a result is drawn at.
    expect(createResultMediaHeightBesideCard(200, 342, 9 / 16)).toBe(CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT);
    expect(createResultMediaHeightBesideCard(800, 220, 4)).toBe(CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT);
  });
});
