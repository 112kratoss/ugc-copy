import { describe, expect, it } from 'vitest';

import {
  currentGenerationSafetySurface,
  generationSafetySurfaceForRequest,
  markGenerationSafetySurface,
  withGenerationSafetySurface,
} from '@/lib/generation-safety-surface';

describe('generation safety surface', () => {
  it('reads an app request by the header the apps send on every call', () => {
    const app = new Request('https://magicbooklet.com/api/generations', { headers: { 'x-magicbooklet-client': 'mobile' } });
    const web = new Request('https://magicbooklet.com/api/generations');
    expect(generationSafetySurfaceForRequest(app)).toBe('app');
    expect(generationSafetySurfaceForRequest(web)).toBe('web');
  });

  it('is the app outside any scope, so an unidentified start gets the stricter rules', () => {
    expect(currentGenerationSafetySurface()).toBe('app');
  });

  it('carries the surface across awaits inside the scope, and nowhere else', async () => {
    const seen = await withGenerationSafetySurface('web', async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 1));
      return currentGenerationSafetySurface();
    });
    expect(seen).toBe('web');
    expect(currentGenerationSafetySurface()).toBe('app');
  });

  it('never reads a request as the website inside an app scope, as an agent\'s start is', () => {
    const web = new Request('https://magicbooklet.com/api/mcp');
    expect(withGenerationSafetySurface('app', () => generationSafetySurfaceForRequest(web))).toBe('app');
    expect(withGenerationSafetySurface('web', () => generationSafetySurfaceForRequest(web))).toBe('web');
  });

  it('records a website start on its settings, for the results check on its render', () => {
    expect(markGenerationSafetySurface({ model: 'seedream-5.5', inputs: [] }, 'web'))
      .toEqual({ model: 'seedream-5.5', inputs: [], safetySurface: 'web' });
    // A private recipe's empty settings, or none at all, become the mark alone.
    expect(markGenerationSafetySurface({}, 'web')).toEqual({ safetySurface: 'web' });
    expect(markGenerationSafetySurface(null, 'web')).toEqual({ safetySurface: 'web' });
  });

  it('marks no other start, and drops a mark copied from another run', () => {
    expect(markGenerationSafetySurface({ model: 'seedream-5.5' }, 'app')).toEqual({ model: 'seedream-5.5' });
    // A remix on the app that reads its website original's settings is checked.
    expect(markGenerationSafetySurface({ model: 'seedream-5.5', safetySurface: 'web' }, 'app')).toEqual({ model: 'seedream-5.5' });
    expect(markGenerationSafetySurface(null, 'app')).toBeNull();
    expect(markGenerationSafetySurface({}, 'app')).toEqual({});
  });
});

