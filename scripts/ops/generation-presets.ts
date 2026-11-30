/**
 * One-tap templates (presets): author, stage, publish and roll back
 * (docs/plans/one-tap-templates-plan-2026-11-30.md, section 3).
 *
 *   npm run ops:presets -- validate --manifest <file>
 *   npm run ops:presets -- diff     --manifest <file>
 *   npm run ops:presets -- stage    --manifest <file> [--tester @handle] [--apply]
 *   npm run ops:presets -- list
 *   npm run ops:presets -- show     --slug <slug>
 *   npm run ops:presets -- publish  --slug <slug> --version <n> --expected-live <m|none> [--apply]
 *   npm run ops:presets -- rollback --slug <slug> --version <n> --expected-live <m> [--apply]
 *   npm run ops:presets -- set      --slug <slug> [--web on|off] [--mobile on|off] [--sort <n>] [--apply]
 *   npm run ops:presets -- disable  --slug <slug> --reason "<text>" [--apply]
 *   npm run ops:presets -- enable   --slug <slug> [--apply]
 *   npm run ops:presets -- testers  --slug <slug> [--add @handle] [--remove @handle] [--apply]
 *
 * Read-only unless `--apply`. Manifests hold the hidden prompt, so they are
 * never committed (the repo is public): keep them in the non-git
 * `UGC copy/presets/` folder. `config/generation-presets/example.json` shows
 * the shape. The service role key comes from `.env.local`; nothing printed
 * here carries a secret, and the prompt is printed only as its length.
 */

import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import {
  buildGenerationModelCatalog,
  type CatalogPlatform,
} from '../../src/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '../../src/lib/generation-model-runtime';
import {
  parsePresetManifest,
  presetManifestHash,
  PRESET_MEDIA_BUCKET,
  readPresetVersionRow,
  type PresetManifest,
  type PresetManifestMedia,
  type PresetStoredMedia,
} from '../../src/lib/generation-preset-manifest';
import {
  PRESET_ROW_COLUMNS,
  PRESET_VERSION_COLUMNS,
  readPresetRow,
  type PresetRow,
} from '../../src/lib/generation-preset-store';
import {
  validatePresetManifest,
  validatePresetVersion,
  type PresetValidationCatalog,
} from '../../src/lib/generation-preset-validation';
import { loadActiveCatalog } from './generation-model-catalog';
import { presetReleaseCheck, presetValidationCatalogFromRelease } from './generation-preset-release-catalog';

type Output = { log: (line: string) => void };
type Flags = Map<string, string | true>;

const USAGE = `One-tap templates (presets). Read-only unless --apply.

  validate --manifest <file>
  diff     --manifest <file>
  stage    --manifest <file> [--tester @handle] [--apply]
  list
  show     --slug <slug>
  publish  --slug <slug> --version <n> --expected-live <m|none> [--apply]
  rollback --slug <slug> --version <n> --expected-live <m> [--apply]
  set      --slug <slug> [--web on|off] [--mobile on|off] [--sort <n>] [--apply]
  disable  --slug <slug> --reason "<text>" [--apply]
  enable   --slug <slug> [--apply]
  testers  --slug <slug> [--add @handle] [--remove @handle] [--apply]`;

const MEDIA_TYPES: Record<string, { kind: 'image' | 'video'; contentType: string }> = {
  '.jpg': { kind: 'image', contentType: 'image/jpeg' },
  '.jpeg': { kind: 'image', contentType: 'image/jpeg' },
  '.png': { kind: 'image', contentType: 'image/png' },
  '.webp': { kind: 'image', contentType: 'image/webp' },
  '.mp4': { kind: 'video', contentType: 'video/mp4' },
};
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

function parseArguments(args: string[]): { command: string | null; flags: Flags } {
  const [command = null, ...rest] = args;
  const flags: Flags = new Map();
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) throw new Error(`Unexpected argument: ${token}`);
    const next = rest[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(token, next);
      index += 1;
    } else {
      flags.set(token, true);
    }
  }
  return { command, flags };
}

function requireFlag(flags: Flags, name: string): string {
  const value = flags.get(name);
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required.`);
  return value.trim();
}

function requireWholeNumber(flags: Flags, name: string): number {
  const value = Number(requireFlag(flags, name));
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a whole number of 1 or more.`);
  return value;
}

