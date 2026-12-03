import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A post shared by link ("Anyone with the link", owner 2026-12-02) is reached by naming the post:
 * the remix gate (`resolveRemixAccess` in `remix-access.ts`) opens one only to a caller that says
 * which post it came from. One caller asks the other way, `linkOnlyAccess: 'purchase'`, which
 * reaches the post by its creation's id alone: the import of a bought recipe's copies
 * (`generation-reference-copy-import.ts`), which goes on to read the viewer's purchase and hands
 * over nothing without it.
 *
 * Until this test that was kept by a comment. It pins which files may name the option at all,
 * that one of them passes `'purchase'`, once, and that it still reads the purchase before it
 * answers "entitled". What each read does is its own suite's (`remix-access.test.ts`,
 * `generation-reference-copy-import.test.ts`).
 */

const SRC = path.join(process.cwd(), 'src');
const GATE = 'lib/remix-access.ts';
const PURCHASE_CALLER = 'lib/generation-reference-copy-import.ts';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === '__tests__' || name === 'node_modules') return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

/** `linkOnlyAccess` given the value `'purchase'`, as a property or an assignment, in any quotes. */
const PASSES_PURCHASE = /linkOnlyAccess\s*[:=]\s*(['"`])purchase\1/g;

describe('reaching a link-only post by a purchase', () => {
  const sources = new Map(
    sourceFiles(SRC).map((file) => [path.relative(SRC, file), readFileSync(file, 'utf8')] as const),
  );

  // A file that names the option could pass it a variable holding 'purchase', which no scan for
  // the literal sees: so the option itself is kept to the gate and its one such caller. A start
  // or an import that needs a link-only post names the post (`sourcePostId`, `requestedPostId`).
  it('only the gate and the recipe-copy import name the option', () => {
    const naming = [...sources].filter(([, source]) => source.includes('linkOnlyAccess')).map(([file]) => file);

    expect(naming.sort()).toEqual([PURCHASE_CALLER, GATE].sort());
  });

  it('only the recipe-copy import passes it, once', () => {
    const passing = [...sources]
      .map(([file, source]) => [file, [...source.matchAll(PASSES_PURCHASE)].length] as const)
      .filter(([, count]) => count > 0);

    expect(passing).toEqual([[PURCHASE_CALLER, 1]]);
  });

  it('the gate opens a link-only post by its post id unless it is told otherwise', () => {
    const gate = sources.get(GATE) ?? '';

    expect(gate).toMatch(/linkOnlyAccess = 'post-id',/);
    expect(gate).not.toMatch(/linkOnlyAccess = 'purchase'/);
  });

  // The purchase is the key there, so the answer that hands the copies over has to come from the
  // read of it: `loadGenerationRecipeReferenceCopies` answers none to a viewer with no purchase.
  it('the recipe-copy import reads the purchase before it answers that the copies are the viewer’s', () => {
    const caller = sources.get(PURCHASE_CALLER) ?? '';
    const start = caller.indexOf('async function readRecipeCopyAccess(');
    const end = caller.indexOf('\n}\n', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = caller.slice(start, end);

    const gateCall = body.search(PASSES_PURCHASE);
    const purchaseRead = body.indexOf('loadGenerationRecipeReferenceCopies)({');
    const entitled = [...body.matchAll(/outcome: 'entitled'[^\n]*/g)];

    // The option is passed inside this function and nowhere else in the file.
    expect(gateCall).toBeGreaterThan(-1);
    expect(purchaseRead).toBeGreaterThan(gateCall);
    // One way to "entitled", after the purchase read and made of what it answered.
    expect(entitled).toHaveLength(1);
    expect(entitled[0].index).toBeGreaterThan(purchaseRead);
    expect(entitled[0][0]).toContain('copies');
    // The read is asked for this viewer and this creation.
    const readCall = body.slice(purchaseRead, entitled[0].index);
    expect(readCall).toMatch(/\bviewerUserId,/);
    expect(readCall).toMatch(/generationId: generation\.id,/);
  });
});
