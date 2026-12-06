import { startedAsProgram } from '../lib/started-as-program.mjs';

import { createClient } from '@supabase/supabase-js';

import { addDays, fetchLaunchFunnel, formatLaunchFunnelReport, isUtcDay, utcDay } from '../../src/lib/launch-funnel';

const USAGE = `
Magicbooklet launch funnel (service role, read only)

Usage:
  npm run ops:launch-funnel -- [--since YYYY-MM-DD] [--until YYYY-MM-DD]
                               [--exclude-handles a,b] [--json]

Per platform (iOS, Android, web) and in all: the installations first seen in the
window, how many sent app_opened, signed in, started a creation and posted
publicly (a link-only post is not counted), and how many came back on day 1, on day 7 and in
the first week. Read from public.onboarding_events, generations, posts and
profiles; prints counts only, never an id. Definitions: src/lib/launch-funnel.ts
and docs/launch-funnel.md.

  --since            first day of the cohort, UTC (default: 14 days ago)
  --until            last day of the cohort, UTC (default: today)
  --exclude-handles  comma-separated handles whose installations are left out
                     (the team's own accounts); or LAUNCH_FUNNEL_EXCLUDE_HANDLES
  --json             print the report as JSON

Environment:
  SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)
  SUPABASE_SERVICE_ROLE_KEY
  LAUNCH_FUNNEL_EXCLUDE_HANDLES (optional)
`.trim();

function readHandles(value: string): string[] {
  return value.split(',').map((handle) => handle.trim().replace(/^@/u, '').toLowerCase()).filter(Boolean);
}

export function parseLaunchFunnelArguments(
  args: string[],
  { now = new Date(), environment = process.env }: { now?: Date; environment?: NodeJS.ProcessEnv } = {},
) {
  const today = utcDay(now);
  let since = addDays(today, -14);
  let until = today;
  let excludeHandles = readHandles(environment.LAUNCH_FUNNEL_EXCLUDE_HANDLES ?? '');
  let json = false;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === '--json') json = true;
    else if (token === '--help') help = true;
    else if (token === '--since' || token === '--until' || token === '--exclude-handles') {
      const value = args[index + 1];
      if (!value) throw new Error(`${token} needs a value.`);
      index += 1;
      if (token === '--exclude-handles') {
        excludeHandles = readHandles(value);
        continue;
      }
      if (!isUtcDay(value)) throw new Error(`${token} must be a date as YYYY-MM-DD.`);
      if (token === '--since') since = value;
      else until = value;
    } else {
      throw new Error(`Unexpected argument: ${token}`);
    }
  }
  if (since > until) throw new Error('--since must not be after --until.');
  if (until > today) throw new Error('--until must not be in the future.');
  return { since, until, today, excludeHandles, json, help };
}

export async function runLaunchFunnel(
  args: string[],
  environment: NodeJS.ProcessEnv = process.env,
  print: (text: string) => void = console.log,
) {
  const { since, until, today, excludeHandles, json, help } = parseLaunchFunnelArguments(args, { environment });
  if (help) {
    print(USAGE);
    return;
  }
  const supabaseUrl = environment.SUPABASE_URL || environment.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = environment.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
  const report = await fetchLaunchFunnel(supabase, { since, until, today, excludeHandles });
  print(json ? JSON.stringify(report, null, 2) : formatLaunchFunnelReport(report));
}

const isMain = startedAsProgram(import.meta.url);

if (isMain) {
  runLaunchFunnel(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