function createAdminClient(environment: NodeJS.ProcessEnv): SupabaseClient {
  const url = environment.SUPABASE_URL || environment.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = environment.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
}

function codeValidationCatalog(platform: CatalogPlatform): PresetValidationCatalog {
  return {
    catalog: buildGenerationModelCatalog({ platform, schemaVersion: 2 }),
    operations: new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry])),
  };
}

async function readManifest(file: string): Promise<{ manifest: PresetManifest; directory: string }> {
  const resolved = path.resolve(file);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(resolved, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${resolved}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = parsePresetManifest(raw);
  if (!parsed.manifest) throw new Error(`The manifest is not valid:\n- ${parsed.issues.join('\n- ')}`);
  return { manifest: parsed.manifest, directory: path.dirname(resolved) };
}

async function checkMediaFiles(manifest: PresetManifest, directory: string): Promise<string[]> {
  const issues: string[] = [];
  const files = [
    ...manifest.demo.before.flatMap((media) => [media.file, media.poster]),
    manifest.demo.after?.file,
    manifest.demo.after?.poster,
  ].filter((file): file is string => typeof file === 'string');
  for (const file of files) {
    const type = MEDIA_TYPES[path.extname(file).toLowerCase()];
    if (!type) {
      issues.push(`${file}: use a .jpg, .png, .webp or .mp4 file.`);
      continue;
    }
    try {
      const info = await stat(path.resolve(directory, file));
      if (info.size > MAX_MEDIA_BYTES) issues.push(`${file}: larger than 50 MB.`);
    } catch {
      issues.push(`${file}: not found next to the manifest.`);
    }
  }
  return issues;
}

async function validate(manifest: PresetManifest, directory: string, client: SupabaseClient | null) {
  const active = client ? await loadActiveCatalog(client) : null;
  const catalogs = {
    web: active ? presetValidationCatalogFromRelease(active, 'web') : codeValidationCatalog('web'),
    mobile: active ? presetValidationCatalogFromRelease(active, 'mobile') : codeValidationCatalog('mobile'),
  };
  const result = validatePresetManifest(manifest, catalogs);
  const mediaIssues = await checkMediaFiles(manifest, directory);
  return {
    revision: active?.revision ?? null,
    source: active ? 'live release' : 'code catalog',
    issues: [...result.issues, ...mediaIssues],
    prices: result.prices,
  };
}

function summarizeManifest(manifest: PresetManifest) {
  return {
    slug: manifest.slug,
    name: manifest.name,
    model: `${manifest.model.kind}:${manifest.model.id}`,
    settings: manifest.settings,
    promptCharacters: manifest.prompt.length,
    boxes: manifest.boxes.map((box) => `${box.key} (${box.kind} → ${box.slot}${box.handle ? ` ${box.handle}` : ''})`),
    rules: manifest.rules,
    availability: manifest.availability,
    hash: presetManifestHash(manifest),
  };
}

async function newestVersion(client: SupabaseClient, presetId: string) {
  const { data, error } = await client
    .from('generation_preset_versions')
    .select(PRESET_VERSION_COLUMNS)
    .eq('preset_id', presetId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as Record<string, unknown> | null;
}

async function versionByNumber(client: SupabaseClient, presetId: string, version: number) {
  const { data, error } = await client
    .from('generation_preset_versions')
    .select('id, version')
    .eq('preset_id', presetId)
    .eq('version', version)
    .maybeSingle();
  if (error) throw error;
  return data as { id: string; version: number } | null;
}

async function liveVersionNumber(client: SupabaseClient, preset: PresetRow): Promise<number | null> {
  if (!preset.live_version_id) return null;
  const { data, error } = await client
    .from('generation_preset_versions')
    .select('version')
    .eq('id', preset.live_version_id)
    .maybeSingle();
  if (error) throw error;
  return (data as { version: number } | null)?.version ?? null;
}

/**
 * A stored version held to the active release on the platforms its preset is offered on, before it
 * goes live (publish, rollback, enable): a release since it was staged may have dropped its model, a
 * setting value or a slot, and a template put live on it would offer a run every start refuses.
 */
async function storedVersionIssues(client: SupabaseClient, preset: PresetRow, versionId: string) {
  const { data, error } = await client
    .from('generation_preset_versions')
    .select(PRESET_VERSION_COLUMNS)
    .eq('id', versionId)
    .maybeSingle();
  if (error) throw error;
  const version = data ? readPresetVersionRow(data as Record<string, unknown>, preset.slug) : null;
  const release = presetReleaseCheck(await loadActiveCatalog(client));
  if (!version) return { revision: release.revision, issues: ['The stored version no longer reads back.'] };
  const platforms = (['web', 'mobile'] as const).filter((platform) => (platform === 'web' ? preset.available_web : preset.available_mobile));
  return { revision: release.revision, issues: validatePresetVersion(version, platforms, release.catalogs).issues };
}

async function userIdForHandle(client: SupabaseClient, handle: string): Promise<string> {
  const username = handle.replace(/^@/, '').trim().toLowerCase();
  const { data, error } = await client.from('profiles').select('id').eq('username', username).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`No account has the handle @${username}.`);
  return (data as { id: string }).id;
}

async function uploadMedia(
  client: SupabaseClient,
  directory: string,
  folder: string,
  name: string,
  media: PresetManifestMedia,
): Promise<PresetStoredMedia> {
  const upload = async (file: string, objectName: string) => {
    const extension = path.extname(file).toLowerCase();
    const type = MEDIA_TYPES[extension];
    const objectPath = `${folder}/${objectName}${extension === '.jpeg' ? '.jpg' : extension}`;
    const bytes = await readFile(path.resolve(directory, file));
    // A Blob, never a Buffer: supabase-js stringifies a Buffer (AGENTS.md).
    const { error } = await client.storage.from(PRESET_MEDIA_BUCKET).upload(objectPath, new Blob([new Uint8Array(bytes)], { type: type.contentType }), {
      contentType: type.contentType,
      cacheControl: '31536000',
      upsert: false,
    });
    if (error) throw new Error(`Uploading ${file} failed: ${error.message}`);
    return { objectPath, kind: type.kind };
  };
  const main = await upload(media.file, name);
  const poster = media.poster ? await upload(media.poster, `${name}-poster`) : null;
  return { kind: main.kind, path: main.objectPath, posterPath: poster?.objectPath ?? null };
}

function print(output: Output, value: unknown) {
  output.log(JSON.stringify(value, null, 2));
}

async function loadPreset(client: SupabaseClient, flags: Flags): Promise<PresetRow> {
  const slug = requireFlag(flags, '--slug');
  const preset = await readPresetRow(client, slug);
  if (!preset) throw new Error(`No preset has the slug ${slug}.`);
  return preset;
}

async function updatePreset(client: SupabaseClient, preset: PresetRow, patch: Record<string, unknown>) {
  const { data, error } = await client
    .from('generation_presets')
    .update(patch)
    .eq('id', preset.id)
    .select(PRESET_ROW_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function runGenerationPresetsCli(
  args: string[],
  environment: NodeJS.ProcessEnv = process.env,
  output: Output = { log: console.log },
): Promise<void> {
  const { command, flags } = parseArguments(args);
  if (!command || command === 'help' || flags.has('--help')) {
    output.log(USAGE);
    return;
  }
  const apply = flags.get('--apply') === true;

  if (command === 'validate') {
    const { manifest, directory } = await readManifest(requireFlag(flags, '--manifest'));
    const hasService = Boolean(environment.SUPABASE_SERVICE_ROLE_KEY);
    const result = await validate(manifest, directory, hasService ? createAdminClient(environment) : null);
    print(output, { operation: 'validate', ...summarizeManifest(manifest), ...result, status: result.issues.length ? 'invalid' : 'valid' });
    if (result.issues.length) process.exitCode = 1;
    return;
  }

  const client = createAdminClient(environment);

  if (command === 'list') {
    const { data, error } = await client.from('generation_presets').select(PRESET_ROW_COLUMNS).order('sort_order').order('slug');
    if (error) throw error;
    print(output, { operation: 'list', presets: data });
    return;
  }

  if (command === 'show') {
    const preset = await loadPreset(client, flags);
    const { data, error } = await client
      .from('generation_preset_versions')
      .select('id, version, name, model_kind, model_id, manifest_hash, verified_catalog_revision, created_at')
      .eq('preset_id', preset.id)
      .order('version', { ascending: false });
    if (error) throw error;
    print(output, { operation: 'show', preset, liveVersion: await liveVersionNumber(client, preset), versions: data });
    return;
  }

  if (command === 'diff' || command === 'stage') {
    const { manifest, directory } = await readManifest(requireFlag(flags, '--manifest'));
    const result = await validate(manifest, directory, client);
    if (result.issues.length) {
      print(output, { operation: command, status: 'invalid', issues: result.issues });
      process.exitCode = 1;
      return;
    }
    const hash = presetManifestHash(manifest);
    const preset = await readPresetRow(client, manifest.slug);
    const newest = preset ? await newestVersion(client, preset.id) : null;
    const unchanged = newest?.manifest_hash === hash;
    const nextVersion = typeof newest?.version === 'number' ? newest.version + 1 : 1;
    const plan = {
      operation: command,
      ...summarizeManifest(manifest),
      revision: result.revision,
      prices: result.prices,
      preset: preset ? { status: preset.status, liveVersion: await liveVersionNumber(client, preset) } : 'new (draft)',
      newestVersion: newest?.version ?? null,
      nextVersion: unchanged ? null : nextVersion,
      status: unchanged ? 'unchanged' : apply && command === 'stage' ? 'staging' : 'dry-run',
    };
    if (command === 'diff' || unchanged || !apply) {
      print(output, plan);
      return;
    }

    // Refused when a canvas template already answers at /templates/<slug>.
    const { data: canvasTemplate, error: canvasError } = await client.from('templates').select('id').eq('slug', manifest.slug).maybeSingle();
    if (canvasError) throw canvasError;
    if (canvasTemplate) throw new Error(`A canvas template already uses the slug ${manifest.slug}.`);

    const testerHandle = flags.get('--tester');
    const testerIds = typeof testerHandle === 'string' ? [await userIdForHandle(client, testerHandle)] : [];
    let row = preset;
    if (!row) {
      const { data, error } = await client
        .from('generation_presets')
        .insert({
          slug: manifest.slug,
          status: 'draft',
          available_web: manifest.availability.web,
          available_mobile: manifest.availability.mobile,
          sort_order: manifest.sortOrder,
          tester_user_ids: testerIds,
        })
        .select(PRESET_ROW_COLUMNS)
        .single();
      if (error) throw error;
      row = data as PresetRow;
    } else if (testerIds.length && !(row.tester_user_ids ?? []).includes(testerIds[0])) {
      await updatePreset(client, row, { tester_user_ids: [...(row.tester_user_ids ?? []), testerIds[0]] });
    }

    // The version's own id names its media folder and is its row's id, so a stage that fails part
    // way (an upload, the insert, another stage taking the number) is run again into a new folder,
    // and the objects it left are unreferenced, for the orphan sweep.
    const versionId = randomUUID();
    const folder = `${manifest.slug}/${versionId}`;
    const before: PresetStoredMedia[] = [];
    for (const [index, media] of manifest.demo.before.entries()) {
      before.push(await uploadMedia(client, directory, folder, `before-${index + 1}`, media));
    }
    const after = manifest.demo.after ? await uploadMedia(client, directory, folder, 'after', manifest.demo.after) : null;

    const { data: staged, error: stageError } = await client
      .from('generation_preset_versions')
      .insert({
        id: versionId,
        preset_id: row.id,
        version: nextVersion,
        name: manifest.name,
        tagline: manifest.tagline,
        description: manifest.description,
        output_kind: manifest.output,
        boxes: manifest.boxes,
        demo: { before, after },
        model_kind: manifest.model.kind,
        model_id: manifest.model.id,
        settings: manifest.settings,
        prompt: manifest.prompt,
        rules: manifest.rules,
        manifest_hash: hash,
        verified_catalog_revision: result.revision,
      })
      .select('id, version')
      .single();
    if (stageError) throw stageError;
    print(output, { ...plan, status: 'staged', staged, testPage: `/templates/${manifest.slug}?version=${nextVersion}` });
    return;
  }

  if (command === 'publish' || command === 'rollback') {
    const preset = await loadPreset(client, flags);
    const target = await versionByNumber(client, preset.id, requireWholeNumber(flags, '--version'));
    if (!target) throw new Error('No such version.');
    const expectedFlag = requireFlag(flags, '--expected-live');
    const live = await liveVersionNumber(client, preset);
    const expected = expectedFlag === 'none' ? null : Number(expectedFlag);
    if (live !== expected) throw new Error(`The live version is ${live ?? 'none'}, not ${expectedFlag}.`);
    if (command === 'rollback' && live === null) throw new Error('Nothing is live to roll back from; publish instead.');
    const check = await storedVersionIssues(client, preset, target.id);
    const plan = {
      operation: command,
      slug: preset.slug,
      from: live,
      to: target.version,
      revision: check.revision,
      issues: check.issues,
      status: check.issues.length > 0 ? 'invalid' : apply ? 'applied' : 'dry-run',
    };
    if (check.issues.length > 0) {
      print(output, plan);
      process.exitCode = 1;
      return;
    }
    if (!apply) {
      print(output, plan);
      return;
    }
    // One statement, guarded by the live version read above: a publish that raced another changes nothing.
    let query = client
      .from('generation_presets')
      .update({ live_version_id: target.id, status: 'live', disabled_reason: null })
      .eq('id', preset.id);
    query = preset.live_version_id ? query.eq('live_version_id', preset.live_version_id) : query.is('live_version_id', null);
    const { data, error } = await query.select('id');
    if (error) throw error;
    if (!data || data.length !== 1) throw new Error('The live version changed while this ran; nothing was published.');
    print(output, plan);
    return;
  }

  if (command === 'set') {
    const preset = await loadPreset(client, flags);
    const patch: Record<string, unknown> = {};
    const onOff = (name: string) => {
      const value = flags.get(name);
      if (value === undefined) return undefined;
      if (value !== 'on' && value !== 'off') throw new Error(`${name} must be on or off.`);
      return value === 'on';
    };
    const web = onOff('--web');
    const mobile = onOff('--mobile');
    if (web !== undefined) patch.available_web = web;
    if (mobile !== undefined) patch.available_mobile = mobile;
    if (flags.has('--sort')) {
      const sort = Number(requireFlag(flags, '--sort'));
      if (!Number.isSafeInteger(sort)) throw new Error('--sort must be a whole number.');
      patch.sort_order = sort;
    }
    if (Object.keys(patch).length === 0) throw new Error('Nothing to set.');
    // A live template offered on a platform it was not offered on is held to that platform's
    // catalog first, as publish and enable hold it (#988's recheck).
    if (preset.live_version_id && ((web === true && !preset.available_web) || (mobile === true && !preset.available_mobile))) {
      const check = await storedVersionIssues(client, { ...preset, ...patch } as PresetRow, preset.live_version_id);
      if (check.issues.length > 0) {
        print(output, { operation: 'set', slug: preset.slug, patch, revision: check.revision, issues: check.issues, status: 'invalid' });
        process.exitCode = 1;
        return;
      }
    }
    print(output, { operation: 'set', slug: preset.slug, patch, status: apply ? 'applied' : 'dry-run', preset: apply ? await updatePreset(client, preset, patch) : preset });
    return;
  }

  if (command === 'disable' || command === 'enable') {
    const preset = await loadPreset(client, flags);
    const patch = command === 'disable'
      ? { status: 'disabled', disabled_reason: requireFlag(flags, '--reason') }
      : { status: preset.live_version_id ? 'live' : 'draft', disabled_reason: null };
    if (command === 'enable' && preset.live_version_id) {
      // A template a catalog release disabled goes live again only on a version that holds now.
      const check = await storedVersionIssues(client, preset, preset.live_version_id);
      if (check.issues.length > 0) {
        print(output, { operation: command, slug: preset.slug, revision: check.revision, issues: check.issues, status: 'invalid' });
        process.exitCode = 1;
        return;
      }
    }
    print(output, { operation: command, slug: preset.slug, patch, status: apply ? 'applied' : 'dry-run', preset: apply ? await updatePreset(client, preset, patch) : preset });
    return;
  }

  if (command === 'testers') {
    const preset = await loadPreset(client, flags);
    const testers = new Set(preset.tester_user_ids ?? []);
    const add = flags.get('--add');
    const remove = flags.get('--remove');
    if (typeof add === 'string') testers.add(await userIdForHandle(client, add));
    if (typeof remove === 'string') testers.delete(await userIdForHandle(client, remove));
    const patch = { tester_user_ids: [...testers] };
    print(output, { operation: 'testers', slug: preset.slug, testerCount: testers.size, status: apply ? 'applied' : 'dry-run', preset: apply ? await updatePreset(client, preset, patch) : preset });
    return;
  }

  throw new Error(`Unknown command: ${command}\n\n${USAGE}`);
}

const isMain = process.argv[1]
  ? import.meta.url === pathToFileURL(process.argv[1]).href
  : false;

if (isMain) {
  runGenerationPresetsCli(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
