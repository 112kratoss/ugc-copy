import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { moderationSeekSeconds } from '@/lib/video-poster';

describe('moderationSeekSeconds', () => {
  it('spreads nine frames evenly across the measured length', () => {
    expect(moderationSeekSeconds(9)).toEqual([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5]);
    expect(moderationSeekSeconds(600)[8]).toBeCloseTo(566.67, 1);
  });

  it('reads the opening 20 s of a clip whose length could not be measured', () => {
    expect(moderationSeekSeconds(null)).toEqual([0.5, 2, 4, 6, 8, 10, 13, 16, 19]);
  });
});
