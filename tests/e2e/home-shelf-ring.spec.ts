import { expect, test, type Page } from '@playwright/test';

/**
 * The signed-out Home's "Make this" shelf turns as a ring (`src/lib/home-shelf-ring.ts`,
 * owner 2026-11-29: "do the same fix on the web shelf"). Once the row settles past the
 * middle of its track, the cards gone off its left edge are drawn again at its end and
 * its offset is set back by as many steps before the browser paints, so nothing on
 * screen moves and a clip playing there goes on playing.
 *
 * What only a browser can show: the turn happens with real layout and scroll snapping,
 * every frame through it shows the same picture (or, from the end of the track, glides
 * onto a card's edge without a jump), and the cards on screen are the same elements
 * after it. The shelf here is the stub's three pinned pictures and the tools tile
 * (`tests/e2e/fixtures/creator-start-posts.json`), drawn three times.
 */

type Frame = { scrollLeft: number; cards: Array<[number, number]> };

/** Marks every card, moves the row as `move` says, and records the picture before any frame and every frame after. */
async function recordAround(page: Page, move: 'past-the-middle' | 'to-the-end', frameCount = 40) {
  return page.evaluate(async ({ move, frameCount }) => {
    const track = document.querySelector<HTMLElement>('.home-shelf-track')!;
    const items = [...track.children] as Array<HTMLElement & { ringMark?: number }>;
    items.forEach((item, index) => { item.ringMark = index; });
    const first = items[0].getBoundingClientRect();
    const step = items[1].getBoundingClientRect().left - first.left;
    const end = track.scrollWidth - track.clientWidth;
    const middle = Math.ceil(Math.floor((end + 1) / step) / 2);
    const frames: Frame[] = [];
    const sample = () => {
      const box = track.getBoundingClientRect();
      // Each card on screen, by the mark it was given before the turn and where it is drawn.
      const cards = ([...track.children] as Array<HTMLElement & { ringMark?: number }>)
        .map((item) => [item.ringMark ?? -1, Math.round(item.getBoundingClientRect().left - box.left)] as [number, number])
        .filter(([, left]) => left > -step && left < box.width);
      frames.push({ scrollLeft: track.scrollLeft, cards });
    };
    track.scrollTo({ left: move === 'to-the-end' ? end : (middle + 1) * step, behavior: 'instant' });
    // The picture the scroll itself gives, read before any frame: a turn runs in the
    // scroll steps of the next frame, before its animation callbacks, so every frame
    // sampled below is one the browser painted after it.
    sample();
    await new Promise<void>((resolve) => {
      let count = 0;
      const tick = () => {
        sample();
        if (++count < frameCount) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    const after = [...track.children] as Array<HTMLElement & { ringMark?: number }>;
    return {
      step,
      middle,
      frames,
      count: after.length,
      firstMark: after[0].ringMark ?? -1,
      lastMark: after[after.length - 1].ringMark ?? -1,
      readable: after.filter((item) => item.getAttribute('aria-hidden') !== 'true').length,
      snapping: track.style.scrollSnapType,
    };
  }, { move, frameCount });
}

async function openTheShelf(page: Page) {
  await page.goto('/');
  // The arrows are enabled only once the page's own script has measured the row and
  // found it wide enough to cycle: a sign the server's HTML cannot give.
  await expect(page.getByRole('button', { name: 'Scroll the shelf forward' })).toBeEnabled({ timeout: 45_000 });
  // The focus inside the shelf holds its own stepping (a pointer over it does too,
  // but a hover can land after the first step), so only this test moves the row.
  await page.getByRole('button', { name: 'Scroll the shelf forward' }).focus();
  await page.locator('.home-shelf').hover();
  await expect(page.locator('.home-shelf-track > li')).toHaveCount(12);
  // Back at the start, whatever happened before the hold took. A cold first load
  // runs steps before the test has the page, and one can still be gliding when
  // the hold takes. It is let land first. Cut short, its glide would hold the
  // row's settle, and so the turn under test, for its second and a half; and in
  // Chromium an instant scroll that cuts a smooth one short can be followed by
  // one more frame of it, leaving the row 5 to 70 pixels off where it was sent.
  await expect.poll(() => page.evaluate(async () => {
    const track = document.querySelector<HTMLElement>('.home-shelf-track')!;
    const before = track.scrollLeft;
    await new Promise<void>((resolve) => {
      let frames = 0;
      const tick = () => (++frames < 6 ? requestAnimationFrame(tick) : resolve());
      requestAnimationFrame(tick);
    });
    return track.scrollLeft === before;
  })).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    const track = document.querySelector<HTMLElement>('.home-shelf-track')!;
    track.scrollTo({ left: 0, behavior: 'instant' });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return track.scrollLeft;
  })).toBe(0);
}

