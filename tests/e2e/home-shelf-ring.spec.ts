import { expect, test, type Page } from '@playwright/test';

/**
 * The signed-out Home's "Make this" shelf turns as a ring (`src/lib/home-shelf-ring.ts`,
 * owner 2026-11-29: "do the same fix on the web shelf"). Once the row settles past the
 * middle of its track, the cards gone off its left edge are drawn again at its end and
 * its offset is set back by as many steps before the browser paints, so nothing on
 * screen moves and a clip playing there goes on playing.
 *
 * What only a browser can show: the turn happens with real layout and scroll snapping,
 * every frame through it shows the same picture, and the cards on screen are the same
 * elements after it. The shelf here is the stub's three pinned pictures and the tools
 * tile (`tests/e2e/fixtures/creator-start-posts.json`), drawn twice.
 */

type Frame = { scrollLeft: number; cards: Array<[number, number]> };

/** Scrolls the row to one stop past the middle of its track and records every frame after. */
async function settlePastTheMiddle(page: Page) {
  return page.evaluate(async () => {
    const track = document.querySelector<HTMLElement>('.home-shelf-track')!;
    const items = [...track.children] as Array<HTMLElement & { ringMark?: number }>;
    items.forEach((item, index) => { item.ringMark = index; });
    const step = items[1].offsetLeft - items[0].offsetLeft;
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
    track.scrollTo({ left: (middle + 1) * step, behavior: 'instant' });
    // The picture the scroll itself gives, read before any frame: the turn runs in the
    // scroll steps of the next frame, before its animation callbacks, so every frame
    // sampled below is one the browser painted after it.
    sample();
    await new Promise<void>((resolve) => {
      let count = 0;
      const tick = () => {
        sample();
        if (++count < 40) requestAnimationFrame(tick);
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
    };
  });
}

async function openTheShelf(page: Page) {
  await page.goto('/');
  // The arrows are enabled only once the page's own script has measured the row and
  // found it wide enough to cycle: a sign the server's HTML cannot give.
  await expect(page.getByRole('button', { name: 'Scroll the shelf forward' })).toBeEnabled({ timeout: 45_000 });
  // A pointer on the shelf holds its own stepping, so only this test moves the row.
  await page.locator('.home-shelf').hover();
  await expect(page.locator('.home-shelf-track > li')).toHaveCount(8);
}

for (const [name, viewport] of [
  ['a laptop', { width: 1280, height: 800 }],
  ['a phone', { width: 390, height: 844 }],
] as const) {
  test(`the shelf turns past the middle without moving anything on screen, on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openTheShelf(page);

    const result = await settlePastTheMiddle(page);

    // The ring turned: the row's first card went round to its end, the row is a step
    // back on the middle stop, and it still draws every card twice.
    expect(result.count).toBe(8);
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
}
