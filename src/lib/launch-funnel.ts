import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The launch funnel (owner, 2026-12-06), read from what the product already stores: per platform,
 * the installations first seen in a window, how many signed in, started a creation and posted
 * publicly, and how many came back on day 1, on day 7 and in the first week. `npm run ops:launch-funnel`
 * prints it (scripts/ops/launch-funnel.ts, docs/launch-funnel.md). Service role, read only.
 *
 * - An installation is the events route's key: the app's installation id, or the website's id
 *   derived from the account (`src/lib/web-app-open.ts`). It is new when its first event in
 *   `onboarding_events` falls in the window, it has none before, and no account its events carried
 *   (a guest's included) was made before the window: `app_opened` is the first event an existing
 *   installation or web account ever sends, so the first event alone would count it as new.
 * - Signed in: an `auth_succeeded` that carried an account.
 * - Started a creation / posted publicly: any account the installation's events carried (a guest's
 *   included) made a generation / a public post on or after the window's first day. A link-only post is a share outside the community's
 *   lists and is not counted (`link-only-posts-stay-out-of-lists.test.ts` keeps unlisted reads to
 *   the reads of one named post).
 * - Came back: any event of the installation on that day (UTC). Clients send `app_opened` once a
 *   day (migration 20261206164031). Retention is read only from installations that sent one on
 *   their first day, so a client without the update (a store build from before it, until its OTA
 *   lands) is never read as "did not come back"; the report says how many qualify. A cohort member
 *   counts toward a day only once that day has ended.
 */

export type LaunchFunnelPlatform = 'ios' | 'android' | 'web';
export const LAUNCH_FUNNEL_PLATFORMS: readonly LaunchFunnelPlatform[] = ['ios', 'android', 'web'];

export type LaunchFunnelEventRow = {
  installation_id: string;
  user_id: string | null;
  platform: LaunchFunnelPlatform;
  event_name: string;
  created_at: string;
};

export type LaunchFunnelRate = { count: number; of: number };

export type LaunchFunnelRow = {
  platform: LaunchFunnelPlatform | 'all';
  newInstallations: number;
  /** Sent `app_opened` on its first day: the installations retention is read from. */
  retentionMeasured: number;
  signedIn: number;
  startedCreation: number;
  postedPublicly: number;
  day1: LaunchFunnelRate;
  day7: LaunchFunnelRate;
  week1: LaunchFunnelRate;
};

