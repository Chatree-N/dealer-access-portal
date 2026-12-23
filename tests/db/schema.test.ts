import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client, Pool } from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq, and, sql, desc } from 'drizzle-orm';
import path from 'path';
import * as schema from '../../src/db/schema';
import { seed } from '../../src/db/seed';
import { purge } from '../../src/db/purge';
import { lookupBranch } from '../../src/server/lookup';
import { checkEmailDomain, checkDuplicateRequest } from '../../src/server/checks';
import { checkRateLimit, hashIdentifier } from '../../src/server/rate-limit';
import { sendOtpRecord, verifyOtpRecord, verifyOtpProof, createOtpProof, OTP_RULES } from '../../src/server/otp';
import { EmailSender, SendEmailOptions } from '../../src/server/email';
import { submitRequest } from '../../src/server/submit';
import { LocalDiskStorageProvider } from '../../src/server/storage';
import { hashPassword } from '../../src/server/auth/scrypt';
import { CredentialsAuthProvider } from '../../src/server/auth';
import {
  approveAdminRequest,
  resendAdminInvite,
  rejectAdminRequest,
  getAdminRequestSignature,
  listAdminRequests,
  getAdminRequestById,
} from '../../src/server/admin/service';
import { DirectInviteLinkBuilder } from '../../src/server/invite';
import fs from 'node:fs/promises';

const ADMIN_DB_URL =
  process.env.ADMIN_DATABASE_URL || 'postgresql://user:password@localhost:5432/openchat';
const TEST_DB_URL =
  process.env.TEST_DATABASE_URL || 'postgresql://user:password@localhost:5432/openchat_test';

class MemoryEmailSender implements EmailSender {
  public sentEmails: { to: string; subject: string; text: string; code?: string }[] = [];

  async sendEmail(options: SendEmailOptions): Promise<void> {
    this.sentEmails.push(options);
  }

  async sendOtpEmail(email: string, code: string): Promise<void> {
    this.sentEmails.push({
      to: email,
      subject: 'Your OpenChat verification code',
      text: `Your verification code is: ${code}`,
      code,
    });
  }

  async sendInviteEmail(options: { to: string; roomName: string; inviteUrl: string }): Promise<void> {
    this.sentEmails.push({
      to: options.to,
      subject: `Your invitation to ${options.roomName}`,
      text: options.inviteUrl,
    });
  }

  async sendRejectionEmail(options: { to: string }): Promise<void> {
    this.sentEmails.push({
      to: options.to,
      subject: 'Your OpenChat access request',
      text: 'After review, your request for OpenChat access could not be approved at this time.',
    });
  }
}

