import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Whether Node runs the module at `moduleUrl` (the caller's `import.meta.url`) as its program,
 * which is when a script under `scripts/` runs its command line. Node gives a module its real path,
 * and the path it was started by can pass through a link (a checkout under a linked folder, as
 * macOS's /tmp is), so the two are compared as real paths. Compared as given, a check started
 * through a link checked nothing and ended 0. Anything that cannot be resolved reads as imported.
 *
 * @param {string} moduleUrl
 */
export function startedAsProgram(moduleUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}
