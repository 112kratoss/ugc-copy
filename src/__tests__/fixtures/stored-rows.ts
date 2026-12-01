import type { SupabaseClient } from '@supabase/supabase-js';

import { embeddedTable, postgrestSelect, selectFields } from './postgrest-select';
import { recipeCopiesWithheldOver, type CreationMarks } from './recipe-copies-withheld';

type Row = Record<string, unknown>;
type Call = (args: Row) => unknown;

/** The filter the owner library route sends, word for word. Any other `or` is refused. */
const LIBRARY_FILTER = 'and(template_run_id.is.null,template_run_step_id.is.null),studio_visible.eq.true';

const FAILURE = Symbol('database error');

/**
 * Columns added with a default since the fixtures were written, as Postgres answers them for a row
 * that never set one: the default. A row that sets one keeps its own.
 */
const COLUMN_DEFAULTS: Record<string, Row> = {
  // 20261105152921: the post's own "Allow remixes", on for every post; 20261123070740: its
  // lifetime views, none until counted; 20260429120000 and 20260801100000: what review made of
  // the post, visible until it rules otherwise, and when it was tombstoned, never until it is.
  posts: { remixes_allowed: true, view_count: 0, review_status: 'visible', tombstoned_at: null },
  // A run's source creation: null for a run that remixed or re-ran nothing. 20261127060200: when
  // the stalled-generation reaper last tried the row, never until it does. 20261130190651: the
  // one-tap template version a run ran, none for every other run.
  generations: { source_generation_id: null, provider_sync_attempted_at: null, preset_version_id: null },
};

/**
 * What a function in `calls` returns, or a table holds, to fail the way
 * Postgres fails: the call, or every read of the table, answers
 * `{ data: null, error }` as supabase-js reports it, and throws nothing.
 */
export function databaseError(code: string, message: string) {
  return { [FAILURE]: { code, message } };
}

type Failure = ReturnType<typeof databaseError>;

function isFailure(value: unknown): value is Failure {
  return value !== null && typeof value === 'object' && FAILURE in value;
}

/**
 * Rows the real code can read the way it reads Postgres.
 *
 * A read answers with the columns it asked for and no others, so code that
 * needs a column has to select it, and a JSON path into a column
 * (`alias:column->key->>key`) with the value at that path, as PostgREST does.
 * Asking for a column the table does not have is refused, as PostgREST refuses
 * it. Filters are applied, not just recorded: a row a query would not return
 * is not returned here.
 *
 * It covers the filters the generation jobs, the notifier and the owner
 * library route use, and nothing else. A filter it does not know throws, so
 * a query that changes shape is noticed rather than answered wrongly.
 */
