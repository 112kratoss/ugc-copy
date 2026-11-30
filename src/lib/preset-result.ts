/**
 * A preset result is a creation a one-tap template's run made: it records the
 * template version it ran (`generations.preset_version_id`, written by
 * `start_generation` from the preset scope, never from a request). Its row
 * holds no prompt (`generation-preset-scope.ts`), so there is nothing secret
 * for a read to give out; what a read must still not do is offer it as a
 * recipe. Nobody remixes it (`remix-access.ts`): the template is its remix.
 */
export type PresetRunLink = {
  preset_version_id?: string | null;
};

export function isPresetResultGeneration(generation: PresetRunLink | null | undefined): boolean {
  return Boolean(generation?.preset_version_id);
}
