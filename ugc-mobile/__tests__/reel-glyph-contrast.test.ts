import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { contrastRatio, MIN_BODY_CONTRAST, opaqueOver } from '../lib/color-contrast';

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
 * same halo in SVG for a glyph that has no raster. Both are held here, because
 * a change to one alone would ship a rail whose icons disagree.
 *
 * Since 2026-12-09 nothing on the rail but the primary button has a ground of
 * its own (Details and an owner's Visibility and Recipe stood on dark discs
 * until then), and where the system has no glass Back and the sound control
 * stand bare on the top shade. So every glyph that is not ink on coral is held
 * to the halo here, those four included.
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
 * (`Heart|28|#ffffff|none|2.2|true`), so moving it without regenerating them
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
  /** How far the generator's halo stands out from the glyph's stroke, in points. */
  const HALO_OVERHANG = Number(generator.match(/const HALO_OVERHANG = ([\d.]+);/)![1]);

  it('draws the raster halo centred on the glyph, never dropped below it', () => {
    const call = generator.match(/<g opacity="[\d.]+">\$\{group\('#000000', [^,]+, haloWeight, ([\d.]+)\)\}<\/g>/);
    expect(call, 'the halo group in generate-reel-icons.mjs').not.toBeNull();
    // Dropped by any amount and the top edge loses that much of its halo.
    expect(Number(call![1])).toBe(0);
    expect(HALO_OVERHANG * 2).toBeGreaterThanOrEqual(2);
  });

  it('stands the halo the same distance out at every size', () => {
    // Review of PR 1057, P7: drawn at one width in the glyph's scaled group, the
    // halo was 1.2 pt round Back (24) and 1.5 pt round Save (30).
    expect(generator).toContain(`const haloWeight = ${GLYPH_STROKE} + (HALO_OVERHANG * 2) / (size / 24);`);
    const haloWeight = (size: number) => GLYPH_STROKE + (HALO_OVERHANG * 2) / (size / 24);
    for (const size of [24, 26, 28]) {
      const overhangInPoints = ((haloWeight(size) - GLYPH_STROKE) / 2) * (size / 24);
      expect(overhangInPoints).toBeCloseTo(HALO_OVERHANG, 5);
    }
  });

  it('gives the SVG fallback the same halo as the rasters', () => {
    expect(HALO_OVERHANG * 2).toBeCloseTo(GLYPH_HALO_WIDTH, 5);
    // Divided by the glyph's scale, as the generator's is.
    expect(chrome).toContain("strokeWidth: (children.props.strokeWidth ?? appTheme.icon.stroke) + GLYPH_HALO_WIDTH / ((children.props.size ?? 24) / 24),");
    // `IconShadow` positions its dark copy; anything but 0 reintroduces the bug.
    expect(chrome).toMatch(/position: 'absolute', top: 0, left: 0/);
  });

  // Max review of PR 1057, finding 17: at 0.55 on each stroke, two strokes
  // crossing were dark twice over (#343434 blots in a #737373 rim over white,
  // at the globe's lines, the wand's sparkles, the arrowheads).
  it('lays the halo down as one layer, so strokes that cross are no darker', () => {
    expect(generator).toMatch(/<g opacity="0\.55">\$\{group\('#000000', fill === 'none' \? 'none' : '#000000', haloWeight, 0\)\}<\/g>/);
    expect(generator).not.toContain("group('rgba(");
    // The fallback: a solid copy in a view whose alpha Android composites whole.
    expect(chrome).toContain("color: '#000000',");
    expect(chrome).toMatch(/needsOffscreenAlphaCompositing\n\s+style=\{\{ position: 'absolute', top: 0, left: 0, opacity: 0\.55 \}\}/);
  });

  it('keys the rasters by the theme stroke they were drawn at', () => {
    // A theme change that never reaches the generator breaks every lookup.
    for (const key of assetKeys) expect(key.split('|')[4]).toBe(String(GLYPH_STROKE));
    expect(generator).toContain(`group(color, fill, ${GLYPH_STROKE}, 0)`);
  });

  it('keeps every raster on the halo variant, but ink on the coral button', () => {
    // The primary button is the one ground the rail has: its glyph is ink on
    // coral and needs no edge. Everything else stands on the picture.
    const INK = '#050505';
    expect(assetKeys.some((key) => key.includes(`|${INK}|`))).toBe(true);
    expect(assetKeys.filter((key) => !key.includes(`|${INK}|`)).length).toBeGreaterThan(8);
    for (const key of assetKeys) {
      const [name, , color, , , shadow] = key.split('|');
      expect(shadow, `${name} in ${color}`).toBe(color === INK ? 'false' : 'true');
    }
  });

  it('has a halo raster for every glyph the rail and the top controls draw bare', () => {
    // As the components ask for them: the size, the colour, no fill, the theme's stroke.
    const feature = Number(readFileSync(path.join(mobileRoot, 'lib/theme.ts'), 'utf8').match(/\bfeature: (\d+),/)![1]);
    const bare = [
      // The rail (components/reel-chrome.tsx).
      'Heart|28|#ffffff', 'MessageCircle|28|#ffffff', 'Share|28|#ffffff', 'Share2|28|#ffffff', 'Ellipsis|28|#ffffff',
      'FileText|28|#ffffff', 'Globe|28|#ffffff', 'WandSparkles|28|#ffffff', 'LockKeyhole|28|#ffffff', 'Link2|28|#ffffff',
      // Back, in each platform's shape, and the sound control (app/viewer.tsx, components/zoom-post-chrome.tsx).
      `ChevronLeft|${feature}|#ffffff`, `ArrowLeft|${feature}|#ffffff`, `Volume2|${feature}|#ffffff`, `VolumeX|${feature}|#ffffff`,
    ];
    for (const glyph of bare) expect(assetKeys).toContain(`${glyph}|none|${GLYPH_STROKE}|true`);
    // The sizes the rail asks for, so a raster is what it gets.
    expect(chrome).toContain('const RAIL_GLYPH_SIZE = 28;');
    // One size down the column (review of PR 1057, P8): Save and Comment were 30.
    expect(chrome).toContain('<Heart size={RAIL_GLYPH_SIZE} {...getSaveHeartIconProps(');
    expect(chrome).toContain('<MessageCircle size={RAIL_GLYPH_SIZE} color="#ffffff" fill="transparent" />');
    expect(chrome).toContain('<ShareGlyph size={RAIL_GLYPH_SIZE} color="#ffffff" />');
    expect(chrome).toContain('<MoreHorizontal size={RAIL_GLYPH_SIZE} color="#ffffff" />');
    expect(chrome).toContain('<FileText size={RAIL_GLYPH_SIZE} color="#ffffff" />');
    expect(chrome).toContain('<Globe size={RAIL_GLYPH_SIZE} color="#ffffff" />');
    expect(chrome).toContain('<Wand2 size={RAIL_GLYPH_SIZE} color="#ffffff" />');
    expect(chrome).toContain('<NotPublicMark size={RAIL_GLYPH_SIZE} color="#ffffff" />');
  });

  it('holds every bare glyph to the text floor against its own halo over a white picture', () => {
    // Review of PR 1057, F3: the owner's Visibility and Recipe marks were amber
    // and green. On the dark disc they stood on until 2026-12-09 that held;
    // bare, they were 2.7:1 against the halo over a white picture, and read
    // faint beside the white glyphs of the same column. Any colour a bare
    // glyph is drawn in has to clear what white clears.
    const haloAlpha = Number(generator.match(/<g opacity="([\d.]+)">\$\{group\('#000000'/)![1]);
    const haloOverWhite = opaqueOver(`rgba(0, 0, 0, ${haloAlpha})`, '#ffffff');
    // A filled mark (the saved heart) reads as a shape, not by its edge, and
    // the half-white heart is the one that cannot be pressed.
    const bare = assetKeys
      .map((key) => key.split('|'))
      .filter(([, , color, fill, , shadow]) => shadow === 'true' && fill === 'none' && /^#[0-9a-f]{6}$/i.test(color));
    expect(bare.length).toBeGreaterThan(8);
    for (const [name, , color] of bare) {
      expect(contrastRatio(color, haloOverWhite), `${name} in ${color}`).toBeGreaterThanOrEqual(MIN_BODY_CONTRAST);
    }
    // The two colours they were drawn in, so the floor is seen to bite.
    expect(contrastRatio('#f2b95e', haloOverWhite)).toBeLessThan(MIN_BODY_CONTRAST);
    expect(contrastRatio('#67d6a7', haloOverWhite)).toBeLessThan(MIN_BODY_CONTRAST);
  });

  it('sends every glyph that is not on the coral button through IconShadow', () => {
    // `iconShadow={false}` is how the comment bubble lost its halo entirely,
    // and `variant` is how Details came to stand on a disc with none.
    expect(chrome).not.toContain('iconShadow');
    expect(chrome).not.toMatch(/variant="(bare|round)"/);
    expect(chrome).toContain('const bare = !primary;');
    expect(chrome).toContain('const glyph = bare ? <IconShadow>{icon}</IconShadow> : (renderReelIcon(icon, false) ?? icon);');
  });
});
