export interface TopScrimStop {
  /** Distance from the top of the shade, in points. */
  offset: number;
  alpha: number;
}

/**
 * The shade over the status bar on the tab roots (Home, Explore, Alerts,
 * Profile), whose lists scroll underneath it: one straight fade over the top
 * inset, the screen's own ground at the very top and clear at the inset's foot,
 * with nothing below it. Content scrolling up stays in view behind the clock,
 * fading out as it goes, and the clock still has ground at its back where it
 * reads against the screen's edge.
 *
 * From 2026-11-27 (PR 947, the device feel audit) to 2026-12-05 the shade was
 * solid over the whole inset with a 10pt eased tail below it. The audit had
 * objected that the clock and icons, in the middle of the inset (27–40pt of a
 * 72pt inset on an iPhone 17 Pro, centred in Android's bar), stood over content
 * drawn at 40 to 60 per cent, the profile's @handle on the S24 and its credits
 * card on the iPhone, which it read as clipping. On the phones the solid inset
 * read as a black bar instead, and the owner asked for the old look back on
 * 2026-12-05: "previously in our phones thr top side we could see more right ?
 * right now its a black bar" and "previously we could have seen contents at the
 * top . right now its black is our updates caused this ?".
 */
export function tabRootTopScrim(topInset: number): { height: number; stops: TopScrimStop[] } {
  return {
    height: topInset,
    stops: [
      { offset: 0, alpha: 1 },
      { offset: topInset, alpha: 0 },
    ],
  };
}