export function createStoredRows(tables: Record<string, Row[] | Failure>, calls: Record<string, Call> = {}) {
  /** Every read, in order: the table and the columns it asked for. */
  const reads: Array<{ table: string; columns: string[] }> = [];
  /** Every database call, in order, by name. */
  const called: string[] = [];

  function rowsOf(table: string) {
    const rows = tables[table];
    if (!rows) throw new Error(`Unexpected table: ${table}`);
    if (isFailure(rows)) throw new Error(`Table ${table} only fails reads`);
    return rows;
  }

  function filtered(table: string) {
    const tests: Array<(row: Row) => boolean> = [];
    let window: [number, number] | null = null;

    const filters = {
      eq(column: string, value: unknown) {
        tests.push((row) => row[column] === value);
        return this;
      },
      neq(column: string, value: unknown) {
        tests.push((row) => row[column] !== value);
        return this;
      },
      in(column: string, values: unknown[]) {
        tests.push((row) => values.includes(row[column]));
        return this;
      },
      is(column: string, value: null) {
        if (value !== null) throw new Error(`Unexpected is(${column}, ${String(value)})`);
        tests.push((row) => (row[column] ?? null) === null);
        return this;
      },
      not(column: string, operator: string, value: unknown) {
        if (operator !== 'is' || value !== null) throw new Error(`Unexpected not(${column}, ${operator})`);
        tests.push((row) => (row[column] ?? null) !== null);
        return this;
      },
      lt(column: string, value: string) {
        tests.push((row) => String(row[column]) < value);
        return this;
      },
      lte(column: string, value: string) {
        tests.push((row) => String(row[column]) <= value);
        return this;
      },
      or(expression: string) {
        if (expression !== LIBRARY_FILTER) throw new Error(`Unexpected filter: ${expression}`);
        tests.push((row) => (
          ((row.template_run_id ?? null) === null && (row.template_run_step_id ?? null) === null)
          || row.studio_visible === true
        ));
        return this;
      },
      order() {
        return this;
      },
      limit(count: number) {
        window = [0, count - 1];
        return this;
      },
      range(from: number, to: number) {
        window = [from, to];
        return this;
      },
    };

    function matching() {
      const matched = rowsOf(table).filter((row) => tests.every((test) => test(row)));
      return window ? matched.slice(window[0], window[1] + 1) : matched;
    }

    return { filters, matching };
  }

  function select(table: string, columns: string) {
    const asked = selectFields(columns);
    const stored = tables[table];
    if (isFailure(stored)) {
      reads.push({ table, columns: asked });
      const failed = { data: null, error: stored[FAILURE] };
      return Object.assign(filtered(table).filters, {
        async single() {
          return failed;
        },
        async maybeSingle() {
          return failed;
        },
        then<T>(resolve: (value: typeof failed) => T, reject?: (reason: unknown) => T) {
          return Promise.resolve(failed).then(resolve, reject);
        },
      });
    }
    const firstRow = rowsOf(table)[0];
    const known = firstRow ? { ...COLUMN_DEFAULTS[table], ...firstRow } : undefined;
    // The column a field reads: `alias:column->path` reads `column`. An embedded table is no column
    // of this one: a row answers it from its own list under the table's name, or with none.
    const columnOf = (field: string) => field.slice(field.indexOf(':') + 1).split('->')[0]!;
    const unknown = known
      ? asked.filter((field) => field !== '*' && !embeddedTable(columnOf(field)) && !(columnOf(field) in known))
      : [];
    if (unknown.length) throw new Error(`column ${table}.${unknown[0]} does not exist`);
    reads.push({ table, columns: asked });

    const { filters, matching } = filtered(table);
    const answer = () => matching().map((row) => {
      const withDefaults = { ...COLUMN_DEFAULTS[table], ...row };
      return asked.includes('*') ? withDefaults : postgrestSelect(withDefaults, columns);
    });

    return Object.assign(filters, {
      async single() {
        const found = answer();
        return found.length === 1
          ? { data: found[0], error: null }
          : { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
      },
      async maybeSingle() {
        return { data: answer()[0] ?? null, error: null };
      },
      then<T>(resolve: (value: { data: Row[]; error: null }) => T, reject?: (reason: unknown) => T) {
        return Promise.resolve({ data: answer(), error: null }).then(resolve, reject);
      },
    });
  }

  function update(table: string, values: Row) {
    const { filters, matching } = filtered(table);
    return Object.assign(filters, {
      then<T>(resolve: (value: { data: null; error: null }) => T, reject?: (reason: unknown) => T) {
        for (const row of matching()) Object.assign(row, values);
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      },
    });
  }

  // `recipe_copies_withheld` over the stored creations' two marks, where a test names no answer of its
  // own: a copy a remix's recipe passed on is held to where it came from too, which pgTAP proves.
  function withheldCopiesOfStoredCreations(args: Row) {
    const creations = tables.generations;
    if (isFailure(creations)) return creations;
    const paths = Array.isArray(args.p_paths) ? args.p_paths.filter((path): path is string => typeof path === 'string') : [];
    return recipeCopiesWithheldOver((creations ?? []) as CreationMarks[])(paths);
  }

  const client = {
    from(table: string) {
      return {
        select: (columns: string) => select(table, columns),
        update: (values: Row) => update(table, values),
      };
    },
    async rpc(name: string, args: Row = {}) {
      const call = calls[name] ?? (name === 'recipe_copies_withheld' && tables.generations ? withheldCopiesOfStoredCreations : undefined);
      if (!call) throw new Error(`Unexpected call: ${name}`);
      called.push(name);
      const answer = await call(args);
      return isFailure(answer) ? { data: null, error: answer[FAILURE] } : { data: answer, error: null };
    },
  };

  return { client: client as unknown as SupabaseClient, reads, called };
}
