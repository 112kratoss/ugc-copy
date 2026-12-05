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
// a check, a pass. Twenty-two scripts here told it that way until 2026-12-05, and six of the app's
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

  // The path Node was started by is read in one shape only: resolved to its real path, or tested
  // for being there at all. `emit-generation-model-catalog-entries.ts` tells by the script's name,
  // which a link to it keeps.
  it('leaves no script comparing the path it was started by as given', () => {
    const allowed = /realpathSync\(process\.argv\[1\]\)|^\s*if \(!process\.argv\[1\]\) return false;$|process\.argv\[1\]\?\.includes\('emit-generation-model-catalog-entries'\)/;
    const files = scriptFiles('scripts');
    expect(files.length).toBeGreaterThan(40);
    const offenders = files.flatMap((file) =>
      fs.readFileSync(path.join(repoRoot, file), 'utf8').split('\n')
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(({ line }) => line.includes('argv[1]') && !allowed.test(line))
        .map(({ at }) => at));
    expect(offenders).toEqual([]);
  });
});