export type LaunchFunnelReport = {
  since: string;
  until: string;
  today: string;
  excludedInstallations: number;
  /** First seen in the window, but an account they carried was made before it. */
  existingAccountInstallations: number;
  rows: LaunchFunnelRow[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function utcDay(value: string | Date): string {
  return (typeof value === 'string' ? new Date(value) : value).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function isUtcDay(value: string): boolean {
  return DAY_PATTERN.test(value) && utcDay(`${value}T00:00:00Z`) === value;
}

type Installation = {
  platform: LaunchFunnelPlatform;
  firstDay: string;
  days: Set<string>;
  userIds: Set<string>;
  signedIn: boolean;
  appOpenedDays: Set<string>;
};

function emptyRow(platform: LaunchFunnelRow['platform']): LaunchFunnelRow {
  return {
    platform,
    newInstallations: 0,
    retentionMeasured: 0,
    signedIn: 0,
    startedCreation: 0,
    postedPublicly: 0,
    day1: { count: 0, of: 0 },
    day7: { count: 0, of: 0 },
    week1: { count: 0, of: 0 },
  };
}

/**
 * Pure: the report from the window's events and what the accounts did. `events` hold every event
 * from `since` on (later days are read for retention); `seenBefore` names installations with an
 * event before `since`, and `accountCreatedDay` the UTC day each account was made: neither kind is
 * new. `usersWithGeneration` and `usersWithPublicPost` name accounts that made one from `since` on.
 */
export function computeLaunchFunnel({
  events,
  seenBefore,
  accountCreatedDay,
  usersWithGeneration,
  usersWithPublicPost,
  excludedUserIds,
  since,
  until,
  today,
}: {
  events: readonly LaunchFunnelEventRow[];
  seenBefore: ReadonlySet<string>;
  accountCreatedDay: ReadonlyMap<string, string>;
  usersWithGeneration: ReadonlySet<string>;
  usersWithPublicPost: ReadonlySet<string>;
  excludedUserIds: ReadonlySet<string>;
  since: string;
  until: string;
  today: string;
}): LaunchFunnelReport {
  const installations = new Map<string, Installation>();
  for (const event of [...events].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (seenBefore.has(event.installation_id)) continue;
    const day = utcDay(event.created_at);
    if (day < since) continue;
    let installation = installations.get(event.installation_id);
    if (!installation) {
      installation = {
        platform: event.platform,
        firstDay: day,
        days: new Set(),
        userIds: new Set(),
        signedIn: false,
        appOpenedDays: new Set(),
      };
      installations.set(event.installation_id, installation);
    }
    installation.days.add(day);
    if (event.user_id) installation.userIds.add(event.user_id);
    if (event.event_name === 'auth_succeeded' && event.user_id) installation.signedIn = true;
    if (event.event_name === 'app_opened') installation.appOpenedDays.add(day);
  }

  const rows = new Map<LaunchFunnelRow['platform'], LaunchFunnelRow>(
    [...LAUNCH_FUNNEL_PLATFORMS, 'all' as const].map((platform) => [platform, emptyRow(platform)]),
  );
  let excludedInstallations = 0;
  let existingAccountInstallations = 0;

  for (const installation of installations.values()) {
    if (installation.firstDay > until) continue;
    const userIds = [...installation.userIds];
    if (userIds.some((userId) => excludedUserIds.has(userId))) {
      excludedInstallations += 1;
      continue;
    }
    if (userIds.some((userId) => {
      const created = accountCreatedDay.get(userId);
      return created !== undefined && created < since;
    })) {
      existingAccountInstallations += 1;
      continue;
    }
    const retentionMeasured = installation.appOpenedDays.has(installation.firstDay);
    const startedCreation = userIds.some((userId) => usersWithGeneration.has(userId));
    const postedPublicly = userIds.some((userId) => usersWithPublicPost.has(userId));
    const day1 = addDays(installation.firstDay, 1);
    const day7 = addDays(installation.firstDay, 7);
    const week1Days = Array.from({ length: 7 }, (_, index) => addDays(installation.firstDay, index + 1));

    for (const row of [rows.get(installation.platform)!, rows.get('all')!]) {
      row.newInstallations += 1;
      if (retentionMeasured) row.retentionMeasured += 1;
      if (installation.signedIn) row.signedIn += 1;
      if (startedCreation) row.startedCreation += 1;
      if (postedPublicly) row.postedPublicly += 1;
      // Retention only from installations that sent app_opened on their first day, once the day
      // has ended.
      if (!retentionMeasured) continue;
      if (day1 < today) {
        row.day1.of += 1;
        if (installation.days.has(day1)) row.day1.count += 1;
      }
      if (day7 < today) {
        row.day7.of += 1;
        if (installation.days.has(day7)) row.day7.count += 1;
        row.week1.of += 1;
        if (week1Days.some((day) => installation.days.has(day))) row.week1.count += 1;
      }
    }
  }

  return {
    since,
    until,
    today,
    excludedInstallations,
    existingAccountInstallations,
    rows: [...LAUNCH_FUNNEL_PLATFORMS, 'all' as const].map((platform) => rows.get(platform)!),
  };
}

function percent(count: number, of: number): string {
  if (of === 0) return '—';
  return `${Math.round((count / of) * 100)}%`;
}

function rate({ count, of }: LaunchFunnelRate): string {
  return of === 0 ? '—' : `${count}/${of} (${percent(count, of)})`;
}

export function formatLaunchFunnelReport(report: LaunchFunnelReport): string {
  const header = ['platform', 'new', 'retention measured', 'signed in', 'started creation', 'posted publicly', 'day 1', 'day 7', 'week 1'];
  const lines = report.rows.map((row) => [
    row.platform,
    String(row.newInstallations),
    `${row.retentionMeasured} (${percent(row.retentionMeasured, row.newInstallations)})`,
    `${row.signedIn} (${percent(row.signedIn, row.newInstallations)})`,
    `${row.startedCreation} (${percent(row.startedCreation, row.newInstallations)})`,
    `${row.postedPublicly} (${percent(row.postedPublicly, row.newInstallations)})`,
    rate(row.day1),
    rate(row.day7),
    rate(row.week1),
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...lines.map((line) => line[column].length)));
  const render = (cells: string[]) => cells.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd();
  return [
    `Launch funnel: installations first seen ${report.since} to ${report.until} (UTC), read ${report.today}`,
    `Left out: ${report.excludedInstallations} of accounts named with --exclude-handles, ${report.existingAccountInstallations} of accounts made before ${report.since}`,
    '',
    render(header),
    render(widths.map((width) => '-'.repeat(width))),
    ...lines.map(render),
    '',
    'Percentages are of new installations. Day 1, day 7 and week 1 count only installations that',
    'sent app_opened on their first day ("retention measured") and whose day has ended;',
    '"—" means none qualify yet.',
  ].join('\n');
}

const PAGE = 1000;
// Ids travel in the request URL: 40 installation ids (68 characters each) or account ids stay far
// under the gateway's URL limit.
const CHUNK = 40;

function chunks<T>(values: readonly T[], size = CHUNK): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

type PagedQuery<Row> = (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>;

async function readAll<Row>(query: PagedQuery<Row>): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Reads what `computeLaunchFunnel` needs. Aggregates only leave this function's caller. */
export async function fetchLaunchFunnel(
  supabase: SupabaseClient,
  { since, until, today, excludeHandles }: { since: string; until: string; today: string; excludeHandles: readonly string[] },
): Promise<LaunchFunnelReport> {
  const events = await readAll<LaunchFunnelEventRow>((from, to) => supabase
    .from('onboarding_events')
    .select('installation_id,user_id,platform,event_name,created_at')
    .gte('created_at', `${since}T00:00:00Z`)
    .order('created_at', { ascending: true })
    .order('client_event_id', { ascending: true })
    .range(from, to));

  const installationIds = [...new Set(events.map((event) => event.installation_id))];
  const seenBefore = new Set<string>();
  for (const ids of chunks(installationIds)) {
    const rows = await readAll<{ installation_id: string }>((from, to) => supabase
      .from('onboarding_events')
      .select('installation_id')
      .in('installation_id', ids)
      .lt('created_at', `${since}T00:00:00Z`)
      .order('client_event_id', { ascending: true })
      .range(from, to));
    for (const row of rows) seenBefore.add(row.installation_id);
  }

  const userIds = [...new Set(events.flatMap((event) => (event.user_id ? [event.user_id] : [])))];
  const accountCreatedDay = new Map<string, string>();
  const usersWithGeneration = new Set<string>();
  const usersWithPublicPost = new Set<string>();
  for (const ids of chunks(userIds)) {
    const { data: profiles, error: profilesError } = await supabase
      .from('profiles')
      .select('id,created_at')
      .in('id', ids);
    if (profilesError) throw new Error(profilesError.message);
    for (const row of (profiles ?? []) as { id: string; created_at: string | null }[]) {
      if (row.created_at) accountCreatedDay.set(row.id, utcDay(row.created_at));
    }
    const generations = await readAll<{ user_id: string }>((from, to) => supabase
      .from('generations')
      .select('user_id')
      .in('user_id', ids)
      .gte('created_at', `${since}T00:00:00Z`)
      .order('id', { ascending: true })
      .range(from, to));
    for (const row of generations) usersWithGeneration.add(row.user_id);
    const posts = await readAll<{ user_id: string }>((from, to) => supabase
      .from('posts')
      .select('user_id')
      .in('user_id', ids)
      .eq('visibility', 'public')
      .gte('created_at', `${since}T00:00:00Z`)
      .order('id', { ascending: true })
      .range(from, to));
    for (const row of posts) usersWithPublicPost.add(row.user_id);
  }

  const excludedUserIds = new Set<string>();
  if (excludeHandles.length > 0) {
    const { data, error } = await supabase.from('profiles').select('id').in('username', [...excludeHandles]);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) excludedUserIds.add((row as { id: string }).id);
  }

  return computeLaunchFunnel({
    events,
    seenBefore,
    accountCreatedDay,
    usersWithGeneration,
    usersWithPublicPost,
    excludedUserIds,
    since,
    until,
    today,
  });
}
