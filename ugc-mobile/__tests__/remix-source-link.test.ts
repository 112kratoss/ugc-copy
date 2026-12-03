import { describe, expect, it } from 'vitest';

import { remixSourcePostField, remixSourcePostHref, remixSourcePostId } from '../lib/remix-source-link';

describe('remix source link', () => {
  it('names the post a remix was opened from on its start request', () => {
    expect(remixSourcePostField('gen-1', 'a1b2c3d4-0000-4000-8000-000000000001'))
      .toEqual({ sourcePostId: 'a1b2c3d4-0000-4000-8000-000000000001' });
    expect(remixSourcePostField('gen-1', '  post_42  ')).toEqual({ sourcePostId: 'post_42' });
  });

  it('adds nothing to a run that is not a remix, or to a remix with no post behind it', () => {
    expect(remixSourcePostField(undefined, 'post-1')).toEqual({});
    expect(remixSourcePostField('  ', 'post-1')).toEqual({});
    expect(remixSourcePostField('gen-1', null)).toEqual({});
    expect(remixSourcePostField('gen-1', '../settings')).toEqual({});
  });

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
