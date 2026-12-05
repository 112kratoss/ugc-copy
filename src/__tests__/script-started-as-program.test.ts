import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const helper = path.join(repoRoot, 'scripts', 'lib', 'started-as-program.mjs');

const scratch: string[] = [];
function scratchDir() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'started-as-program-'));
  scratch.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function start(file: string, cwd: string) {
  return spawnSync(process.execPath, [file], { cwd, encoding: 'utf8' });
}

/** Nothing of the shell's environment but PATH: no token, secret or address a gate could act on. */
function bareEnv(extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { PATH: process.env.PATH ?? '', ...extra };
  return env as NodeJS.ProcessEnv;
}

const tsx = path.join(repoRoot, 'node_modules', '.bin', 'tsx');

/**
 * Starts one of the release's gates with nothing of the shell's but PATH, and with `fetch` replaced
 * before the gate loads, so no start here can reach a database or the site whatever the gate does.
 */
function startGate(file: string, cwd: string, fetchBody: string, env: Record<string, string> = {}) {
  const preload = path.join(cwd, 'fetch-stand-in.mjs');
  fs.writeFileSync(preload, `globalThis.fetch = async () => { ${fetchBody} };\n`);
  return spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, file], {
    cwd,
    encoding: 'utf8',
    env: bareEnv(env),
  });
}

const noNetwork = "throw new Error('this test reaches no network');";
const githubScripts = path.join(repoRoot, '.github', 'scripts');

/** A gate by its own real path (as `scripts/certification/apply-migrations.mjs` starts the migrator), through a linked file and through a linked folder. */
function gateStarts(name: string, work: string) {
  fs.symlinkSync(path.join(githubScripts, name), path.join(work, name));
  fs.symlinkSync(githubScripts, path.join(work, 'gates'), 'dir');
  return [fs.realpathSync(path.join(githubScripts, name)), path.join(work, name), path.join(work, 'gates', name)];
}

/** Every script file under `directory`, as paths from the repository root. */
function scriptFiles(directory: string): string[] {
  return fs.readdirSync(path.join(repoRoot, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : scriptFiles(relative);
    return /\.(mjs|cjs|js|ts)$/.test(entry.name) ? [relative] : [];
  });
}

