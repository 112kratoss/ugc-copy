import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Whether Node runs the module at `moduleUrl` (the caller's `import.meta.url`) as its program,
 * which is when a script under `scripts/` or `.github/scripts/` runs its command line. Node gives a
 * module its real path, and the path it was started by can pass through a link (a checkout under a
 * linked folder, as macOS's /tmp is), so the two are compared as real paths. Compared as given, a
 * check started through a link checked nothing and ended 0.
 *
 * `tsx` also starts a script named without its extension, and leaves the name as typed. There is
 * no such file, so the name is tried once more with the module's own extension: without that, such
 * a start ran nothing and ended 0 as well. The second try says yes only to the module that was
 * named, so nothing a program imports is read as started
 * (`src/__tests__/script-started-as-program.test.ts`). Anything else that cannot be resolved reads
 * as imported.
 *
 * @param {string} moduleUrl
 */
export function startedAsProgram(moduleUrl) {
  if (!process.argv[1]) return false;
  let modulePath;
  try {
    modulePath = fs.realpathSync(fileURLToPath(moduleUrl));
    return fs.realpathSync(process.argv[1]) === modulePath;
  } catch {
    if (!modulePath) return false;
  }
  try {
    return fs.realpathSync(process.argv[1] + path.extname(modulePath)) === modulePath;
  } catch {
    return false;
  }
}
