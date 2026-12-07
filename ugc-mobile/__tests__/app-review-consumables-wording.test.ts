import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const mobileRoot = path.resolve(__dirname, '..');

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const absolutePath = path.join(root, entry);
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) files.push(...sourceFiles(absolutePath));
    else if (/\.tsx?$/.test(entry)) files.push(absolutePath);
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
 * Words that offer a purchase restore stay out of the app, in text and comments
 * alike. Identifiers such as `restoreMobilePurchases` and the server's
 * `/api/mobile/commerce/restore` route are names, not words a person reads, and
 * run on without a space, so they are not matched. Should the store ever sell a
 * non-consumable or a subscription, a real restore becomes required, and this
 * test is where that decision is made.
 */
const RESTORE_OFFERS = [
  /\brestor(?:e|es|ed|ing)\s+(?:(?:your|my|all|in-app|previous|past)\s+)*purchases?\b/i,
  /\bpurchases?\s+(?:(?:were|was|are|is|been|have|has)\s+)*restored\b/i,
];

function restoreOffers(source: string) {
  return source
    .split('\n')
    .flatMap((line, index) => RESTORE_OFFERS
      .filter((pattern) => pattern.test(line))
      .map((pattern) => `${index + 1}: ${(line.match(pattern) ?? [''])[0].trim()}`));
}

describe('App Review 3.1.1 — consumables are never offered a restore', () => {
  it('flags the wording Apple rejected and its variants', () => {
    expect(restoreOffers("label={'Restore purchases'}")).toEqual(['1: Restore purchases']);
    expect(restoreOffers("title: 'Purchases restored',")).toEqual(['1: Purchases restored']);
    expect(restoreOffers('body: "Tap to restore your purchases."')).toEqual(['1: restore your purchases']);
    expect(restoreOffers("label: 'Restoring in-app purchase'")).toEqual(['1: Restoring in-app purchase']);
  });

  it('accepts the check and the internal names', () => {
    expect(restoreOffers("label={'Check for missing credits'}")).toEqual([]);
    expect(restoreOffers('const restore = await api.restoreMobilePurchases();')).toEqual([]);
    expect(restoreOffers("request('/api/mobile/commerce/restore', { method: 'POST' })")).toEqual([]);
    expect(restoreOffers('const restorePurchases = async () => {')).toEqual([]);
  });

  it('finds the pricing screen among the files it reads', () => {
    expect(files.some((file) => file.endsWith(path.join('app', '(tabs)', 'pricing.tsx')))).toBe(true);
  });

  it('keeps every screen, component and module free of a purchase restore', () => {
    const offenders = files.flatMap((file) => restoreOffers(readFileSync(file, 'utf8'))
      .map((hit) => `${path.relative(mobileRoot, file)}:${hit}`));
    expect(offenders).toEqual([]);
  });
});
