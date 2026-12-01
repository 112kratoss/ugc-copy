import {
  VOICEOVER_MODELS,
  getSoundEffectCost,
  getVoiceoverCostForCharacters,
  type SoundEffectModelId,
  type VoiceoverModelId,
} from '@/lib/models';
import { normalizeVoiceoverDialogueTurns, type VoiceoverDialogueTurn } from '@/lib/voiceover-dialogue-turns';

/**
 * What an audio start charges for what it is sent, in one place: `startVoiceoverGeneration`
 * and `startSoundEffectGeneration` (generation-services.ts) charge by these, and the workflow
 * canvas's audio quote and its tests price a step by them too, so the price a canvas shows and
 * the charge cannot be counted apart.
 */

/** The length a sound effect start makes when it is given none. */
export const SOUND_EFFECT_DEFAULT_DURATION_SECONDS = 5;

/**
 * The characters a voiceover start bills: the trimmed text, or for a dialogue the trimmed text
 * of the turns that have a voice and text.
 */
export function voiceoverBilledCharacters(
  modelId: VoiceoverModelId,
  sent: { text?: string | null; dialogueTurns?: ReadonlyArray<Partial<VoiceoverDialogueTurn>> },
): number {
  return VOICEOVER_MODELS[modelId].supportsDialogue
    ? normalizeVoiceoverDialogueTurns(sent.dialogueTurns).reduce((total, turn) => total + turn.text.length, 0)
    : (sent.text?.trim() ?? '').length;
}

/** The credits a voiceover start charges for the text and turns it is sent. */
export function voiceoverStartCost(
  modelId: VoiceoverModelId,
  sent: { text?: string | null; dialogueTurns?: ReadonlyArray<Partial<VoiceoverDialogueTurn>> },
): number {
  return getVoiceoverCostForCharacters(modelId, voiceoverBilledCharacters(modelId, sent));
}

/** The credits a sound effect start charges for the length it is sent. */
export function soundEffectStartCost(
  modelId: SoundEffectModelId,
  durationSeconds: number = SOUND_EFFECT_DEFAULT_DURATION_SECONDS,
): number {
  return getSoundEffectCost(modelId, durationSeconds);
}
