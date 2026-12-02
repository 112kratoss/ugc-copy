import { describe, expect, it } from 'vitest';

import {
  CREATE_INPUTS_MAX_WIDTH,
  CREATE_INPUTS_MIN_WIDTH,
  CREATE_RESULT_MIN_MEDIA_HEIGHT,
  CREATE_RESULT_PAGER_ROOM,
  CREATE_RESULT_PANE_CHROME,
  createLayout,
  createPanes,
  createResultMediaHeight,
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
