import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { onboardingEventNames } from '@/lib/onboarding';

const sql = readFileSync('supabase/migrations/20261206164031_onboarding_events_app_opened.sql', 'utf8');

function namesInCheck(source: string) {
  const check = /add constraint onboarding_events_event_name_check check \(event_name in \(([\s\S]*?)\)\);/u.exec(source);
  if (!check) throw new Error('event name check not found');
  return [...check[1].matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]);
}

// Return visits for the launch funnel (owner, 2026-12-06): both clients send `app_opened` once per
// installation per UTC day through the existing onboarding events route.
describe('onboarding_events app_opened migration', () => {
  it('drops the inline event name check by its definition, never by an assumed name', () => {
    expect(sql).toContain("constraints.conrelid = 'public.onboarding_events'::regclass");
    expect(sql).toContain("constraints.contype = 'c'");
    expect(sql).toContain("pg_catalog.pg_get_constraintdef(constraints.oid) like '%event_name%'");
    expect(sql).toContain("execute format('alter table public.onboarding_events drop constraint %I', v_constraint.conname)");
  });

  it('allows exactly the names the route accepts, app_opened among them', () => {
    expect(namesInCheck(sql)).toEqual([...onboardingEventNames]);
    expect(onboardingEventNames).toContain('app_opened');
  });

  it('keeps every name the table allowed before', () => {
    const foundation = readFileSync('supabase/migrations/20260713142640_onboarding_and_welcome_credits_foundation.sql', 'utf8');
    const before = /event_name text NOT NULL CHECK \(event_name IN \(([\s\S]*?)\)\)/u.exec(foundation);
    expect(before).not.toBeNull();
    const previous = [...before![1].matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]);
    expect(previous.length).toBeGreaterThan(0);
    for (const name of previous) expect(namesInCheck(sql)).toContain(name);
  });

  it('adds the check validated, and says the table is locked until the commit', () => {
    expect(sql).not.toMatch(/not valid/iu);
    expect(sql).toContain('the table is locked from the drop until\n-- the commit');
  });

  it('indexes installations by id for the report', () => {
    expect(sql).toContain('create index if not exists onboarding_events_installation_created_idx\n  on public.onboarding_events (installation_id, created_at);');
  });

  it('changes no grant, policy or column', () => {
    expect(sql).not.toMatch(/\b(grant|revoke|create policy|add column|drop column)\b/iu);
  });
});
