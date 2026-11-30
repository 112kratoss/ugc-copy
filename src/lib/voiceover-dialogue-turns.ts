/**
 * A dialogue voiceover's turns as the start bills and sends them: each turn's text and voice
 * trimmed, and a turn missing either left out. Browser-safe, so the canvas prices a dialogue
 * step by the same turns the start charges for (`startVoiceoverGeneration` in
 * generation-services.ts and the audio quote, `workflow-audio-step-quote.ts`).
 */
export interface VoiceoverDialogueTurn {
  text: string;
  voice: string;
}

export function normalizeVoiceoverDialogueTurns(
  dialogueTurns: ReadonlyArray<Partial<VoiceoverDialogueTurn>> | undefined,
): VoiceoverDialogueTurn[] {
  return (dialogueTurns || [])
    .map((turn) => ({
      text: typeof turn?.text === 'string' ? turn.text.trim() : '',
      voice: typeof turn?.voice === 'string' ? turn.voice.trim() : '',
    }))
    .filter((turn) => turn.text && turn.voice);
}