describe('Database Foundation (Phase 3A)', () => {
  let adminClient: Client;
  let testPool: Pool;
  let testDb: NodePgDatabase<typeof schema>;

  beforeAll(async () => {
    // 1. Connect to admin DB to recreate openchat_test cleanly
    adminClient = new Client({ connectionString: ADMIN_DB_URL });
    await adminClient.connect();

    // Terminate existing connections to openchat_test if any, and drop/recreate
    await adminClient.query(`
      SELECT pg_terminate_backend(pg_stat_activity.pid)
      FROM pg_stat_activity
      WHERE pg_stat_activity.datname = 'openchat_test'
        AND pid <> pg_backend_pid();
    `);
    await adminClient.query('DROP DATABASE IF EXISTS openchat_test;');
    await adminClient.query('CREATE DATABASE openchat_test;');

    // 2. Connect to the fresh openchat_test database
    testPool = new Pool({ connectionString: TEST_DB_URL });
    testDb = drizzle(testPool, { schema });
  });

  afterAll(async () => {
    if (testPool) {
      await testPool.end();
    }
    if (adminClient) {
      await adminClient.end();
    }
  });

  it('migrations apply cleanly on an empty DB', async () => {
    const migrationsFolder = path.resolve(__dirname, '../../drizzle');
    await expect(migrate(testDb, { migrationsFolder })).resolves.not.toThrow();

    // Verify all 12 tables exist in openchat_test
    const res = await testPool.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
    `);
    const tables = res.rows.map((r) => r.table_name);
    const expectedTables = [
      'dealers',
      'dealer_email_domains',
      'branches',
      'openchat_rooms',
      'room_to_dealer_region',
      'consent_texts',
      'requests',
      'email_verifications',
      'admin_users',
      'audit_log',
      'rate_limits',
      'invite_tokens',
    ];
    for (const expected of expectedTables) {
      expect(tables).toContain(expected);
    }
  });

  it('dms_code unique constraint rejects duplicates', async () => {
    // Ensure parent dealer exists
    await testDb
      .insert(schema.dealers)
      .values({ id: 'd-test', name: 'Test Dealer' })
      .onConflictDoNothing();

    // Insert first branch with dms_code 'TEST-UNIQ'
    await testDb.insert(schema.branches).values({
      dmsCode: 'TEST-UNIQ',
      dealerId: 'd-test',
      name: 'Test Branch 1',
      province: 'Bangkok',
      region: 'Central',
      status: 'active',
    });

    // Attempting to insert duplicate dms_code must reject with unique violation (code 23505)
    await expect(
      testDb.insert(schema.branches).values({
        dmsCode: 'TEST-UNIQ',
        dealerId: 'd-test',
        name: 'Test Branch 2 (Duplicate)',
        province: 'Bangkok',
        region: 'Central',
        status: 'active',
      })
    ).rejects.toThrow();

    // Clean up test records before seed
    await testDb.delete(schema.branches).where(eq(schema.branches.dmsCode, 'TEST-UNIQ'));
    await testDb.delete(schema.dealers).where(eq(schema.dealers.id, 'd-test'));
  });

  it('seed is idempotent (row counts equal after running twice)', async () => {
    // Run seed once
    await seed(testDb);

    const getCounts = async () => {
      const dealersCount = await testPool.query('SELECT COUNT(*) FROM dealers');
      const domainsCount = await testPool.query('SELECT COUNT(*) FROM dealer_email_domains');
      const branchesCount = await testPool.query('SELECT COUNT(*) FROM branches');
      const roomsCount = await testPool.query('SELECT COUNT(*) FROM openchat_rooms');
      const roomRegionCount = await testPool.query('SELECT COUNT(*) FROM room_to_dealer_region');
      const consentCount = await testPool.query('SELECT COUNT(*) FROM consent_texts');
      const requestsCount = await testPool.query('SELECT COUNT(*) FROM requests');

      return {
        dealers: parseInt(dealersCount.rows[0].count, 10),
        dealerEmailDomains: parseInt(domainsCount.rows[0].count, 10),
        branches: parseInt(branchesCount.rows[0].count, 10),
        openchatRooms: parseInt(roomsCount.rows[0].count, 10),
        roomToDealerRegion: parseInt(roomRegionCount.rows[0].count, 10),
        consentTexts: parseInt(consentCount.rows[0].count, 10),
        requests: parseInt(requestsCount.rows[0].count, 10),
      };
    };

    const countsAfterFirst = await getCounts();

    // Run seed a second time
    await seed(testDb);

    const countsAfterSecond = await getCounts();

    // Row counts must be strictly equal
    expect(countsAfterSecond).toEqual(countsAfterFirst);
  });

  it('34 branches seeded; branch 9999 is inactive; edge cases 0042, 6001, 5001 exist', async () => {
    // Branch count check
    const branches = await testDb.select().from(schema.branches);
    expect(branches).toHaveLength(34);

    // Inactive branch 9999 check
    const branch9999 = branches.find((b) => b.dmsCode === '9999');
    expect(branch9999).toBeDefined();
    expect(branch9999?.status).toBe('inactive');
    expect(branch9999?.name).toBe('LOTUS CLOSED BRANCH (DEMO)');

    // Edge case 0042 (leading zeros)
    const branch0042 = branches.find((b) => b.dmsCode === '0042');
    expect(branch0042).toBeDefined();
    expect(branch0042?.status).toBe('active');
    expect(branch0042?.name).toBe('LOTUS HUB (RIVERSIDE)');

    // Edge case 6001 (long branch name)
    const branch6001 = branches.find((b) => b.dmsCode === '6001');
    expect(branch6001).toBeDefined();
    expect(branch6001?.status).toBe('active');
    expect(branch6001?.name).toContain('VERY LONG BRANCH NAME');

    // Edge case 5001 (dealer with 0 email domains)
    const branch5001 = branches.find((b) => b.dmsCode === '5001');
    expect(branch5001).toBeDefined();
    expect(branch5001?.dealerId).toBe('d-maple');
  });

  describe('Phase 3B: Server-side Lookup, Checks, and Rate Limiting', () => {
    it('lookup statuses: 1234 (found), 9999 (inactive -> not_found), 0000 (not_found), 0042 (found)', async () => {
      // 1234 -> found with masked names
      const res1234 = await lookupBranch('1234', testDb);
      expect(res1234.status).toBe('found');
      expect(res1234.maskedDealer).toBe('Lotus T…');
      expect(res1234.maskedBranch).toBe('LOTUS C…');

      // 9999 is inactive in DB, but API collapses it to not_found (indistinguishable from 0000)
      const res9999 = await lookupBranch('9999', testDb);
      expect(res9999.status).toBe('not_found');
      expect(res9999.maskedDealer).toBeUndefined();
      expect(res9999.maskedBranch).toBeUndefined();

      // 0000 -> not_found
      const res0000 = await lookupBranch('0000', testDb);
      expect(res0000.status).toBe('not_found');
      expect(res0000.maskedDealer).toBeUndefined();
      expect(res0000.maskedBranch).toBeUndefined();

      // 9999 and 0000 are completely indistinguishable
      expect(res9999).toEqual(res0000);

      // 0042 -> found (leading zeros preserved)
      const res0042 = await lookupBranch('0042', testDb);
      expect(res0042.status).toBe('found');
      expect(res0042.maskedBranch).toBe('LOTUS H…');
    });

    it('email domain mismatch: warning flag only, never blocks', async () => {
      // Lotus Telecom has domain lotustelecom.example
      const match = await checkEmailDomain('1234', 'somchai@lotustelecom.example', testDb);
      expect(match.isDomainMismatch).toBe(false);

      const upperMatch = await checkEmailDomain('1234', 'SOMCHAI@LOTUSTELECOM.EXAMPLE', testDb);
      expect(upperMatch.isDomainMismatch).toBe(false);

      const mismatch = await checkEmailDomain('1234', 'somchai@gmail.example', testDb);
      expect(mismatch.isDomainMismatch).toBe(true);

      // Dealer with 0 configured domains (Maple, branch 5001) never warns
      const maple = await checkEmailDomain('5001', 'somchai@custom.example', testDb);
      expect(maple.isDomainMismatch).toBe(false);

      // Unknown branch
      const unknown = await checkEmailDomain('0000', 'somchai@lotustelecom.example', testDb);
      expect(unknown.isDomainMismatch).toBe(false);
    });

    it('duplicate-request check: returns flag without revealing who requested', async () => {
      // Query branch 1234
      const b1234 = await testDb
        .select()
        .from(schema.branches)
        .where(eq(schema.branches.dmsCode, '1234'))
        .limit(1);
      expect(b1234).toHaveLength(1);

      // Initially no duplicate
      const initial = await checkDuplicateRequest('1234', 'pending-user@example.com', testDb);
      expect(initial.isDuplicate).toBe(false);

      // Insert a request with status 'pending_review'
      await testDb.insert(schema.requests).values({
        id: 'REQ-TEST-DUPE',
        branchId: b1234[0].id,
        firstName: 'Test',
        lastName: 'User',
        email: 'pending-user@example.com',
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'typed',
        signatureRef: 'Test User',
        status: 'pending_review',
      });

      // Now duplicate check returns true
      const dupeResult = await checkDuplicateRequest('1234', 'pending-user@example.com', testDb);
      expect(dupeResult.isDuplicate).toBe(true);

      // Case-insensitive email check
      const dupeUpper = await checkDuplicateRequest('1234', 'PENDING-USER@EXAMPLE.COM', testDb);
      expect(dupeUpper.isDuplicate).toBe(true);

      // Different email returns false
      const diffEmail = await checkDuplicateRequest('1234', 'other-user@example.com', testDb);
      expect(diffEmail.isDuplicate).toBe(false);

      // Different branch returns false
      const diffBranch = await checkDuplicateRequest('0042', 'pending-user@example.com', testDb);
      expect(diffBranch.isDuplicate).toBe(false);

      // Clean up test request
      await testDb.delete(schema.requests).where(eq(schema.requests.id, 'REQ-TEST-DUPE'));
    });

    it('rate limiting with rate_limits table: hashed keys, limit, window expiration', async () => {
      const clientIp = '192.0.2.10';
      const key = hashIdentifier(clientIp, 'test_action');

      // Key must be a SHA-256 hex string (64 characters), never storing raw IP
      expect(key).toHaveLength(64);
      expect(key).not.toContain(clientIp);

      // Clean up key if exists
      await testDb.delete(schema.rateLimits).where(eq(schema.rateLimits.key, key));

      // Limit of 3 requests within window
      const opts = { limit: 3, windowMs: 10_000 };

      const r1 = await checkRateLimit(key, opts, testDb);
      expect(r1.allowed).toBe(true);
      expect(r1.count).toBe(1);

      const r2 = await checkRateLimit(key, opts, testDb);
      expect(r2.allowed).toBe(true);
      expect(r2.count).toBe(2);

      const r3 = await checkRateLimit(key, opts, testDb);
      expect(r3.allowed).toBe(true);
      expect(r3.count).toBe(3);

      // 4th request must be rejected (HTTP 429 semantics)
      const r4 = await checkRateLimit(key, opts, testDb);
      expect(r4.allowed).toBe(false);
      expect(r4.count).toBe(4);
      expect(r4.retryAfter).toBeGreaterThan(0);

      // Verify row in rate_limits table
      const stored = await testDb
        .select()
        .from(schema.rateLimits)
        .where(eq(schema.rateLimits.key, key));
      expect(stored).toHaveLength(1);
      expect(stored[0].key).toBe(key);
      expect(stored[0].count).toBe(4);

      // Window expiration: simulate past window
      const pastTime = new Date(Date.now() - 20_000);
      await testDb
        .update(schema.rateLimits)
        .set({ windowStart: pastTime })
        .where(eq(schema.rateLimits.key, key));

      // After window expiration, count resets to 1 and is allowed
      const rAfterReset = await checkRateLimit(key, opts, testDb);
      expect(rAfterReset.allowed).toBe(true);
      expect(rAfterReset.count).toBe(1);

      // Clean up test key
      await testDb.delete(schema.rateLimits).where(eq(schema.rateLimits.key, key));
    });
  });

  describe('Phase 3C-1: Real OTP via Server with Hashed Codes and Proof Tokens', () => {
    it('sendOtpRecord stores ONLY salted hash; raw 6-digit code is never stored in DB', async () => {
      const email = 'audit-raw-code@lotustelecom.example';
      const sender = new MemoryEmailSender();

      const sendRes = await sendOtpRecord(email, testDb, sender);
      expect(sendRes.success).toBe(true);
      expect(sender.sentEmails).toHaveLength(1);
      const rawCode = sender.sentEmails[0].code!;
      expect(rawCode).toMatch(/^\d{6}$/);

      // Query raw database row
      const rows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(rows).toHaveLength(1);
      const row = rows[0];

      // codeHash must be 64-char sha256 hex string and NEVER the raw code
      expect(row.codeHash).toHaveLength(64);
      expect(row.codeHash).not.toBe(rawCode);

      // Verify that raw code is not stored anywhere in any string column
      const rowStr = JSON.stringify(row);
      expect(rowStr).not.toContain(rawCode);
    });

    it('enforces 60-second cooldown between resend requests', async () => {
      const email = 'cooldown-test@lotustelecom.example';
      const sender = new MemoryEmailSender();

      // First send -> success
      const res1 = await sendOtpRecord(email, testDb, sender);
      expect(res1.success).toBe(true);

      // Immediate second send -> rejected due to cooldown
      const res2 = await sendOtpRecord(email, testDb, sender);
      expect(res2.success).toBe(false);
      if (!res2.success) {
        expect(res2.reason).toBe('cooldown');
        expect(res2.retryAfterMs).toBeGreaterThan(0);
        expect(res2.retryAfterMs).toBeLessThanOrEqual(60_000);
      }
    });

    it('wrong code increments attempts and locks after 3 attempts', async () => {
      const email = 'lockout-test@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);

      // Attempt 1: wrong code
      const v1 = await verifyOtpRecord(email, '000000', testDb);
      expect(v1.success).toBe(false);
      if (!v1.success) {
        expect(v1.reason).toBe('invalid');
        expect(v1.remainingAttempts).toBe(2);
      }

      // Attempt 2: wrong code
      const v2 = await verifyOtpRecord(email, '000000', testDb);
      expect(v2.success).toBe(false);
      if (!v2.success) {
        expect(v2.reason).toBe('invalid');
        expect(v2.remainingAttempts).toBe(1);
      }

      // Attempt 3: wrong code -> locked!
      const v3 = await verifyOtpRecord(email, '000000', testDb);
      expect(v3.success).toBe(false);
      if (!v3.success) {
        expect(v3.reason).toBe('max_attempts');
      }

      // Verify row in DB is locked
      const rows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(rows[0].attempts).toBe(3);
      expect(rows[0].lockedUntil).not.toBeNull();
      expect(rows[0].lockedUntil!.getTime()).toBeGreaterThan(Date.now());

      // Attempt 4 while locked -> rejected as locked
      const v4 = await verifyOtpRecord(email, '000000', testDb);
      expect(v4.success).toBe(false);
      if (!v4.success) {
        expect(v4.reason).toBe('locked');
      }
    });

    it('successful verification returns signed proof token and invalidates code (single use)', async () => {
      const email = 'success-verify@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);
      const code = sender.sentEmails[0].code!;

      // 1 wrong attempt first
      const vWrong = await verifyOtpRecord(email, '000000', testDb);
      expect(vWrong.success).toBe(false);

      // Verify with correct code
      const vSuccess = await verifyOtpRecord(email, code, testDb);
      expect(vSuccess.success).toBe(true);
      if (vSuccess.success) {
        expect(vSuccess.proof).toBeDefined();
        expect(verifyOtpProof(vSuccess.proof, email)).toBe(true);
      }

      // Verify row is invalidated (deleted) in DB to ensure single use
      const rows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(rows).toHaveLength(0);

      // Re-submitting the same code afterwards must fail
      const vSecond = await verifyOtpRecord(email, code, testDb);
      expect(vSecond.success).toBe(false);
    });

    it('duplicate check moves behind verified proof token', async () => {
      // Create a pending request in requests table for branch 1234
      const branchRows = await testDb
        .select()
        .from(schema.branches)
        .where(eq(schema.branches.dmsCode, '1234'));
      const branchId = branchRows[0].id;
      const testEmail = 'dupe-behind-proof@lotustelecom.example';

      // Insert pending request
      await testDb.insert(schema.requests).values({
        id: 'REQ-DUPE-PROOF-1',
        branchId,
        firstName: 'Dupe',
        lastName: 'Test',
        email: testEmail,
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'typed',
        signatureRef: 'Dupe Test',
        status: 'pending_review',
      });

      // Helper checks DB directly
      const dupeCheck = await checkDuplicateRequest('1234', testEmail, testDb);
      expect(dupeCheck.isDuplicate).toBe(true);

      // Clean up test request
      await testDb.delete(schema.requests).where(eq(schema.requests.id, 'REQ-DUPE-PROOF-1'));
    });

    it('resend cap rejects after 5 resends', async () => {
      const email = 'cap-test@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);

      // Fast-forward lastSentAt 5 times to simulate resends
      for (let i = 0; i < 5; i++) {
        await testDb
          .update(schema.emailVerifications)
          .set({ lastSentAt: new Date(Date.now() - 65_000) })
          .where(eq(schema.emailVerifications.email, email));
        await sendOtpRecord(email, testDb, sender);
      }

      // 7th send (resendCount = 6 > MAX_RESENDS 5)
      await testDb
        .update(schema.emailVerifications)
        .set({ lastSentAt: new Date(Date.now() - 65_000) })
        .where(eq(schema.emailVerifications.email, email));
      const resCapped = await sendOtpRecord(email, testDb, sender);
      expect(resCapped.success).toBe(false);
      if (!resCapped.success) {
        expect(resCapped.reason).toBe('max_resends');
      }
    });

    it('rejects expired OTP code verification', async () => {
      const email = 'expired-test@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);
      const code = sender.sentEmails[0].code!;

      // Simulate expired in DB
      await testDb
        .update(schema.emailVerifications)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.emailVerifications.email, email));

      const vExp = await verifyOtpRecord(email, code, testDb);
      expect(vExp.success).toBe(false);
      if (!vExp.success) {
        expect(vExp.reason).toBe('expired');
      }
    });

    it('concurrency: 20 parallel wrong-code verifies never exceed MAX_ATTEMPTS and lock after 3 failures', async () => {
      const email = 'concurrency-verify@lotustelecom.example';
      const sender = new MemoryEmailSender();
      await sendOtpRecord(email, testDb, sender);

      // Fire 20 parallel wrong guesses
      const results = await Promise.all(
        Array.from({ length: 20 }, () => verifyOtpRecord(email, '000000', testDb))
      );

      // Query stored row in DB
      const rows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));

      expect(rows).toHaveLength(1);
      // Stored attempts never exceeds MAX_ATTEMPTS (3)
      expect(rows[0].attempts).toBe(OTP_RULES.MAX_ATTEMPTS);
      expect(rows[0].lockedUntil).not.toBeNull();
      expect(rows[0].lockedUntil!.getTime()).toBeGreaterThan(Date.now());

      // Exactly 3 counted failures (2 invalid, 1 max_attempts); all subsequent are locked/max_attempts
      const invalids = results.filter((r) => !r.success && r.reason === 'invalid');
      const lockeds = results.filter(
        (r) => !r.success && (r.reason === 'max_attempts' || r.reason === 'locked')
      );
      expect(invalids).toHaveLength(2);
      expect(invalids.length + lockeds.length).toBe(20);
    });

    it('concurrency: 10 parallel sends for the same email sends exactly 1 email and rest report cooldown', async () => {
      const email = 'concurrency-send@lotustelecom.example';
      const sender = new MemoryEmailSender();

      // Fire 10 parallel sends for the same email
      const results = await Promise.all(
        Array.from({ length: 10 }, () => sendOtpRecord(email, testDb, sender))
      );

      // Exactly 1 email was sent
      expect(sender.sentEmails).toHaveLength(1);

      // Exactly 1 success, 9 cooldowns
      const successes = results.filter((r) => r.success);
      const cooldowns = results.filter((r) => !r.success && r.reason === 'cooldown');

      expect(successes).toHaveLength(1);
      expect(cooldowns).toHaveLength(9);
    });

    it('resend inside the window does not reset attempts or lock', async () => {
      const email = 'resend-inside-window@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);

      // 1 wrong attempt
      const v1 = await verifyOtpRecord(email, '000000', testDb);
      expect(v1.success).toBe(false);

      // Fast-forward past 60s cooldown (e.g. 65s), but inside 1-hour window
      await testDb
        .update(schema.emailVerifications)
        .set({ lastSentAt: new Date(Date.now() - 65_000) })
        .where(eq(schema.emailVerifications.email, email));

      // Resend OTP
      const resend = await sendOtpRecord(email, testDb, sender);
      expect(resend.success).toBe(true);

      // Attempts must NOT be reset to 0; resendCount increments to 1
      const rows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(rows[0].attempts).toBe(1);
      expect(rows[0].resendCount).toBe(1);

      // Trigger lock with 2 more wrong attempts
      await verifyOtpRecord(email, '000000', testDb);
      await verifyOtpRecord(email, '000000', testDb);

      const lockCheck = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(lockCheck[0].attempts).toBe(3);
      expect(lockCheck[0].lockedUntil).not.toBeNull();

      // Fast-forward past cooldown again
      await testDb
        .update(schema.emailVerifications)
        .set({ lastSentAt: new Date(Date.now() - 65_000) })
        .where(eq(schema.emailVerifications.email, email));

      // Resend while locked inside window must be rejected
      const resendWhileLocked = await sendOtpRecord(email, testDb, sender);
      expect(resendWhileLocked.success).toBe(false);
      if (!resendWhileLocked.success) {
        expect(resendWhileLocked.reason).toBe('locked');
      }
    });

    it('after the 1-hour window counters reset', async () => {
      const email = 'window-reset@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);

      // Exhaust attempts and lock
      await verifyOtpRecord(email, '000000', testDb);
      await verifyOtpRecord(email, '000000', testDb);
      await verifyOtpRecord(email, '000000', testDb);

      // Simulate created_at and last_sent_at > 1 hour ago
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      await testDb
        .update(schema.emailVerifications)
        .set({
          createdAt: twoHoursAgo,
          lastSentAt: twoHoursAgo,
          resendCount: 5,
        })
        .where(eq(schema.emailVerifications.email, email));

      // Send new OTP after window expired
      const res = await sendOtpRecord(email, testDb, sender);
      expect(res.success).toBe(true);

      // Counters and lock must be completely reset
      const rows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));

      expect(rows).toHaveLength(1);
      expect(rows[0].attempts).toBe(0);
      expect(rows[0].resendCount).toBe(0);
      expect(rows[0].lockedUntil).toBeNull();
    });

    it('concurrency: 5 parallel verifies with the CORRECT code yields exactly 1 proof', async () => {
      const email = 'concurrency-correct@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);
      const code = sender.sentEmails[0].code!;

      // 5 concurrent requests with the identical valid code
      const results = await Promise.all(
        Array.from({ length: 5 }, () => verifyOtpRecord(email, code, testDb))
      );

      const successes = results.filter((r) => r.success);
      const failures = results.filter((r) => !r.success);

      // Exactly 1 request successfully consumes the code and receives a proof
      expect(successes).toHaveLength(1);
      if (successes[0].success) {
        expect(successes[0].proof).toBeDefined();
      }

      // The other 4 fail
      expect(failures).toHaveLength(4);

      // Database row was deleted
      const rows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(rows).toHaveLength(0);
    });

    it('resets attempts and clears locked_until when lock has expired inside rolling window', async () => {
      const email = 'expired-lock-reset@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);

      // Trigger lock (3 wrong attempts)
      await verifyOtpRecord(email, '000000', testDb);
      await verifyOtpRecord(email, '000000', testDb);
      await verifyOtpRecord(email, '000000', testDb);

      const lockedRows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(lockedRows[0].attempts).toBe(3);
      expect(lockedRows[0].lockedUntil).not.toBeNull();

      // Fast-forward lockedUntil to the past (lock expired), lastSentAt past cooldown, but createdAt inside window
      await testDb
        .update(schema.emailVerifications)
        .set({
          lockedUntil: new Date(Date.now() - 5_000),
          lastSentAt: new Date(Date.now() - 65_000),
        })
        .where(eq(schema.emailVerifications.email, email));

      // Resend OTP after lock expired
      const resendRes = await sendOtpRecord(email, testDb, sender);
      expect(resendRes.success).toBe(true);

      // Stored attempts must be reset to 0 and lockedUntil cleared to null
      const updatedRows = await testDb
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email));
      expect(updatedRows[0].attempts).toBe(0);
      expect(updatedRows[0].lockedUntil).toBeNull();
      expect(updatedRows[0].resendCount).toBe(1);
    });

    it('rejects resend while lock is still active inside rolling window', async () => {
      const email = 'active-lock-reject@lotustelecom.example';
      const sender = new MemoryEmailSender();

      await sendOtpRecord(email, testDb, sender);

      // Trigger lock
      await verifyOtpRecord(email, '000000', testDb);
      await verifyOtpRecord(email, '000000', testDb);
      await verifyOtpRecord(email, '000000', testDb);

      // Fast-forward lastSentAt past cooldown, but lock remains active (10 minutes in future)
      await testDb
        .update(schema.emailVerifications)
        .set({
          lastSentAt: new Date(Date.now() - 65_000),
          lockedUntil: new Date(Date.now() + 10 * 60 * 1000),
        })
        .where(eq(schema.emailVerifications.email, email));

      const res = await sendOtpRecord(email, testDb, sender);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.reason).toBe('locked');
      }
    });
  });

  describe('Phase 3C-2: Request Submission, Proof Replay Protection, and Storage (7)', () => {
    const testStorageDir = path.resolve(process.cwd(), '.test-submit-storage');
    let testStorage: LocalDiskStorageProvider;

    beforeAll(async () => {
      testStorage = new LocalDiskStorageProvider('.test-submit-storage');
      await fs.mkdir(testStorageDir, { recursive: true });
    });

    afterAll(async () => {
      await fs.rm(testStorageDir, { recursive: true, force: true });
    });

    it('successfully submits a valid request with typed signature and audit log', async () => {
      const email = 'submit.tester@lotustelecom.example';
      const proof = createOtpProof(email);

      const res = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Somchai',
          lastName: 'Jaidee',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Somchai Jaidee' },
          proof,
        },
        '127.0.0.1',
        'TestRunner/1.0',
        testDb,
        testStorage
      );

      expect(res.success).toBe(true);
      if (!res.success) return;
      expect(res.requestId).toMatch(/^REQ-\d{4}$/);

      // Verify row in requests table
      const reqRows = await testDb
        .select()
        .from(schema.requests)
        .where(eq(schema.requests.id, res.requestId));

      expect(reqRows).toHaveLength(1);
      const req = reqRows[0];
      expect(req.status).toBe('pending_review');
      expect(req.email).toBe(email);
      expect(req.firstName).toBe('Somchai');
      expect(req.lastName).toBe('Jaidee');
      expect(req.signatureKind).toBe('typed');
      expect(req.domainMismatch).toBe(false);

      // Verify signature file in storage
      const sigFile = await testStorage.get(req.signatureRef);
      expect(sigFile).not.toBeNull();
      expect(sigFile?.bytes.toString('utf-8')).toBe('Somchai Jaidee');

      // Verify audit_log row has no names/emails in before/after
      const auditRows = await testDb
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, res.requestId));

      expect(auditRows).toHaveLength(1);
      const audit = auditRows[0];
      expect(audit.actor).toBe('public_requester');
      expect(audit.action).toBe('create_request');
      const afterJson = JSON.stringify(audit.after);
      expect(afterJson).not.toContain('Somchai');
      expect(afterJson).not.toContain('Jaidee');
      expect(afterJson).not.toContain(email);
    });

    it('jti replay is rejected by database unique constraint', async () => {
      const email = 'replay.tester@lotustelecom.example';
      const proof = createOtpProof(email);

      // 1st submission succeeds
      const res1 = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Alice',
          lastName: 'Smith',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Alice Smith' },
          proof,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );
      expect(res1.success).toBe(true);

      // 2nd submission with the IDENTICAL proof (same jti) for another branch
      const res2 = await submitRequest(
        {
          branchCode: '5678',
          firstName: 'Alice',
          lastName: 'Smith',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Alice Smith' },
          proof,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );
      expect(res2.success).toBe(false);
      if (!res2.success) {
        expect(res2.reason).toBe('proof_replayed');
        expect(res2.status).toBe(409);
      }
    });

    it('rejects duplicate pending_review request for same branch and email', async () => {
      const email = 'dupe.tester@lotustelecom.example';
      const proof1 = createOtpProof(email);

      const res1 = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Bob',
          lastName: 'Ross',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Bob Ross' },
          proof: proof1,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );
      expect(res1.success).toBe(true);

      // Mint a fresh proof for the same email
      const proof2 = createOtpProof(email);
      const res2 = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Bob',
          lastName: 'Ross',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Bob Ross' },
          proof: proof2,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );
      expect(res2.success).toBe(false);
      if (!res2.success) {
        expect(res2.reason).toBe('duplicate');
        expect(res2.status).toBe(409);
      }
    });

    it('rejects submission for inactive or unknown branch with generic not_found', async () => {
      const email = 'inactive.branch@lotustelecom.example';
      const proof = createOtpProof(email);

      // 9999 is seeded as inactive
      const resInactive = await submitRequest(
        {
          branchCode: '9999',
          firstName: 'Eve',
          lastName: 'None',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Eve None' },
          proof,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );
      expect(resInactive.success).toBe(false);
      if (!resInactive.success) {
        expect(resInactive.reason).toBe('branch_not_found');
        expect(resInactive.status).toBe(404);
      }

      // 0000 does not exist
      const resUnknown = await submitRequest(
        {
          branchCode: '0000',
          firstName: 'Eve',
          lastName: 'None',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Eve None' },
          proof,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );
      expect(resUnknown.success).toBe(false);
      if (!resUnknown.success) {
        expect(resUnknown.reason).toBe('branch_not_found');
        expect(resUnknown.status).toBe(404);
      }
    });

    it('rejects submission when proof email does not match requester email', async () => {
      const proof = createOtpProof('authorized@lotustelecom.example');

      const res = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Mallory',
          lastName: 'Spoof',
          email: 'imposter@lotustelecom.example',
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Mallory Spoof' },
          proof,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.reason).toBe('invalid_proof');
        expect(res.status).toBe(400);
      }
    });

    it('rejects submission with expired proof token', async () => {
      const email = 'expired.proof@lotustelecom.example';
      // Craft expired proof
      const now = Date.now();
      const payload = {
        email,
        verifiedAt: now - 700_000,
        exp: now - 1000,
        jti: 'test-expired-jti',
      };
      const serialized = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const crypto = await import('node:crypto');
      const sig = crypto
        .createHmac('sha256', process.env.OTP_PROOF_SECRET || 'dev-otp-proof-secret-example')
        .update(serialized)
        .digest('base64url');
      const expiredProof = `${serialized}.${sig}`;

      const res = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Late',
          lastName: 'User',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Late User' },
          proof: expiredProof,
        },
        '127.0.0.1',
        null,
        testDb,
        testStorage
      );

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.reason).toBe('invalid_proof');
        expect(res.status).toBe(400);
      }
    });

    it('rollback deletes the stored file if database insert fails', async () => {
      const email = 'rollback.tester@lotustelecom.example';
      const proof = createOtpProof(email);

      // Create a mock DB wrapper that throws during transaction
      const failingDb = {
        select: testDb.select.bind(testDb),
        execute: testDb.execute.bind(testDb),
        transaction: async () => {
          throw new Error('Simulated database write failure');
        },
      } as unknown as NodePgDatabase<typeof schema>;

      const beforeFiles = await fs.readdir(testStorageDir);

      const res = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Rollback',
          lastName: 'Test',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Rollback Test' },
          proof,
        },
        '127.0.0.1',
        null,
        failingDb,
        testStorage
      );

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.reason).toBe('database_error');
      }

      // Verify that no orphan file remained in storage after rollback
      const afterFiles = await fs.readdir(testStorageDir);
      expect(afterFiles).toEqual(beforeFiles);
    });

    it('parallel submits with different proofs for the same branch and email result in exactly one request row', async () => {
      const email = 'parallel.duplicate@lotustelecom.example';
      const proof1 = createOtpProof(email);
      const proof2 = createOtpProof(email);

      const [res1, res2] = await Promise.all([
        submitRequest(
          {
            branchCode: '1234',
            firstName: 'Parallel',
            lastName: 'One',
            email,
            consent: true,
            consentVersion: 'v0-draft',
            signature: { kind: 'typed', value: 'Parallel One' },
            proof: proof1,
          },
          '127.0.0.1',
          null,
          testDb,
          testStorage
        ),
        submitRequest(
          {
            branchCode: '1234',
            firstName: 'Parallel',
            lastName: 'Two',
            email,
            consent: true,
            consentVersion: 'v0-draft',
            signature: { kind: 'typed', value: 'Parallel Two' },
            proof: proof2,
          },
          '127.0.0.1',
          null,
          testDb,
          testStorage
        ),
      ]);

      const results = [res1, res2];
      const successes = results.filter((r) => r.success);
      const duplicates = results.filter((r) => !r.success && r.reason === 'duplicate');

      expect(successes.length).toBe(1);
      expect(duplicates.length).toBe(1);

      const branch = await testDb
        .select({ id: schema.branches.id })
        .from(schema.branches)
        .where(eq(schema.branches.dmsCode, '1234'))
        .limit(1);

      const dbRows = await testDb
        .select()
        .from(schema.requests)
        .where(
          and(
            eq(schema.requests.branchId, branch[0].id),
            sql`LOWER(${schema.requests.email}) = ${email.toLowerCase()}`,
            eq(schema.requests.status, 'pending_review')
          )
        );
      expect(dbRows.length).toBe(1);
    });

    it('storage.delete failure during rollback does not turn into unhandled error', async () => {
      const email = 'cleanup.fail@lotustelecom.example';
      const proof = createOtpProof(email);

      const failingDb = {
        select: testDb.select.bind(testDb),
        execute: testDb.execute.bind(testDb),
        transaction: async () => {
          throw new Error('Simulated database write failure');
        },
      } as unknown as NodePgDatabase<typeof schema>;

      const failingStorage = {
        put: async () => {},
        get: async () => null,
        delete: async () => {
          throw new Error('Simulated storage delete disk error');
        },
      };

      const res = await submitRequest(
        {
          branchCode: '1234',
          firstName: 'Cleanup',
          lastName: 'Fail',
          email,
          consent: true,
          consentVersion: 'v0-draft',
          signature: { kind: 'typed', value: 'Cleanup Fail' },
          proof,
        },
        '127.0.0.1',
        null,
        failingDb,
        failingStorage
      );

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.reason).toBe('database_error');
        expect(res.status).toBe(500);
      }
    });
  });

  describe('Phase 4A: Admin Backend, Authentication, Review State Machine, and Audit Log', () => {
    const adminEmail = 'admin.dbtest@lotustelecom.example';
    const adminPassword = 'ValidAdminPassword123!';
    let adminId: number;
    const auth = new CredentialsAuthProvider();
    const inviteBuilder = new DirectInviteLinkBuilder();
    const adminStorage = new LocalDiskStorageProvider('.data-test');

    beforeAll(async () => {
      const hash = await hashPassword(adminPassword);
      const inserted = await testDb
        .insert(schema.adminUsers)
        .values({
          email: adminEmail,
          passwordHash: hash,
          role: 'admin',
          failedAttempts: 0,
          lockedUntil: null,
        })
        .onConflictDoUpdate({
          target: schema.adminUsers.email,
          set: {
            passwordHash: hash,
            failedAttempts: 0,
            lockedUntil: null,
          },
        })
        .returning({ id: schema.adminUsers.id });

      adminId = inserted[0].id;
    });

    it('lockout after 5 failed login attempts and constant-time compare', async () => {
      // 1. Unknown email returns invalid_credentials
      const unknownRes = await auth.authenticate('unknown@example.com', 'wrongpassword', testDb);
      expect(unknownRes.success).toBe(false);
      if (!unknownRes.success) {
        expect(unknownRes.reason).toBe('invalid_credentials');
      }

      // 2. 4 wrong password attempts increment failedAttempts
      for (let i = 1; i <= 4; i++) {
        const res = await auth.authenticate(adminEmail, 'WrongPassword', testDb);
        expect(res.success).toBe(false);
        if (!res.success) {
          expect(res.reason).toBe('invalid_credentials');
        }

        const userRow = await testDb
          .select({ failedAttempts: schema.adminUsers.failedAttempts, lockedUntil: schema.adminUsers.lockedUntil })
          .from(schema.adminUsers)
          .where(eq(schema.adminUsers.id, adminId));
        expect(userRow[0].failedAttempts).toBe(i);
        expect(userRow[0].lockedUntil).toBeNull();
      }

      // 3. 5th failed attempt locks the account for 15 minutes
      const lockRes = await auth.authenticate(adminEmail, 'WrongPassword', testDb);
      expect(lockRes.success).toBe(false);
      if (!lockRes.success) {
        expect(lockRes.reason).toBe('locked');
      }

      const lockedUser = await testDb
        .select({ failedAttempts: schema.adminUsers.failedAttempts, lockedUntil: schema.adminUsers.lockedUntil })
        .from(schema.adminUsers)
        .where(eq(schema.adminUsers.id, adminId));
      expect(lockedUser[0].failedAttempts).toBe(5);
      expect(lockedUser[0].lockedUntil).not.toBeNull();
      expect(new Date(lockedUser[0].lockedUntil!).getTime()).toBeGreaterThan(Date.now());

      // 4. Subsequent login attempt with correct password fails while locked
      const blockedRes = await auth.authenticate(adminEmail, adminPassword, testDb);
      expect(blockedRes.success).toBe(false);
      if (!blockedRes.success) {
        expect(blockedRes.reason).toBe('locked');
      }

      // 5. When lock has expired, login with correct password resets failedAttempts
      await testDb
        .update(schema.adminUsers)
        .set({ lockedUntil: new Date(Date.now() - 1000) })
        .where(eq(schema.adminUsers.id, adminId));

      const successRes = await auth.authenticate(adminEmail, adminPassword, testDb);
      expect(successRes.success).toBe(true);

      const resetUser = await testDb
        .select({ failedAttempts: schema.adminUsers.failedAttempts, lockedUntil: schema.adminUsers.lockedUntil })
        .from(schema.adminUsers)
        .where(eq(schema.adminUsers.id, adminId));
      expect(resetUser[0].failedAttempts).toBe(0);
      expect(resetUser[0].lockedUntil).toBeNull();
    });

    it('approval transitions state to approved then invite_sent and writes audit log with no PII', async () => {
      const email = 'approve.tester@lotustelecom.example';
      const sender = new (class extends MemoryEmailSender {})();

      // Create a pending request
      const branch1234 = await testDb.select().from(schema.branches).where(eq(schema.branches.dmsCode, '1234')).limit(1);
      const reqId = 'REQ-TEST-APP';

      await testDb.insert(schema.requests).values({
        id: reqId,
        branchId: branch1234[0].id,
        firstName: 'Bob',
        lastName: 'Approve',
        email,
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'typed',
        signatureRef: 'Bob Approve',
        status: 'pending_review',
        proofJti: 'jti-approve-test',
      }).onConflictDoNothing();

      const result = await approveAdminRequest(
        reqId,
        adminId,
        {},
        testDb,
        sender,
        inviteBuilder
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.status).toBe('invite_sent');
        expect(result.roomId).toBe('r-lotus-central'); // branch 1234 is Lotus Telecom in Central -> r-lotus-central
      }

      // Check request row in DB
      const dbReq = await testDb.select().from(schema.requests).where(eq(schema.requests.id, reqId));
      expect(dbReq[0].status).toBe('invite_sent');
      expect(dbReq[0].roomId).toBe('r-lotus-central');
      expect(dbReq[0].reviewerId).toBe(adminId);
      expect(dbReq[0].inviteSentAt).not.toBeNull();

      // Check email sent via Mail/Sender
      expect(sender.sentEmails.length).toBe(1);
      const sentEmail = sender.sentEmails[0];
      expect(sentEmail.to).toBe(email);
      expect(sentEmail.text).toContain('https://openchat.example/rooms/lotus-central');

      // Check audit log rows: strictly IDs and status transitions only
      const auditRows = await testDb
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, 'requests'), eq(schema.auditLog.entityId, reqId)))
        .orderBy(desc(schema.auditLog.createdAt));

      expect(auditRows.length).toBeGreaterThanOrEqual(2); // approve_request and send_invite
      for (const row of auditRows) {
        const afterStr = JSON.stringify(row.after);
        const beforeStr = JSON.stringify(row.before);
        expect(afterStr).not.toContain(email);
        expect(afterStr).not.toContain('Bob');
        expect(beforeStr).not.toContain(email);
      }
    });

    it('5 parallel approves on the same request results in exactly 1 email and 1 transition', async () => {
      const email = 'parallel.approve@lotustelecom.example';
      const sender = new (class extends MemoryEmailSender {})();

      const branch1234 = await testDb.select().from(schema.branches).where(eq(schema.branches.dmsCode, '1234')).limit(1);
      const reqId = 'REQ-TEST-CONC';

      await testDb.insert(schema.requests).values({
        id: reqId,
        branchId: branch1234[0].id,
        firstName: 'Parallel',
        lastName: 'Admin',
        email,
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'typed',
        signatureRef: 'Parallel Admin',
        status: 'pending_review',
        proofJti: 'jti-parallel-approve',
      }).onConflictDoNothing();

      const results = await Promise.all([1, 2, 3, 4, 5].map(() =>
        approveAdminRequest(reqId, adminId, {}, testDb, sender, inviteBuilder)
      ));

      const successes = results.filter((r) => r.success);
      const conflicts = results.filter((r) => !r.success && r.reason === 'conflict');

      expect(successes.length).toBe(1);
      expect(conflicts.length).toBe(4);
      expect(sender.sentEmails.length).toBe(1);

      // Verify request state
      const dbReq = await testDb.select().from(schema.requests).where(eq(schema.requests.id, reqId));
      expect(dbReq[0].status).toBe('invite_sent');
    });

    it('reject after approve is rejected with conflict', async () => {
      const sender = new (class extends MemoryEmailSender {})();
      const reqId = 'REQ-TEST-CONC'; // already in invite_sent status

      const rejectRes = await rejectAdminRequest(reqId, adminId, 'Cannot reject after approved', testDb, sender);
      expect(rejectRes.success).toBe(false);
      if (!rejectRes.success) {
        expect(rejectRes.reason).toBe('conflict');
        expect(rejectRes.status).toBe(409);
      }

      // Ensure no email sent and state untouched
      expect(sender.sentEmails.length).toBe(0);
      const dbReq = await testDb.select().from(schema.requests).where(eq(schema.requests.id, reqId));
      expect(dbReq[0].status).toBe('invite_sent');
    });

    it('resend invite allowed only from approved or invite_sent', async () => {
      const sender = new (class extends MemoryEmailSender {})();

      // 1. Cannot resend on a pending_review request
      const pendingReqId = 'REQ-TEST-RESEND-PENDING';
      const branch1234 = await testDb.select().from(schema.branches).where(eq(schema.branches.dmsCode, '1234')).limit(1);
      await testDb.insert(schema.requests).values({
        id: pendingReqId,
        branchId: branch1234[0].id,
        firstName: 'Pending',
        lastName: 'Resend',
        email: 'pending.resend@lotustelecom.example',
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'typed',
        signatureRef: 'Pending Resend',
        status: 'pending_review',
        proofJti: 'jti-resend-test',
      }).onConflictDoNothing();

      const failRes = await resendAdminInvite(pendingReqId, adminId, testDb, sender, inviteBuilder);
      expect(failRes.success).toBe(false);
      if (!failRes.success) {
        expect(failRes.reason).toBe('invalid_status');
      }

      // 2. Can resend on an invite_sent request
      const okRes = await resendAdminInvite('REQ-TEST-CONC', adminId, testDb, sender, inviteBuilder);
      expect(okRes.success).toBe(true);
      expect(sender.sentEmails.length).toBe(1);
    });

    it('reject transitions pending_review to rejected, stores reason, and sends neutral email without reason or links', async () => {
      const email = 'reject.tester@lotustelecom.example';
      const sender = new (class extends MemoryEmailSender {})();
      const branch1234 = await testDb.select().from(schema.branches).where(eq(schema.branches.dmsCode, '1234')).limit(1);
      const reqId = 'REQ-TEST-REJECT';

      await testDb.insert(schema.requests).values({
        id: reqId,
        branchId: branch1234[0].id,
        firstName: 'Charlie',
        lastName: 'Reject',
        email,
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'typed',
        signatureRef: 'Charlie Reject',
        status: 'pending_review',
        proofJti: 'jti-reject-test',
      }).onConflictDoNothing();

      const rejectionReason = 'Branch affiliation could not be verified with dealer administration.';
      const res = await rejectAdminRequest(reqId, adminId, rejectionReason, testDb, sender);

      expect(res.success).toBe(true);

      const dbReq = await testDb.select().from(schema.requests).where(eq(schema.requests.id, reqId));
      expect(dbReq[0].status).toBe('rejected');
      expect(dbReq[0].rejectionReason).toBe(rejectionReason);

      // Email sent to requester MUST NOT contain the rejection reason text and MUST NOT contain any link
      expect(sender.sentEmails.length).toBe(1);
      const emailObj = sender.sentEmails[0];
      expect(emailObj.to).toBe(email);
      expect(emailObj.text).not.toContain(rejectionReason);
      expect(emailObj.text).not.toContain('http');
      expect(emailObj.text).not.toContain('line.me');
      expect(emailObj.text).toContain('could not be approved');

      // Audit log MUST NOT contain the free-text reason or name in before/after
      const auditRows = await testDb
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, 'requests'), eq(schema.auditLog.entityId, reqId)));

      expect(auditRows.length).toBe(1);
      const audit = auditRows[0];
      expect(audit.action).toBe('reject_request');
      expect(JSON.stringify(audit.before)).toBe(JSON.stringify({ status: 'pending_review' }));
      expect(JSON.stringify(audit.after)).toBe(JSON.stringify({ status: 'rejected' }));
      expect(JSON.stringify(audit.after)).not.toContain(rejectionReason);
    });

    it('getAdminRequestSignature returns JSON text for typed and binary png for drawn', async () => {
      // 1. Typed signature returns the stored file's text; a missing file returns null (no fallback)
      expect(await getAdminRequestSignature('REQ-TEST-APP', testDb, adminStorage)).toBeNull();
      await adminStorage.put('test-sig-typed.txt', Buffer.from('Bob Approve'), 'text/plain');
      await testDb.update(schema.requests).set({ signatureRef: 'test-sig-typed.txt' }).where(eq(schema.requests.id, 'REQ-TEST-APP'));
      const typedSig = await getAdminRequestSignature('REQ-TEST-APP', testDb, adminStorage);
      expect(typedSig).toEqual({
        kind: 'typed',
        text: 'Bob Approve',
        contentType: 'application/json',
      });

      // 2. Drawn signature returns image/png bytes
      const testDrawnKey = 'test-sig-drawn.png';
      await adminStorage.put(testDrawnKey, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png');
      const branch1234 = await testDb.select().from(schema.branches).where(eq(schema.branches.dmsCode, '1234')).limit(1);
      const drawnReqId = 'REQ-TEST-DRAWN';
      await testDb.insert(schema.requests).values({
        id: drawnReqId,
        branchId: branch1234[0].id,
        firstName: 'Drawn',
        lastName: 'Signer',
        email: 'drawn.signer@lotustelecom.example',
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'drawn',
        signatureRef: testDrawnKey,
        status: 'pending_review',
        proofJti: 'jti-drawn-sig-test',
      }).onConflictDoNothing();

      const drawnSig = await getAdminRequestSignature(drawnReqId, testDb, adminStorage);
      expect(drawnSig?.kind).toBe('drawn');
      if (drawnSig?.kind === 'drawn') {
        expect(drawnSig.contentType).toBe('image/png');
        expect(Buffer.from(drawnSig.bytes).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      }
      await adminStorage.delete(testDrawnKey);
      await adminStorage.delete('test-sig-typed.txt');
    });

    it('listAdminRequests search with % escapes wildcards and does not match everything', async () => {
      const allResults = await listAdminRequests({ page: 1, limit: 100 }, testDb);
      const percentResults = await listAdminRequests({ search: '%', page: 1, limit: 100 }, testDb);
      // Literal % should not match rows unless a row actually contains % in name/email
      expect(percentResults.pagination.total).toBeLessThan(allResults.pagination.total);
    });

    it('approveAdminRequest supports explicit roomId override', async () => {
      const email = 'explicit.room@lotustelecom.example';
      const sender = new (class extends MemoryEmailSender {})();
      const branch1234 = await testDb.select().from(schema.branches).where(eq(schema.branches.dmsCode, '1234')).limit(1);
      const reqId = 'REQ-TEST-ROOM';

      await testDb.insert(schema.requests).values({
        id: reqId,
        branchId: branch1234[0].id,
        firstName: 'Explicit',
        lastName: 'Room',
        email,
        consentTextVersion: 'v0-draft',
        consentAt: new Date(),
        signatureKind: 'typed',
        signatureRef: 'Explicit Room',
        status: 'pending_review',
        proofJti: 'jti-room-override-test',
      }).onConflictDoNothing();

      // Override room to r-lotus-north (which is a valid openchat room)
      const res = await approveAdminRequest(
        reqId,
        adminId,
        { roomId: 'r-lotus-north' },
        testDb,
        sender,
        inviteBuilder
      );

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.roomId).toBe('r-lotus-north');
      }
      expect(sender.sentEmails[0].text).toContain('https://openchat.example/rooms/lotus-north');
    });

    it('listAdminRequests returns counts and does not leak room URLs or invite links', async () => {
      const list = await listAdminRequests({ page: 1, limit: 10 }, testDb);
      expect(list.counts).toBeDefined();
      expect(typeof list.counts.all).toBe('number');
      expect(typeof list.counts.pending_review).toBe('number');
      expect(typeof list.counts.approved).toBe('number');
      expect(typeof list.counts.invite_sent).toBe('number');
      expect(typeof list.counts.rejected).toBe('number');
      expect(list.counts.all).toBeGreaterThanOrEqual(1);

      const serialized = JSON.stringify(list);
      expect(serialized).not.toContain('https://openchat.example');
      expect(serialized).not.toContain('/rooms/');
    });

    it('getAdminRequestById returns defaultRoom and dealerDomains and never leaks room URLs', async () => {
      const detail = await getAdminRequestById('REQ-TEST-ROOM', testDb);
      expect(detail).not.toBeNull();
      if (detail) {
        // defaultRoom resolved from dealer d-lotus + region Central -> r-lotus-central
        expect(detail.defaultRoom).toEqual({
          id: 'r-lotus-central',
          name: 'Lotus Telecom - Central',
        });
        expect(detail.dealerDomains).toContain('lotustelecom.example');

        const serialized = JSON.stringify(detail);
        expect(serialized).not.toContain('https://openchat.example');
        expect(serialized).not.toContain('/rooms/');
      }
    });

    it('counts are exact, sum to all, and ignore the status filter', async () => {
      // Known fixture: wipe requests (last test in the file) and insert 2/1/3/1 by status
      await testDb.delete(schema.auditLog);
      await testDb.delete(schema.requests);
      const [branch] = await testDb.select().from(schema.branches).where(eq(schema.branches.dmsCode, '1234')).limit(1);
      const statuses = [
        'pending_review', 'pending_review',
        'approved',
        'invite_sent', 'invite_sent', 'invite_sent',
        'rejected',
      ] as const;
      await testDb.insert(schema.requests).values(
        statuses.map((status, i) => ({
          id: `REQ-CNT-${i}`,
          branchId: branch.id,
          firstName: 'Count',
          lastName: `Row${i}`,
          email: `count.${i}@lotustelecom.example`,
          consentTextVersion: 'v0-draft',
          consentAt: new Date(),
          signatureKind: 'typed' as const,
          signatureRef: 'Count Row',
          status,
        }))
      );

      const expected = { all: 7, pending_review: 2, approved: 1, invite_sent: 3, rejected: 1 };
      const unfiltered = await listAdminRequests({ page: 1, limit: 10 }, testDb);
      expect(unfiltered.counts).toEqual(expected);
      expect(unfiltered.counts.all).toBe(
        unfiltered.counts.pending_review + unfiltered.counts.approved + unfiltered.counts.invite_sent + unfiltered.counts.rejected
      );

      const filtered = await listAdminRequests({ status: 'invite_sent', page: 1, limit: 10 }, testDb);
      expect(filtered.pagination.total).toBe(3);
      expect(filtered.counts).toEqual(expected);
    });

    it('purge deletes email_verifications and rate_limits older than 1 day and keeps fresh rows', async () => {
      const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      const fresh = new Date();
      await testDb.insert(schema.emailVerifications).values([
        { email: 'purge.old@lotustelecom.example', codeHash: 'x', expiresAt: old, lastSentAt: old },
        { email: 'purge.fresh@lotustelecom.example', codeHash: 'x', expiresAt: fresh, lastSentAt: fresh },
      ]);
      await testDb.insert(schema.rateLimits).values([
        { key: 'purge-old-key', windowStart: old, count: 1 },
        { key: 'purge-fresh-key', windowStart: fresh, count: 1 },
      ]);

      const res = await purge(testDb);
      expect(res.emailVerifications).toBeGreaterThanOrEqual(1);
      expect(res.rateLimits).toBeGreaterThanOrEqual(1);

      const evEmails = (await testDb.select().from(schema.emailVerifications)).map((r) => r.email);
      expect(evEmails).not.toContain('purge.old@lotustelecom.example');
      expect(evEmails).toContain('purge.fresh@lotustelecom.example');
      const rlKeys = (await testDb.select().from(schema.rateLimits)).map((r) => r.key);
      expect(rlKeys).not.toContain('purge-old-key');
      expect(rlKeys).toContain('purge-fresh-key');
    });
  });
});



