import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

/**
 * A sheet's panel is held to `SHEET_MAX_WIDTH` and centred in a medium or
 * expanded window, and spans a phone's window as it always has (foldables and
 * tablets plan, 2026-12-02; Phase 0 saw the comments sheet 1280pt wide).
 */
const windowState = vi.hoisted(() => ({ width: 390 }));

vi.mock('react-native', () => ({
  Animated: {
    View: ({ children, ...props }: { children?: React.ReactNode }) => React.createElement('animated-view', props, children),
    Value: class {
      constructor(public value: number) {}
    },
  },
  PanResponder: { create: (config: Record<string, unknown>) => ({ panHandlers: config }) },
  Pressable: ({ children, ...props }: { children?: React.ReactNode }) => React.createElement('pressable', props, children),
  View: ({ children, ...props }: { children?: React.ReactNode }) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: windowState.width, height: 900, scale: 2, fontScale: 1 }),
}));

import { SheetPanel, useSheetPanelFrame } from '../components/sheet-chrome';
import { SideInsetsContext } from '../lib/side-insets-context';
import { MEDIUM_WINDOW_MIN_WIDTH, SHEET_MAX_WIDTH, sheetMaxWidth } from '../lib/window-class';

function panelStyle(width: number, style: unknown) {
  windowState.width = width;
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(<SheetPanel style={style as never} testID="panel" />);
  });
  return tree.root.find((node) => node.props.testID === 'panel' && String(node.type) === 'animated-view').props.style;
}

describe('sheetMaxWidth', () => {
  it('caps no compact window, and every wider one at 560', () => {
    expect(SHEET_MAX_WIDTH).toBe(560);
    for (let width = 0; width < MEDIUM_WINDOW_MIN_WIDTH; width += 1) expect(sheetMaxWidth(width)).toBeNull();
    for (const width of [600, 701, 800, 840, 1280, 2000]) expect(sheetMaxWidth(width)).toBe(560);
  });
});

describe('SheetPanel', () => {
  const sheetStyle = [{ borderTopLeftRadius: 28, maxHeight: '84%' }, { transform: [{ translateY: 0 }] }];

  it("hands a phone's panel exactly the style its sheet gave it", () => {
    for (const width of [320, 360, 390, 411, 440, 599]) {
      expect(panelStyle(width, sheetStyle)).toBe(sheetStyle);
    }
  });

  it('holds a wider window\'s panel to 560 and centres it, after its own style', () => {
    for (const width of [600, 701, 800, 1280]) {
      expect(panelStyle(width, sheetStyle)).toEqual([sheetStyle, { width: '100%', maxWidth: 560, alignSelf: 'center' }]);
    }
  });

  it('passes the rest of its props through: handlers, layout, accessibility', () => {
    windowState.width = 1280;
    const onLayout = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<SheetPanel testID="panel" onLayout={onLayout} accessibilityViewIsModal pointerEvents="box-none" />);
    });
    const panel = tree.root.find((node) => node.props.testID === 'panel' && String(node.type) === 'animated-view');
    expect(panel.props).toMatchObject({ onLayout, accessibilityViewIsModal: true, pointerEvents: 'box-none' });
  });
});

describe('useSheetPanelFrame', () => {
  function frameAt(width: number, sides?: { left: number; right: number }) {
    windowState.width = width;
    let frame: unknown;
    const Probe = () => {
      frame = useSheetPanelFrame();
      return null;
    };
    renderer.act(() => {
      renderer.create(sides ? <SideInsetsContext.Provider value={sides}><Probe /></SideInsetsContext.Provider> : <Probe />);
    });
    return frame;
  }

  it('is nothing on a phone and the centred cap in a wider window', () => {
    expect(frameAt(411)).toBeNull();
    expect(frameAt(701)).toEqual({ width: '100%', maxWidth: 560, alignSelf: 'center' });
  });

  it("keeps the panel clear of the window's side insets (W8), and a phone's as it was", () => {
    expect(frameAt(466, { left: 0, right: 84 })).toEqual({ marginLeft: 0, marginRight: 84 });
    expect(frameAt(951, { left: 0, right: 84 })).toEqual({ width: 560, alignSelf: 'center', marginLeft: 0, marginRight: 84 });
    expect(frameAt(411, { left: 0, right: 0 })).toBeNull();
  });
});

describe('every bottom sheet takes the cap', () => {
  const mobileRoot = path.resolve(__dirname, '..');
  function sourceFiles(root: string): string[] {
    return readdirSync(root).flatMap((entry) => {
      const absolutePath = path.join(root, entry);
      if (statSync(absolutePath).isDirectory()) return sourceFiles(absolutePath);
      return /\.tsx$/.test(entry) ? [absolutePath] : [];
    });
  }

  /** Comments may name a component; only code counts. A `//` after a colon is a URL, not a comment. */
  const stripComments = (source: string) => source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  const count = (code: string, pattern: RegExp) => (code.match(pattern) ?? []).length;
  /** A file's sheets (its grabbers), and the panels held to the cap in it (`SheetPanel`s and frames taken). */
  const tally = (source: string) => {
    const code = stripComments(source);
    return {
      grabbers: count(code, /<SheetGrabber\b/g),
      held: count(code, /<SheetPanel\b/g) + count(code, /\buseSheetPanelFrame\(\)/g),
    };
  };

  /**
   * Sheets with a grabber that draw no `SheetPanel`, how many in the file, and
   * how their width is held. Each says why.
   */
  const OWN_PANELS: Record<string, { sheets: number; why: string; holds?: string }> = {
    'components/magic-create-menu.tsx': {
      sheets: 1,
      why: 'the Create menu: a panel of its own, held to 520 and to the room between the side insets by its own rule',
      holds: 'createMenuSheetFrame(width, sides, horizontalInset)',
    },
  };

  it('holds every sheet with a grabber to the cap, one panel or frame per grabber', () => {
    const files = ['app', 'components'].flatMap((root) => sourceFiles(path.join(mobileRoot, root)));
    const unheld = files.flatMap((file) => {
      const relative = path.relative(mobileRoot, file).split(path.sep).join('/');
      if (relative === 'components/sheet-chrome.tsx') return [];
      const { grabbers, held } = tally(readFileSync(file, 'utf8'));
      const allowed = OWN_PANELS[relative]?.sheets ?? 0;
      return grabbers > held + allowed ? [`${relative}: ${grabbers} sheets, ${held} held, ${allowed} of their own`] : [];
    });
    expect(unheld).toEqual([]);
  });

  it('keeps the list of own panels true: their sheets there, their own cap kept, none of them on the frame yet', () => {
    for (const [relative, entry] of Object.entries(OWN_PANELS)) {
      const source = readFileSync(path.join(mobileRoot, relative), 'utf8');
      const { grabbers, held } = tally(source);
      expect(grabbers, relative).toBe(entry.sheets);
      // A sheet that has taken the frame comes off this list.
      expect(held, relative).toBe(0);
      if (entry.holds) expect(source, relative).toContain(entry.holds);
    }
  });

  it('counts a sheet as held only where code holds it, not where a comment names it', () => {
    expect(tally('<SheetGrabber drag={drag} />\n// <SheetPanel> and useSheetPanelFrame() later')).toEqual({ grabbers: 1, held: 0 });
    expect(tally('<SheetPanel style={s}><SheetGrabber drag={drag} /></SheetPanel>')).toEqual({ grabbers: 1, held: 1 });
    expect(tally('const frame = useSheetPanelFrame();\n<SheetGrabber drag={a} />\n<SheetGrabber drag={b} />')).toEqual({ grabbers: 2, held: 1 });
  });
});
