import { describe, expect, it } from 'vitest';

import {
  currentGenerationPresetVersionId,
  withGenerationPresetVersion,
  withoutPromptSettings,
} from '@/lib/generation-preset-scope';

describe('the preset scope', () => {
  it('names the version only inside the start it wraps, across its awaits', async () => {
    expect(currentGenerationPresetVersionId()).toBeNull();
    const seen = await withGenerationPresetVersion('version-1', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return currentGenerationPresetVersionId();
    });
    expect(seen).toBe('version-1');
    expect(currentGenerationPresetVersionId()).toBeNull();
  });

  it('records settings without anything that carries prompt text, whatever the key is called', () => {
    expect(withoutPromptSettings({
      model: 'kling-3.0-video',
      aspectRatio: '9:16',
      compiledPrompt: 'secret',
      multiPrompts: [{ prompt: 'secret' }],
      promptMode: 'element-mentions-v1',
      negativePrompt: 'secret',
      klingO3Prompt: 'secret',
      sound: false,
      unset: undefined,
    })).toEqual({ model: 'kling-3.0-video', aspectRatio: '9:16', sound: false });
    expect(withoutPromptSettings(null)).toEqual({});
    expect(withoutPromptSettings(['not', 'settings'])).toEqual({});
  });
});
