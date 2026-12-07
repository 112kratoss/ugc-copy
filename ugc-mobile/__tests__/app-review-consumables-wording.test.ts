import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const mobileRoot = path.resolve(__dirname, '..');

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const absolutePath = path.join(root, entry);
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) files.push(...sourceFiles(absolutePath));
    else if (/\.[jt]sx?$/.test(entry)) files.push(absolutePath);
  }
  return files;
}

const files = ['app', 'components', 'lib'].flatMap((root) => sourceFiles(path.join(mobileRoot, root)));

/**
 * App Review guideline 3.1.1: consumable In-App Purchases cannot be restored
 * through the store. Every product the app sells is a consumable credit pack,
 * and on 2026-12-07 Apple rejected 0.1.11 (65) for a pricing-screen button that
 * offered to restore purchases, although it only asked the server to look for a
 * charged pack whose credits never landed. That button is now "Check for
 * missing credits". Credits live on the account, so signing in is what brings
 * them to another device.
 *
 * So no text a person can read puts a restore beside a purchase, a credit or a
 * pack, in either order and up to three words apart: "Restore purchases",
 * "Restore App Store purchases", "Purchases, restores, and…", "Purchases
 * restored". Read are string and template literals, string concatenations and
 * JSX text, a JSX element's text read whole so a line break or a `{count}`
 * inside it hides nothing. Comments and identifiers are not read: the server
 * operation behind the check is still called restore in code
 * (`restoreMobilePurchases`, `POST /api/mobile/commerce/restore`), and a
 * comment may name it. Should the store ever sell a non-consumable or a
 * subscription, a real restore becomes required, and this test is where that
 * decision is made.
 */
const RESTORE = String.raw`\brestor(?:e|es|ed|ing)\b`;
const BOUGHT = String.raw`\b(?:purchas(?:e|es|ed|ing)|credits?|packs?)\b`;
/** Words joined as prose, a template (`${storeLabel}`, `{count}`) or a concatenation joins them. */
const SEPARATOR = String.raw`[\s,'’"\`\${}+-]+`;
const GAP = String.raw`(?:${SEPARATOR}[\w.]+){0,3}?${SEPARATOR}`;
const RESTORE_OFFERS = [
  new RegExp(`${RESTORE}${GAP}${BOUGHT}`, 'i'),
  new RegExp(`${BOUGHT}${GAP}${RESTORE}`, 'i'),
];

function scriptKind(fileName: string) {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (fileName.endsWith('.js')) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function isPlus(node: ts.Node): node is ts.BinaryExpression {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
}

/** A JSX element's text as it reads: its expressions as `{…}`, a nested element as a break. */
function jsxChildrenText(children: ts.NodeArray<ts.JsxChild>) {
  return children
    .map((child) => {
      if (ts.isJsxText(child)) return child.text;
      if (ts.isJsxExpression(child)) return `{${child.expression?.getText() ?? ''}}`;
      return '\n';
    })
    .join('');
}

/** Every piece of text in a source file that a person could read, with the line it starts on. */
function readableTexts(source: string, fileName: string) {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind(fileName));
  const texts: Array<{ line: number; text: string }> = [];
  const add = (node: ts.Node, text: string) => {
    texts.push({ line: sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
  };
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node)) add(node, node.getText());
    // JSX text is read through its element, whole, never piece by piece.
    else if (ts.isJsxElement(node) || ts.isJsxFragment(node)) add(node, jsxChildrenText(node.children));
    if (isPlus(node) && !isPlus(node.parent)) add(node, node.getText());
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return texts;
}

function restoreOffers(source: string, fileName = 'probe.tsx') {
  const hits = new Set<string>();
  for (const { line, text } of readableTexts(source, fileName)) {
    for (const pattern of RESTORE_OFFERS) {
      const match = text.match(pattern);
      if (match) hits.add(`${line}: ${match[0].replace(/\s+/g, ' ').trim()}`);
    }
  }
  return [...hits];
}

describe('App Review 3.1.1 — consumables are never offered a restore', () => {
  it('flags the wording Apple rejected and its variants', () => {
    expect(restoreOffers("const a = <SecondaryButton label={'Restore purchases'} />;")).toEqual(['1: Restore purchases']);
    expect(restoreOffers("const a = { title: 'Purchases restored' };")).toEqual(['1: Purchases restored']);
    expect(restoreOffers('const a = { body: "Tap to restore your purchases." };')).toEqual(['1: restore your purchases']);
    expect(restoreOffers("const a = { label: 'Restoring in-app purchase' };")).toEqual(['1: Restoring in-app purchase']);
    expect(restoreOffers("const a = 'Restore App Store purchases';")).toEqual(['1: Restore App Store purchases']);
    expect(restoreOffers("const a = 'Restore credits';")).toEqual(['1: Restore credits']);
  });

  it('flags a restore however the text is put together', () => {
    // The Settings rows that named restores among purchase alerts until 2026-12-07.
    expect(restoreOffers("const a = { body: 'Purchases, restores, and resource access.' };"))
      .toEqual(['1: Purchases, restores']);
    expect(restoreOffers('const a = `Restore ${storeLabel} purchases`;')).toEqual(['1: Restore ${storeLabel} purchases']);
    expect(restoreOffers("const a = 'Restore ' + storeLabel + ' purchases';")).toEqual(["1: Restore ' + storeLabel + ' purchases"]);
    expect(restoreOffers('const a = <Text>Restore {count} purchases</Text>;')).toEqual(['1: Restore {count} purchases']);
    expect(restoreOffers(['const a = (', '  <Text>', '    Restore your', '    purchases', '  </Text>', ');'].join('\n')))
      .toEqual(['2: Restore your purchases']);
  });

  it('reads the check, the internal names and comments as fine', () => {
    expect(restoreOffers("const a = <SecondaryButton label={'Check for missing credits'} />;")).toEqual([]);
    expect(restoreOffers('const restore = await api.restoreMobilePurchases();')).toEqual([]);
    expect(restoreOffers("request('/api/mobile/commerce/restore', { method: 'POST' });")).toEqual([]);
    expect(restoreOffers('const restorePurchases = async () => {};')).toEqual([]);
    expect(restoreOffers('const credits = restore.credits;')).toEqual([]);
    expect(restoreOffers('// Credit purchases this restore settled for the first time.\nconst a = 1;')).toEqual([]);
    expect(restoreOffers("const a = { title: 'Draft restored', body: 'Purchase history refreshed' };")).toEqual([]);
  });

  it('finds the pricing and Settings screens among the files it reads', () => {
    expect(files.some((file) => file.endsWith(path.join('app', '(tabs)', 'pricing.tsx')))).toBe(true);
    expect(files.some((file) => file.endsWith(path.join('app', '(tabs)', 'studio.tsx')))).toBe(true);
  });

  it('keeps every screen, component and module free of a purchase restore', () => {
    const offenders = files.flatMap((file) => restoreOffers(readFileSync(file, 'utf8'), file)
      .map((hit) => `${path.relative(mobileRoot, file)}:${hit}`));
    expect(offenders).toEqual([]);
  });
});
