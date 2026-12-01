import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import { Client as PgClient } from 'pg';
import {
  checkSupabaseTablesReady,
  createApiApp,
  getSupabaseAdmin,
  getSupabaseConfig,
} from './server/apiRouter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

function extractSupabaseProjectRef(url: string): string {
  try {
    const host = new URL(url).hostname;
    const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

function collectDatabaseConnectionCandidates(projectRef: string): string[] {
  const candidates: string[] = [];
  const rawUrl = (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '').trim();
  if (rawUrl && /^postgres(ql)?:\/\//i.test(rawUrl) && !/\[YOUR-/i.test(rawUrl)) {
    candidates.push(rawUrl);
  }
  const dbPassword = (process.env.SUPABASE_DB_PASSWORD || '').trim();
  if (dbPassword && !/\[YOUR-/i.test(dbPassword) && projectRef) {
    const built = `postgresql://postgres:${encodeURIComponent(dbPassword)}@db.${projectRef}.supabase.co:5432/postgres`;
    if (!candidates.includes(built)) {
      candidates.push(built);
    }
  }
  return candidates;
}

function sanitizeErrorMessage(msg: string): string {
  return msg.replace(/postgres(ql)?:\/\/[^@\s]+@/gi, 'postgresql://***@').slice(0, 240);
}

async function ensureSupabaseSchema(): Promise<{
  tablesReady: boolean;
  migrated: boolean;
  migrationError?: string;
}> {
  const cfg = getSupabaseConfig();
  const sb = getSupabaseAdmin();
  if (!cfg.enabled || !sb) {
    return { tablesReady: false, migrated: false };
  }

  const alreadyReady = await checkSupabaseTablesReady(sb);
  if (alreadyReady.ready) {
    return { tablesReady: true, migrated: false };
  }

  const migrationPath = path.resolve(__dirname, 'supabase', 'migrations', '001_initial_schema.sql');
  if (!fs.existsSync(migrationPath)) {
    return { tablesReady: false, migrated: false, migrationError: 'Migration file not found.' };
  }
  const sql = fs.readFileSync(migrationPath, 'utf8');
  const projectRef = extractSupabaseProjectRef(cfg.url);
  const errors: string[] = [];

  const accessToken = (process.env.SUPABASE_ACCESS_TOKEN || '').trim();
  if (accessToken && projectRef) {
    try {
      const resp = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: `${sql}\nNOTIFY pgrst, 'reload schema';` }),
        signal: AbortSignal.timeout(20_000),
      });
      if (resp.ok) {
        await new Promise((r) => setTimeout(r, 400));
        const readyNow = await checkSupabaseTablesReady(sb);
        return { tablesReady: readyNow.ready, migrated: true, migrationError: readyNow.error };
      }
      const errText = await resp.text().catch(() => '');
      errors.push(`Management API ${resp.status}: ${errText.slice(0, 140)}`);
    } catch (err) {
      errors.push(
        `Management API: ${sanitizeErrorMessage(err instanceof Error ? err.message : 'failed')}`
      );
    }
  }

  const dbCandidates = collectDatabaseConnectionCandidates(projectRef);
  for (const connStr of dbCandidates) {
    const pgClient = new PgClient({
      connectionString: connStr,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 15_000,
      query_timeout: 30_000,
    });
    try {
      await pgClient.connect();
      await pgClient.query(sql);
      await pgClient.query("NOTIFY pgrst, 'reload schema';");
      await new Promise((r) => setTimeout(r, 400));
      const readyNow = await checkSupabaseTablesReady(sb);
      return { tablesReady: readyNow.ready, migrated: true, migrationError: readyNow.error };
    } catch (err) {
      errors.push(
        `PostgreSQL: ${sanitizeErrorMessage(err instanceof Error ? err.message : 'failed')}`
      );
    } finally {
      await pgClient.end().catch(() => {});
    }
  }

  return {
    tablesReady: false,
    migrated: false,
    migrationError: errors.length > 0 ? errors.join(' | ') : undefined,
  };
}

async function startServer() {
  const schemaStatus = await ensureSupabaseSchema();
  if (schemaStatus.migrated) {
    console.log('Supabase schema migrated successfully.');
  } else if (schemaStatus.migrationError) {
    console.warn('Supabase auto-migration error:', schemaStatus.migrationError);
  }

  const app = createApiApp({
    getExtraHealth: () => {
      const cfg = getSupabaseConfig();
      const projectRef = extractSupabaseProjectRef(cfg.url);
      const secretKeyFormat = cfg.secretKey.startsWith('sb_secret_')
        ? 'sb_secret'
        : cfg.secretKey.startsWith('sb_publishable_')
          ? 'sb_publishable_mismatch'
          : cfg.secretKey.split('.').length === 3
            ? 'jwt'
            : 'unknown';
      return {
        secretKeyFormat,
        hasAccessToken: Boolean((process.env.SUPABASE_ACCESS_TOKEN || '').trim()),
        hasDatabaseUrl: collectDatabaseConnectionCandidates(projectRef).length > 0,
        hasDatabasePassword: Boolean(
          (process.env.SUPABASE_DB_PASSWORD || '').trim() &&
            !/\[YOUR-/i.test((process.env.SUPABASE_DB_PASSWORD || '').trim())
        ),
        migrationError: schemaStatus.migrationError,
      };
    },
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Safari Attendance server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