const VIEWPORTS = [
  ['a laptop', { width: 1280, height: 800 }],
  ['a phone', { width: 390, height: 844 }],
] as const;

for (const [name, viewport] of VIEWPORTS) {
  test(`the shelf turns past the middle without moving anything on screen, on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openTheShelf(page);

    const result = await recordAround(page, 'past-the-middle');

    // The ring turned: the row's first card went round to its end, the row is a step
    // back on the middle stop, and it still draws every card three times.
    expect(result.count).toBe(12);
    expect(result.firstMark).toBe(1);
    expect(result.lastMark).toBe(-1);
    expect(Math.abs(result.frames[result.frames.length - 1].scrollLeft - result.middle * result.step)).toBeLessThanOrEqual(1);
    // The first record is the picture before the turn...
    expect(result.frames[0].scrollLeft).toBeGreaterThan(result.middle * result.step + result.step / 2);
    // ...and every painted frame after it shows the same cards in the same places: the
    // same elements, never one drawn a card along, not for a single frame. A pixel either
    // way is the rounding of a laptop's fractional card width; a jump is a whole card.
    for (const frame of result.frames) {
      expect(frame.cards.map(([mark]) => mark)).toEqual(result.frames[0].cards.map(([mark]) => mark));
      frame.cards.forEach(([, left], index) => {
        expect(Math.abs(left - result.frames[0].cards[index][1])).toBeLessThanOrEqual(1);
      });
    }
    // Each card of the lineup is reached once by the keyboard and assistive technology.
    expect(result.readable).toBe(4);
  });

  test(`a rest at the end of the track turns and glides onto a card edge without a jump, on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openTheShelf(page);

    const result = await recordAround(page, 'to-the-end', 70);

    // The ring turned, and the row came to rest on a card's edge with snapping back on.
    expect(result.firstMark).toBeGreaterThan(0);
    const last = result.frames[result.frames.length - 1];
    const stops = last.scrollLeft / result.step;
    expect(Math.abs(stops - Math.round(stops))).toBeLessThan(0.02);
    expect(result.snapping).toBe('');
    // Never a jump. The turn itself moves nothing: the frame it lands in shows the
    // picture from before it, where the row used to snap 28 to 60 pixels to the nearest
    // edge. Then the row glides forward onto an edge, which is a scroll the browser
    // animates over several frames (a short one, as quick as a snap settling after a
    // fling) and never more than a card.
    const tracked = result.frames[0].cards.find(([mark]) => result.frames.every((frame) => frame.cards.some(([other]) => other === mark)));
    expect(tracked).toBeDefined();
    const lefts = result.frames.map((frame) => frame.cards.find(([mark]) => mark === tracked![0])![1]);
    const moves = lefts.slice(1).map((left, index) => Math.abs(left - lefts[index]));
    expect(moves[0], moves.join(',')).toBeLessThanOrEqual(1);
    const glide = moves.reduce((sum, move) => sum + move, 0);
    expect(glide, moves.join(',')).toBeLessThanOrEqual(result.step + 2);
    if (glide > 2) expect(Math.max(...moves), moves.join(',')).toBeLessThan(glide);
  });

  test(`the back arrow goes back from the start of the row, on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openTheShelf(page);
    const before = await page.evaluate(() => {
      const track = document.querySelector<HTMLElement>('.home-shelf-track')!;
      const items = [...track.children] as Array<HTMLElement & { ringMark?: number }>;
      items.forEach((item, index) => { item.ringMark = index; });
      return { left: Math.round(items[0].getBoundingClientRect().left) };
    });

    await page.getByRole('button', { name: 'Scroll the shelf back' }).click();
    // The row's first card moves right by most of the row's width as the press glides
    // back over the cards the ring drew in front of it.
    await expect.poll(async () => page.evaluate(() => {
      const track = document.querySelector<HTMLElement>('.home-shelf-track')!;
      const marked = ([...track.children] as Array<HTMLElement & { ringMark?: number }>).find((item) => item.ringMark === 0)!;
      return Math.round(marked.getBoundingClientRect().left);
    }), { timeout: 5_000 }).toBeGreaterThan(before.left + 100);
  });
}
