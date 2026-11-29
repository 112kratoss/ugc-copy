import { describe, expect, it } from 'vitest';

import { remixSourcePostHref, remixSourcePostId } from '../lib/remix-source-link';

describe('remix source link', () => {
  it('opens the source post through the post route', () => {
    expect(remixSourcePostHref('a1b2c3d4-0000-4000-8000-000000000001')).toBe('/post/a1b2c3d4-0000-4000-8000-000000000001');
    expect(remixSourcePostHref('  post_42  ')).toBe('/post/post_42');
  });

  it('has nowhere to open for a remix with no post behind it', () => {
    expect(remixSourcePostHref(undefined)).toBeNull();
    expect(remixSourcePostHref(null)).toBeNull();
    expect(remixSourcePostHref('   ')).toBeNull();
  });

  it('refuses an id that would leave the post route', () => {
    for (const id of ['..', '../settings', 'a/b', 'a?b=1', 'a#b', '%2e%2e']) {
      expect(remixSourcePostId(id)).toBeNull();
      expect(remixSourcePostHref(id)).toBeNull();
    }
  });
});
