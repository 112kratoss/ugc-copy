import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { parseLaunchFunnelArguments, runLaunchFunnel } from '../../scripts/ops/launch-funnel';
import {
  addDays,
  computeLaunchFunnel,
  formatLaunchFunnelReport,
  isUtcDay,
  type LaunchFunnelEventRow,
  type LaunchFunnelPlatform,
} from '@/lib/launch-funnel';

const SINCE = '2026-12-01';
const UNTIL = '2026-12-14';
const TODAY = '2026-12-20';

function install(id: string) {
  return `fid_${id.padStart(64, '0')}`;
}

function event(
  installationId: string,
  eventName: string,
  createdAt: string,
  { userId = null, platform = 'android' }: { userId?: string | null; platform?: LaunchFunnelPlatform } = {},
): LaunchFunnelEventRow {
  return { installation_id: install(installationId), user_id: userId, platform, event_name: eventName, created_at: createdAt };
}

function compute(events: LaunchFunnelEventRow[], overrides: Partial<Parameters<typeof computeLaunchFunnel>[0]> = {}) {
  return computeLaunchFunnel({
    events,
    seenBefore: new Set(),
    accountCreatedDay: new Map(),
    usersWithGeneration: new Set(),
    usersWithPublicPost: new Set(),
    excludedUserIds: new Set(),
    since: SINCE,
    until: UNTIL,
    today: TODAY,
    ...overrides,
  });
}

function row(report: ReturnType<typeof compute>, platform: LaunchFunnelPlatform | 'all') {
  return report.rows.find((candidate) => candidate.platform === platform)!;
}

describe('launch funnel', () => {
  it('walks an installation through every step and its return days', () => {
    const report = compute([
      event('a', 'app_opened', '2026-12-02T09:00:00Z', { userId: 'guest-a' }),
      event('a', 'auth_succeeded', '2026-12-02T09:05:00Z', { userId: 'user-a' }),
      event('a', 'app_opened', '2026-12-03T08:00:00Z', { userId: 'user-a' }),
      event('a', 'app_opened', '2026-12-09T20:00:00Z', { userId: 'user-a' }),
    ], {
      usersWithGeneration: new Set(['user-a']),
      usersWithPublicPost: new Set(['user-a']),
    });
    expect(row(report, 'android')).toEqual({
      platform: 'android',
      newInstallations: 1,
      retentionMeasured: 1,
      signedIn: 1,
      startedCreation: 1,
      postedPublicly: 1,
      day1: { count: 1, of: 1 },
      day7: { count: 1, of: 1 },
      week1: { count: 1, of: 1 },
    });
    expect(row(report, 'all').newInstallations).toBe(1);
    expect(row(report, 'ios').newInstallations).toBe(0);
  });

  it('counts a guest account’s creation for its installation', () => {
    const report = compute([event('a', 'app_opened', '2026-12-02T09:00:00Z', { userId: 'guest-a' })], {
      usersWithGeneration: new Set(['guest-a']),
    });
    expect(row(report, 'android').startedCreation).toBe(1);
    expect(row(report, 'android').signedIn).toBe(0);
  });

  it('leaves out installations seen before the window, first seen after it, or of excluded accounts', () => {
    const report = compute([
      event('old', 'app_opened', '2026-12-02T09:00:00Z'),
      event('late', 'app_opened', '2026-12-16T09:00:00Z'),
      event('team', 'auth_succeeded', '2026-12-02T09:00:00Z', { userId: 'owner' }),
      event('new', 'started', '2026-12-05T09:00:00Z', { platform: 'ios' }),
    ], {
      seenBefore: new Set([install('old')]),
      excludedUserIds: new Set(['owner']),
    });
    expect(row(report, 'all').newInstallations).toBe(1);
    expect(row(report, 'ios').newInstallations).toBe(1);
    expect(report.excludedInstallations).toBe(1);
  });

  it('reads retention only from installations that send app_opened, and only once the day has ended', () => {
    const report = compute([
      // An app from before the update: onboarding steps only, no app_opened.
      event('before', 'started', '2026-12-02T09:00:00Z'),
      event('before', 'auth_started', '2026-12-03T09:00:00Z'),
      // First seen yesterday: day 1 is today, which has not ended.
      event('recent', 'app_opened', '2026-12-14T09:00:00Z'),
      event('recent', 'app_opened', '2026-12-15T09:00:00Z'),
      // Came back on day 3 only: week 1 yes, day 1 and day 7 no.
      event('mid', 'app_opened', '2026-12-05T09:00:00Z', { platform: 'web' }),
      event('mid', 'app_opened', '2026-12-08T09:00:00Z', { platform: 'web' }),
    ], { today: '2026-12-15' });
    const all = row(report, 'all');
    expect(all.newInstallations).toBe(3);
    expect(all.retentionMeasured).toBe(2);
    expect(all.day1).toEqual({ count: 0, of: 1 });
    expect(all.day7).toEqual({ count: 0, of: 1 });
    expect(all.week1).toEqual({ count: 1, of: 1 });
    expect(row(report, 'web').week1).toEqual({ count: 1, of: 1 });
  });

  it('leaves out an installation that carried an account made before the window', () => {
    const report = compute([
      // An existing web account still signed in: its first event ever is today's app_opened.
      event('web-old', 'app_opened', '2026-12-02T09:00:00Z', { userId: 'old-account', platform: 'web' }),
      // A new phone whose guest was made in the window, then signed in to an old account.
      event('phone', 'app_opened', '2026-12-03T09:00:00Z', { userId: 'new-guest' }),
      event('phone', 'auth_succeeded', '2026-12-03T09:05:00Z', { userId: 'old-account' }),
      event('fresh', 'app_opened', '2026-12-04T09:00:00Z', { userId: 'fresh-guest', platform: 'ios' }),
    ], {
      accountCreatedDay: new Map([
        ['old-account', '2026-10-01'],
        ['new-guest', '2026-12-03'],
        ['fresh-guest', '2026-12-04'],
      ]),
    });
    expect(row(report, 'all').newInstallations).toBe(1);
    expect(row(report, 'ios').newInstallations).toBe(1);
    expect(report.existingAccountInstallations).toBe(2);
  });

  it('reads no retention from an installation whose first app_opened came after its first day', () => {
    const report = compute([
      // Installed from a store build without the event; the OTA that sends it landed on day 3.
      event('late-ota', 'started', '2026-12-02T09:00:00Z'),
      event('late-ota', 'app_opened', '2026-12-05T09:00:00Z'),
    ]);
    const all = row(report, 'all');
    expect(all.newInstallations).toBe(1);
    expect(all.retentionMeasured).toBe(0);
    expect(all.day1).toEqual({ count: 0, of: 0 });
    expect(all.week1).toEqual({ count: 0, of: 0 });
  });

  it('reads days in UTC', () => {
    const report = compute([
      event('a', 'app_opened', '2026-12-02T23:30:00-05:00'),
      event('a', 'app_opened', '2026-12-04T01:00:00Z'),
    ]);
    // First seen 2026-12-03 UTC, back on 2026-12-04: day 1.
    expect(row(report, 'all').day1).toEqual({ count: 1, of: 1 });
  });

  it('prints counts and rates, never an id', () => {
    const report = compute([event('a', 'app_opened', '2026-12-02T09:00:00Z', { userId: 'user-secret' })]);
    const text = formatLaunchFunnelReport(report);
    expect(text).toContain('Launch funnel: installations first seen 2026-12-01 to 2026-12-14');
    expect(text).toMatch(/android\s+1\s+1 \(100%\)/u);
    expect(text).toContain('0/1 (0%)');
    expect(text).not.toContain('user-secret');
    expect(text).not.toContain(install('a'));
  });

  it('handles dates', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(isUtcDay('2026-12-06')).toBe(true);
    expect(isUtcDay('2026-02-30')).toBe(false);
    expect(isUtcDay('6 Dec')).toBe(false);
  });
});