// A script that is also imported (by its tests, by another script) runs its command line only when
// it is the program Node was started with. Node gives a module its real path, and the path it was
// started by can pass through a link (a checkout under a linked folder, as macOS's /tmp is), so
// told by comparing the two as given, a script started through a link ran nothing and ended 0: for
// a check, a pass. Twenty-two scripts here told it that way until 2026-12-05, the release's two
// gates in `.github/scripts` with them, and six of the app's
// (`ugc-mobile/__tests__/production-release-readiness.test.ts` holds those).
describe('scripts: started as the program', () => {
  it('says yes by its own path, through a linked file and through a linked folder, and no when imported', () => {
    const work = scratchDir();
    const tools = path.join(work, 'tools');
    const links = path.join(work, 'links');
    fs.mkdirSync(tools);
    fs.mkdirSync(links);
    const tool = path.join(tools, 'tool.mjs');
    fs.writeFileSync(tool, [
      `import { startedAsProgram } from ${JSON.stringify(pathToFileURL(helper).href)};`,
      'process.stdout.write(`tool:${startedAsProgram(import.meta.url)}\\n`);',
      '',
    ].join('\n'));
    const importer = path.join(work, 'importer.mjs');
    fs.writeFileSync(importer, "await import('./tools/tool.mjs');\n");
    fs.symlinkSync(tool, path.join(links, 'tool.mjs'));
    fs.symlinkSync(tools, path.join(links, 'tools'), 'dir');
    fs.symlinkSync(importer, path.join(work, 'linked-importer.mjs'));

    for (const started of [tool, path.join(links, 'tool.mjs'), path.join(links, 'tools', 'tool.mjs')]) {
      expect(start(started, work).stdout, started).toBe('tool:true\n');
    }
    for (const started of [importer, path.join(work, 'linked-importer.mjs')]) {
      expect(start(started, work).stdout, started).toBe('tool:false\n');
    }
  });

  // One of the checks, on input it must refuse: a folder with no build in it. A run ends 1 naming
  // the manifest it could not read; a skip ends 0 with nothing said.
  it('runs a build check that is started through a link', () => {
    const work = scratchDir();
    const script = path.join(repoRoot, 'scripts', 'build', 'check-isr-pages.mjs');
    fs.symlinkSync(script, path.join(work, 'check-isr-pages.mjs'));
    fs.symlinkSync(path.dirname(script), path.join(work, 'build'), 'dir');

    for (const started of [script, path.join(work, 'check-isr-pages.mjs'), path.join(work, 'build', 'check-isr-pages.mjs')]) {
      const run = start(started, work);
      expect(run.status, started).toBe(1);
      expect(run.stderr, started).toContain('prerender-manifest.json');
    }
  });

  // `tsx` starts a script named without its extension, and leaves the name as typed: there is no
  // such file, so it is tried again with the script's own extension. Until 2026-12-05 that start
  // ran nothing and ended 0.
  it('says yes to a script tsx starts by its name without the extension, and no to what that script imports', () => {
    const work = scratchDir();
    const tools = path.join(work, 'tools');
    const links = path.join(work, 'links');
    fs.mkdirSync(tools);
    fs.mkdirSync(links);
    fs.writeFileSync(path.join(tools, 'tool.ts'), [
      `import { startedAsProgram } from ${JSON.stringify(helper)};`,
      'process.stdout.write(`tool:${startedAsProgram(import.meta.url)}\\n`);',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(work, 'importer.ts'), "import './tools/tool';\n");
    fs.symlinkSync(path.join(tools, 'tool.ts'), path.join(links, 'tool.ts'));
    fs.symlinkSync(tools, path.join(links, 'tools'), 'dir');
    const run = (started: string) => spawnSync(tsx, [started], { cwd: work, encoding: 'utf8' });

    for (const started of ['tools/tool', path.join(tools, 'tool'), path.join(links, 'tool'), path.join(links, 'tools', 'tool'), 'tools/tool.ts']) {
      expect(run(started).stdout, started).toBe('tool:true\n');
    }
    for (const started of ['importer', 'importer.ts']) {
      expect(run(started).stdout, started).toBe('tool:false\n');
    }
  }, 60_000);

  // What keeps that second try from reading an import as a start. It can say yes only when the path
  // Node was started by does not exist and, with the asking script's extension, is the asking
  // script: so only for the script that was named, unless two scripts in one folder differ by
  // their extension alone and one imports the other. And a test's worker is started by a file that
  // exists, so a script a test imports never reaches the second try.
  it('keeps the second try to the script that was named', () => {
    const stems = [...scriptFiles('scripts'), ...scriptFiles('.github/scripts')]
      .map((file) => file.replace(/\.(mjs|cjs|js|ts)$/, ''));
    expect(stems.filter((stem, index) => stems.indexOf(stem) !== index)).toEqual([]);
    expect(fs.existsSync(process.argv[1])).toBe(true);
  });

  // The release's two gates (`production-release.yml`), on input each must refuse and on input
  // each accepts. Started through a link, the migrator applied nothing and the health gate
  // verified nothing, and both ended 0.
  it('runs the release migrator when it is started through a link', () => {
    const work = scratchDir();
    fs.mkdirSync(path.join(work, 'supabase', 'migrations'), { recursive: true });
    const starts = gateStarts('apply-supabase-migrations.mjs', work);

    // As the workflow starts it: by its path from the repository root.
    const fromRoot = spawnSync(process.execPath, ['.github/scripts/apply-supabase-migrations.mjs'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: bareEnv(),
    });
    expect(fromRoot.status).toBe(1);
    expect(fromRoot.stderr).toContain('SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF are required.');

    for (const started of starts) {
      const refused = startGate(started, work, noNetwork);
      expect(refused.status, started).toBe(1);
      expect(refused.stderr, started).toContain('SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF are required.');

      // A ledger the stand-in answers as empty, and no migration file: nothing to apply.
      const current = startGate(started, work, 'return Response.json([]);', {
        SUPABASE_ACCESS_TOKEN: 'stand-in-token',
        SUPABASE_PROJECT_REF: 'standinprojectref',
      });
      expect(current.status, started).toBe(0);
      expect(current.stdout, started).toContain('Supabase migration history is already current.');
    }
  }, 60_000);

  it('runs the production health gate when it is started through a link', () => {
    const work = scratchDir();
    const starts = gateStarts('verify-production-health.mjs', work);
    const releaseSha = 'a'.repeat(40);
    const release = { PRODUCTION_BASE_URL: 'https://release.invalid', RELEASE_SHA: releaseSha, OPS_READ_SECRET: 'stand-in-secret' };

    const fromRoot = spawnSync(process.execPath, ['.github/scripts/verify-production-health.mjs'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: bareEnv(),
    });
    expect(fromRoot.status).toBe(1);
    expect(fromRoot.stderr).toContain('An exact release SHA is required');

    for (const started of starts) {
      const noRelease = startGate(started, work, noNetwork);
      expect(noRelease.status, started).toBe(1);
      expect(noRelease.stderr, started).toContain('An exact release SHA is required');

      const unhealthy = startGate(started, work, "return Response.json({ buildId: process.env.RELEASE_SHA, status: 'degraded' });", release);
      expect(unhealthy.status, started).toBe(1);
      expect(unhealthy.stderr, started).toContain('Production backend health is not ok for the released commit');

      const healthy = startGate(started, work, "return Response.json({ buildId: process.env.RELEASE_SHA, status: 'ok' });", release);
      expect(healthy.status, started).toBe(0);
      expect(healthy.stdout, started).toContain(`Protected production health verified ${releaseSha}`);
    }
  }, 60_000);

  it('runs neither gate when a program imports them', () => {
    const work = scratchDir();
    const importer = path.join(work, 'importer.mjs');
    fs.writeFileSync(importer, [
      `await import(${JSON.stringify(pathToFileURL(path.join(githubScripts, 'apply-supabase-migrations.mjs')).href)});`,
      `await import(${JSON.stringify(pathToFileURL(path.join(githubScripts, 'verify-production-health.mjs')).href)});`,
      "process.stdout.write('imported\\n');",
      '',
    ].join('\n'));
    fs.symlinkSync(importer, path.join(work, 'linked-importer.mjs'));

    for (const started of [importer, path.join(work, 'linked-importer.mjs')]) {
      const run = startGate(started, work, noNetwork);
      expect(run.status, started).toBe(0);
      expect(run.stdout, started).toBe('imported\n');
      expect(run.stderr, started).toBe('');
    }
  }, 60_000);

  // The path Node was started by is read in one shape only: resolved to its real path, or tested
  // for being there at all. `emit-generation-model-catalog-entries.ts` tells by the script's name,
  // which a link to it keeps.
  it('leaves no script comparing the path it was started by as given', () => {
    const allowed = /realpathSync\(process\.argv\[1\]( \+ path\.extname\(\w+\))?\)|^\s*if \(!process\.argv\[1\]\) return false;$|process\.argv\[1\]\?\.includes\('emit-generation-model-catalog-entries'\)/;
    const files = [...scriptFiles('scripts'), ...scriptFiles('.github/scripts')];
    expect(files.length).toBeGreaterThan(40);
    expect(files).toContain(path.join('.github', 'scripts', 'apply-supabase-migrations.mjs'));
    const offenders = files.flatMap((file) =>
      fs.readFileSync(path.join(repoRoot, file), 'utf8').split('\n')
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(({ line }) => line.includes('argv[1]') && !allowed.test(line))
        .map(({ at }) => at));
    expect(offenders).toEqual([]);
  });
});
