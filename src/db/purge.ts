import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { lt } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes expired OTP rows and stale rate-limit counters (older than 1 day). Returns counts only. */
export async function purge(
  targetDb: NodePgDatabase<typeof schema>,
  now: Date = new Date()
): Promise<{ emailVerifications: number; rateLimits: number }> {
  const cutoff = new Date(now.getTime() - DAY_MS);
  const ev = await targetDb
    .delete(schema.emailVerifications)
    .where(lt(schema.emailVerifications.expiresAt, cutoff))
    .returning({ id: schema.emailVerifications.id });
  const rl = await targetDb
    .delete(schema.rateLimits)
    .where(lt(schema.rateLimits.windowStart, cutoff))
    .returning({ key: schema.rateLimits.key });
  return { emailVerifications: ev.length, rateLimits: rl.length };
}

async function run() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgresql://user:password@localhost:5432/openchat',
  });
  try {
    const res = await purge(drizzle(pool, { schema }));
    console.log(`Purged ${res.emailVerifications} email_verifications and ${res.rateLimits} rate_limits rows`);
  } catch (err) {
    console.error('Purge failed:', err instanceof Error ? err.message : 'unknown error');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.includes('purge.ts')) {
  run();
}
