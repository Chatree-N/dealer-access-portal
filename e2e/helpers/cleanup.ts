import fs from 'node:fs';
import path from 'node:path';
import type { Client } from 'pg';

/**
 * Deletes requests matching `where` (SQL on the requests table, `$1` = param) together with
 * their audit_log rows and stored signature files (STORAGE_DIR, default .data-test in e2e).
 */
export async function deleteRequestsWhere(client: Client, where: string, param?: string): Promise<void> {
  const rows = await client.query<{ id: string; signature_ref: string | null }>(
    `SELECT id, signature_ref FROM requests WHERE ${where}`,
    param === undefined || param === '' ? [] : [param]
  );
  const storageDir = path.resolve(process.cwd(), process.env.STORAGE_DIR || '.data-test');
  for (const row of rows.rows) {
    if (row.signature_ref && !row.signature_ref.includes('/') && !row.signature_ref.includes('..')) {
      try {
        fs.unlinkSync(path.join(storageDir, row.signature_ref));
      } catch {
        // already gone
      }
    }
  }
  const ids = rows.rows.map((r) => r.id);
  if (ids.length > 0) {
    await client.query(`DELETE FROM audit_log WHERE entity = 'requests' AND entity_id = ANY($1::text[])`, [ids]);
    await client.query(`DELETE FROM requests WHERE id = ANY($1::text[])`, [ids]);
  }
}
