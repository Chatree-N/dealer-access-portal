import 'server-only';
import { db as defaultDb } from '@/db/client';
import * as schema from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { verifyPassword } from './scrypt';

export interface AdminUser {
  id: number;
  email: string;
  role: string;
}

export type AuthResult =
  | { success: true; user: AdminUser }
  | { success: false; reason: 'invalid_credentials' | 'locked'; lockedUntil?: Date };

export interface AuthProvider {
  authenticate(
    email: string,
    password: string,
    targetDb?: NodePgDatabase<typeof schema>
  ): Promise<AuthResult>;
}

export class CredentialsAuthProvider implements AuthProvider {
  async authenticate(
    email: string,
    password: string,
    targetDb: NodePgDatabase<typeof schema> = defaultDb
  ): Promise<AuthResult> {
    const normalizedInput = (email || '').trim().toLowerCase();

    // Look up the admin user in the database
    const userRows = await targetDb
      .select({
        id: schema.adminUsers.id,
        email: schema.adminUsers.email,
        passwordHash: schema.adminUsers.passwordHash,
        role: schema.adminUsers.role,
        failedAttempts: schema.adminUsers.failedAttempts,
        lockedUntil: schema.adminUsers.lockedUntil,
      })
      .from(schema.adminUsers)
      .where(sql`LOWER(${schema.adminUsers.email}) = ${normalizedInput}`)
      .limit(1);

    const user = userRows[0];

    // Dummy constant-time comparison hash for unknown users to prevent timing attacks
    const DUMMY_HASH =
      'scrypt$16384$8$1$00000000000000000000000000000000$00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';

    if (!user || !user.passwordHash) {
      await verifyPassword(password, DUMMY_HASH);
      return { success: false, reason: 'invalid_credentials' };
    }

    const now = new Date();

    // Check if lockout is currently active
    if (user.lockedUntil && new Date(user.lockedUntil) > now) {
      return {
        success: false,
        reason: 'locked',
        lockedUntil: new Date(user.lockedUntil),
      };
    }

    // Verify password against stored hash using scrypt
    const isValid = await verifyPassword(password, user.passwordHash);

    if (!isValid) {
      // Atomic increment failed attempts, and lock for 15 minutes upon reaching 5 failures
      const updateRes = await targetDb.execute<{
        failed_attempts: number;
        locked_until: Date | null;
      }>(sql`
        UPDATE admin_users
        SET
          failed_attempts = CASE
            WHEN locked_until IS NOT NULL AND locked_until <= ${now} THEN 1
            ELSE failed_attempts + 1
          END,
          locked_until = CASE
            WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until <= ${now} THEN 0 ELSE failed_attempts END) + 1 >= 5
              THEN NOW() + INTERVAL '15 minutes'
            ELSE NULL
          END
        WHERE id = ${user.id}
        RETURNING failed_attempts, locked_until
      `);

      const updated = updateRes.rows[0];
      if (updated?.locked_until && new Date(updated.locked_until) > now) {
        return {
          success: false,
          reason: 'locked',
          lockedUntil: new Date(updated.locked_until),
        };
      }

      return { success: false, reason: 'invalid_credentials' };
    }

    // On successful login: reset failed attempts & locked_until, update last_login_at
    await targetDb
      .update(schema.adminUsers)
      .set({
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: now,
      })
      .where(eq(schema.adminUsers.id, user.id));

    return {
      success: true,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    };
  }
}

export const authProvider: AuthProvider = new CredentialsAuthProvider();