describe('launch funnel CLI', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const env = (values: Record<string, string> = {}) => values as NodeJS.ProcessEnv;

  it('defaults to the last 14 days and reads excluded handles from the environment', () => {
    expect(parseLaunchFunnelArguments([], { now, environment: env({ LAUNCH_FUNNEL_EXCLUDE_HANDLES: '@One, two' }) })).toEqual({
      since: '2026-12-06',
      until: '2026-12-20',
      today: '2026-12-20',
      excludeHandles: ['one', 'two'],
      json: false,
      help: false,
    });
  });

  it('takes a window and handles, and refuses what it cannot read', () => {
    expect(parseLaunchFunnelArguments(['--since', '2026-12-07', '--until', '2026-12-10', '--exclude-handles', 'a', '--json'], { now, environment: env() }))
      .toMatchObject({ since: '2026-12-07', until: '2026-12-10', excludeHandles: ['a'], json: true });
    expect(() => parseLaunchFunnelArguments(['--since', '12/07'], { now, environment: env() })).toThrow('YYYY-MM-DD');
    expect(() => parseLaunchFunnelArguments(['--since', '2026-12-11', '--until', '2026-12-10'], { now, environment: env() })).toThrow('after');
    expect(() => parseLaunchFunnelArguments(['--until', '2026-12-21'], { now, environment: env() })).toThrow('future');
    expect(() => parseLaunchFunnelArguments(['--days', '7'], { now, environment: env() })).toThrow('Unexpected argument');
  });

  it('prints its usage without touching the database', async () => {
    const print = vi.fn();
    await runLaunchFunnel(['--help'], env(), print);
    expect(print.mock.calls[0][0]).toContain('npm run ops:launch-funnel');
  });

  it('refuses to run without the service role', async () => {
    await expect(runLaunchFunnel([], env(), vi.fn())).rejects.toThrow('SUPABASE_SERVICE_ROLE_KEY');
  });

  it('is an npm script run under tsx with the checkout’s env file', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts as Record<string, string>;
    expect(scripts['ops:launch-funnel']).toBe('tsx --env-file-if-exists=.env.local scripts/ops/launch-funnel.ts');
  });
});
