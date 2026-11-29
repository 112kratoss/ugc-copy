import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The reel's bare glyphs are white, and the rail's sit straight on the media:
 * the caption's scrim is sized to the text it protects and stops well below
 * them, and the top shade (`TopScrim`) reaches only the control row at the
 * other end. So each rail glyph carries its own dark halo, and that halo is
 * the only thing between a white stroke and a pale picture.
 *
 * It used to be drawn 3.6 wide and dropped 1.5 pt below the glyph, which put
 * (3.6 − 2.2) / 2 = 0.7 pt of dark on each side and then moved all of it down:
 * the top of every stroke had 0.7 − 1.5 = nothing. Measured on the shipped
 * @3x rasters by compositing each pixel over white and reading its contrast
 * against white, the column above the glyph came out at **1.00:1 — no contrast
 * at all — for 81 of the heart's 82 columns, 60 of the share's 64 and all 44 of
 * the ellipsis's**; the comment bubble had no halo whatever. Centred at 4.6 it
 * is 1.2 pt all the way round, and those counts fall to 0, 0 and 4 (the four
 * being the tangent pixels at the top of each dot, where any halo tapers).
 *
 * The opacity was never the problem. Black at 0.55 over white composites to
 * 0.45, a relative luminance of 0.171, which is 4.76:1 against white — already
 * past the 4.5:1 floor `hig-type-and-contrast.test.ts` holds type to. Only the
 * geometry was wrong, so this guard is about geometry.
 *
 * The halo is baked into the rasters, so it cannot be checked by rendering:
 * `scripts/generate-reel-icons.mjs` writes the PNGs and `IconShadow` draws the
 * same halo in SVG for the glyphs that have no raster (Back, the sound
 * control). Both are held here, because a change to one alone would ship a rail
 * whose icons disagree.
 */
const mobileRoot = path.resolve(__dirname, '..');
const generator = readFileSync(path.join(mobileRoot, 'scripts/generate-reel-icons.mjs'), 'utf8');
const chrome = readFileSync(path.join(mobileRoot, 'components/reel-chrome.tsx'), 'utf8');
// The map is read as source too: its values are `require()`d PNGs, which only a
// bundler resolves.
const assetKeys = [...readFileSync(path.join(mobileRoot, 'lib/reel-icon-assets.ts'), 'utf8')
  .matchAll(/^\s*"([^"]+)":/gm)].map((match) => match[1]);

/**
 * The glyph's own stroke, which the halo has to beat on every side. Read from
 * the theme, not written here: the rasters are keyed by it
 * (`Heart|30|#ffffff|none|2.2|true`), so moving it without regenerating them
 * silently drops every rail icon back to the SVG path.
 */
const GLYPH_STROKE = Number(
  readFileSync(path.join(mobileRoot, 'lib/theme.ts'), 'utf8').match(/\bstroke: ([\d.]+),/)![1],
);
/**
 * Read from the source rather than imported: importing `reel-chrome` pulls in
 * expo-router and the whole component tree, which this guard has no use for.
 */
const GLYPH_HALO_WIDTH = Number(chrome.match(/export const GLYPH_HALO_WIDTH = ([\d.]+);/)![1]);

describe('the reel glyphs read on pale media', () => {
  it('draws the raster halo centred on the glyph, never dropped below it', () => {
    const call = generator.match(/group\('rgba\(0,0,0,0\.55\)',[^)]*\)[^,]*,\s*([\d.]+),\s*([\d.]+)\)/);
    expect(call, 'the halo group in generate-reel-icons.mjs').not.toBeNull();
    const [, width, dy] = call!;
    // Dropped by any amount and the top edge loses that much of its halo.
    expect(Number(dy)).toBe(0);
    expect(Number(width) - GLYPH_STROKE).toBeGreaterThanOrEqual(2);
  });

  it('gives the SVG fallback the same halo as the rasters', () => {
    const call = generator.match(/group\('rgba\(0,0,0,0\.55\)',[^)]*\)[^,]*,\s*([\d.]+),\s*[\d.]+\)/);
    expect(Number(call![1]) - GLYPH_STROKE).toBeCloseTo(GLYPH_HALO_WIDTH, 5);
    // `IconShadow` positions its dark copy; anything but 0 reintroduces the bug.
    expect(chrome).toContain("strokeWidth: (children.props.strokeWidth ?? appTheme.icon.stroke) + GLYPH_HALO_WIDTH");
    expect(chrome).toMatch(/position: 'absolute', top: 0, left: 0/);
  });

  it('keys the rasters by the theme stroke they were drawn at', () => {
    // A theme change that never reaches the generator breaks every lookup.
    for (const key of assetKeys) expect(key.split('|')[4]).toBe(String(GLYPH_STROKE));
    expect(generator).toContain(`group(color, fill, ${GLYPH_STROKE}, 0)`);
  });

  it('keeps every white rail raster on the halo variant', () => {
    const white = assetKeys.filter((key) => key.includes('|#ffffff|'));
    expect(white.length).toBeGreaterThan(0);
    for (const key of white) {
      const [name, , , , , shadow] = key.split('|');
      // A filled button draws its glyph on its own colour, so only the bare
      // ones — which sit on the picture — are held here.
      if (['FileText', 'Globe'].includes(name)) continue;
      expect(shadow, `${name} is a bare white glyph and needs its halo`).toBe('true');
    }
  });

  it('sends every bare rail glyph through IconShadow', () => {
    // `iconShadow={false}` is how the comment bubble lost its halo entirely.
    expect(chrome).not.toContain('iconShadow={false}');
  });
});
