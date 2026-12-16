import { WorkerEnv } from '../types';

/**
 * D1-shaped adapter backed by Supabase. It lets the existing Worker SQL run
 * unchanged while all owner-scoped data is stored in Supabase. Only the
 * Cloudflare Worker (service_role) can call the guarded RPC.
 */

type Param = string | number | boolean | null | undefined;

interface PreparedCall {
  sql: string;
  params: Param[];
}

function adminConfig(env: WorkerEnv): { url: string; key: string } {
  const url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url) {
    return { url: '', key: '' };
  }
  if (!key) {
    throw new Error(
      'SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY is required for the Supabase database adapter.'
    );
  }
  return { url, key };
}

/** Replace `?` placeholders outside string literals with Postgres `$n` parameters. */
function numberPlaceholders(sql: string): string {
  let out = '';
  let inString = false;
  let param = 0;
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (char === "'") {
      if (inString && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inString = !inString;
      out += char;
      continue;
    }
    if (char === '?' && !inString) {
      param += 1;
      out += `$${param}`;
      continue;
    }
    out += char;
  }
  return out;
}

function rewriteSql(rawSql: string): string {
  let sql = rawSql.trim();
  if (/^PRAGMA\b/i.test(sql)) return '__NOOP__';

  const ignore = /^INSERT\s+OR\s+IGNORE\s+INTO\b/i;
  const replace = /^INSERT\s+OR\s+REPLACE\s+INTO\b/i;

  if (ignore.test(sql)) {
    sql = sql.replace(ignore, 'INSERT INTO');
    sql = `${rtrimSemicolon(sql)} ON CONFLICT DO NOTHING`;
  } else if (replace.test(sql)) {
    sql = sql.replace(replace, 'INSERT INTO');
    const columnsMatch = /INSERT\s+INTO\s+([a-zA-Z_][\w.]*)\s*\(([^)]+)\)/i.exec(sql);
    if (columnsMatch) {
      const columns = columnsMatch[2]
        .split(',')
        .map((column) => column.trim())
        .filter(Boolean);
      const assignments = columns
        .map((column) => `${column} = excluded.${column}`)
        .join(', ');
      sql = `${rtrimSemicolon(sql)} ON CONFLICT DO UPDATE SET ${assignments}`;
    }
  }

  sql = numberPlaceholders(sql);
  // SQLite exposes physical row ids as `rowid`; Postgres uses `ctid`.
  sql = sql.replace(/\browid\b/gi, 'ctid');
  return sql;
}

function rtrimSemicolon(sql: string): string {
  return sql.trim().replace(/;+\s*$/, '');
}

function normalizeParam(value: Param): string | number | boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return String(value);
}

async function executeRpc(env: WorkerEnv, call: PreparedCall): Promise<unknown> {
  const { url, key } = adminConfig(env);
  const sql = rewriteSql(call.sql);
  if (sql === '__NOOP__') return { rowCount: 0 };
  const params = call.params.map(normalizeParam);
  const response = await fetch(`${url}/rest/v1/rpc/builly_execute_sql`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ p_query: sql, p_params: params }),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const message =
      body && typeof body === 'object'
        ? String((body as Record<string, unknown>).message || 'Supabase SQL execution failed.')
        : 'Supabase SQL execution failed.';
    throw new Error(message);
  }
  return body;
}

function createSupabaseDb(env: WorkerEnv) {
  function prepare(sql: string) {
    const call: PreparedCall = { sql, params: [] };
    const statement = {
      __call: call,
      bind(...values: Param[]) {
        call.params = values;
        return statement;
      },
      async all<T>(): Promise<{ results: T[]; success: true }> {
        const rows = await executeRpc(env, call);
        return { results: (Array.isArray(rows) ? rows : []) as T[], success: true };
      },
      async first<T>(): Promise<T | null> {
        const rows = await executeRpc(env, call);
        const list = Array.isArray(rows) ? rows : [];
        return (list[0] as T) ?? null;
      },
      async run(): Promise<{ success: true; changes: number }> {
        const result = (await executeRpc(env, call)) as { rowCount?: number } | null;
        return { success: true, changes: Number(result?.rowCount ?? 0) };
      },
    };
    return statement;
  }

  const db = {
    prepare,
    async batch(statements: Array<{ run(): Promise<{ success: true; changes: number }> }>) {
      const results: Array<{ success: true; changes: number }> = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      return results;
    },
  };
  return db;
}

export function database(env: WorkerEnv): D1Database {
  if (env.SUPABASE_DB_ADAPTER === false) return env.DB;
  const { url } = adminConfig(env);
  if (!url) return env.DB;
  return createSupabaseDb(env) as unknown as D1Database;
}
