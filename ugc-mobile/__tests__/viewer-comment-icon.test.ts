import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The comment bubble is drawn hollow (c4d8c6db4, "Make the viewer comment icon
 * transparent"). That commit got there by switching the bubble's halo off
 * entirely — `iconShadow={false}` — because the halo of the day filled whatever
 * it sat under.
 *
 * `IconShadow` now decides that from the glyph's own `fill`, so a transparent
 * bubble keeps a transparent halo, and the bubble can have both: hollow AND
 * legible over a pale picture. It had neither before — a white bubble with no
 * halo at all was the single worst thing in the rail on light media (every one
 * of its 82 columns at 1.00:1 against white; see `reel-glyph-contrast.test.ts`).
 *
 * So this guard pins the intent — the bubble is hollow — rather than the
 * `iconShadow={false}` that used to deliver it.
 */
describe('immersive viewer comment icon', () => {
  const source = readFileSync('components/reel-chrome.tsx', 'utf8');

  it('draws the comment bubble hollow', () => {
    const commentStart = source.indexOf("if (slot.id === 'comment')");
    const commentEnd = source.indexOf("if (slot.id === 'share')", commentStart);
    const commentSource = source.slice(commentStart, commentEnd);

    expect(commentSource).toContain('fill="transparent"');
  });

  it('leaves the hollowness to the fill, not to dropping the halo', () => {
    // A transparent or absent fill keeps the halo a stroke; anything else lets
    // it paint, which is what fills the saved heart.
    expect(source).toContain("const hasFill = Boolean(children.props.fill) && children.props.fill !== 'none' && children.props.fill !== 'transparent';");
    expect(source).toContain('fill: hasFill ? ');
  });

  it('keeps every bare rail glyph on the halo path', () => {
    // No switch to turn it off by any more: a button is bare unless it is the
    // primary one, and a bare glyph is always drawn in its halo.
    expect(source).toContain('const glyph = bare ? <IconShadow>{icon}</IconShadow> : (renderReelIcon(icon, false) ?? icon);');
    expect(source).not.toContain('iconShadow');
  });
});
