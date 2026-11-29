import { describe, expect, it } from 'vitest';

import { APP_SOURCE_TOOL_DISPLAY_LABEL, displaySourceToolLabel, isAppSourceToolLabel } from '@/lib/app-source-tool';

/**
 * The server stores the app's own tool as `magicbooklet` (older posts kept the
 * capitalised one-word name) and passes the stored name through, so the app
 * reads it into the product's name wherever it names the tool, as the web's
 * `displaySourceToolLabel` does (`src/lib/source-tools.ts`).
 */
describe("the app's own tool", () => {
  it('is the product, named in two words', () => {
    expect(APP_SOURCE_TOOL_DISPLAY_LABEL).toBe('Magic Booklet');
  });

  it('is recognised in every spelling a post may have stored', () => {
    for (const stored of ['magicbooklet', 'Magicbooklet', 'Magic Booklet', 'magic-booklet', ' MagicBooklet ', 'Emptybooklet']) {
      expect(isAppSourceToolLabel(stored), stored).toBe(true);
      expect(displaySourceToolLabel(stored), stored).toBe('Magic Booklet');
    }
  });

  it('leaves every other tool as it was stored', () => {
    for (const stored of ['Kling 2.6', 'Midjourney', 'Magic Studio', 'booklet']) {
      expect(isAppSourceToolLabel(stored), stored).toBe(false);
      expect(displaySourceToolLabel(stored), stored).toBe(stored);
    }
  });
});
