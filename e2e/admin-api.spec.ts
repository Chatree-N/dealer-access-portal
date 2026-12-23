import { test, expect } from '@playwright/test';
import { Client } from 'pg';
import path from 'path';
import fs from 'fs';
import { deleteRequestsWhere } from './helpers/cleanup';

const DB_URL = process.env.DATABASE_URL || 'postgresql://user:password@localhost:5432/openchat';
const ADMIN_EMAIL = 'admin.e2e@lotustelecom.example';
const ADMIN_PASSWORD = 'E2EAdminPassword123!';
const ADMIN_HASH =
  'scrypt$16384$8$1$689b1ce5d93799ba6d9686b0a4f3fc1c$5f47516e2ca64e23a601edf83835acd186e19ed3ec4f2ff882e9f60b7812a07262724eea46c5d6ac32988c941d31b87fa69002dd30ee5256f17ad7b6d0e77773';
const ORIGIN = 'http://localhost:3100';

test.describe('Admin Backend API End-to-End Tests (Phase 4A)', () => {
  test.describe.configure({ mode: 'serial' });

  let adminId: number;
  let sessionCookie = '';
  let branchId: number;

  const uniqueSuffix = Math.random().toString(36).substring(2, 10);
  const approveEmail = `requester.approve.${uniqueSuffix}@lotustelecom.example`;
  const rejectEmail = `requester.reject.${uniqueSuffix}@lotustelecom.example`;
  const approveEmptyEmail = `requester.empty.${uniqueSuffix}@lotustelecom.example`;
  const approveRoomEmail = `requester.room.${uniqueSuffix}@lotustelecom.example`;
  const approveBadEmail = `requester.bad.${uniqueSuffix}@lotustelecom.example`;

  const reqIdApprove = `REQ-APP-${uniqueSuffix}`;
  const reqIdReject = `REQ-REJ-${uniqueSuffix}`;
  const reqIdApproveEmpty = `REQ-EMPTY-${uniqueSuffix}`;
  const reqIdApproveRoom = `REQ-ROOM-${uniqueSuffix}`;
  const reqIdApproveBad = `REQ-BAD-${uniqueSuffix}`;

  const sigRefDrawn = `sig-drawn-${uniqueSuffix}.png`;
  const sigRefEmpty = `sig-empty-${uniqueSuffix}.png`;
  const sigRefRoom = `sig-room-${uniqueSuffix}.png`;
  const sigRefBad = `sig-bad-${uniqueSuffix}.png`;

  const jtiApprove = `jti-app-${uniqueSuffix}`;
  const jtiReject = `jti-rej-${uniqueSuffix}`;
  const jtiEmpty = `jti-empty-${uniqueSuffix}`;
  const jtiRoom = `jti-room-${uniqueSuffix}`;
  const jtiBad = `jti-bad-${uniqueSuffix}`;

  const allReqIds = [reqIdApprove, reqIdReject, reqIdApproveEmpty, reqIdApproveRoom, reqIdApproveBad];
  const sigRefTyped = `sig-typed-${uniqueSuffix}.txt`;
  const allSigFiles = [sigRefDrawn, sigRefEmpty, sigRefRoom, sigRefBad, sigRefTyped];

  test.beforeAll(async () => {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();

    // 1. Seed admin user in database
    const adminRes = await client.query(
      `INSERT INTO admin_users (email, password_hash, role, failed_attempts, locked_until)
       VALUES ($1, $2, 'admin', 0, NULL)
       ON CONFLICT (email) DO UPDATE
       SET password_hash = $2, failed_attempts = 0, locked_until = NULL
       RETURNING id`,
      [ADMIN_EMAIL, ADMIN_HASH]
    );
    adminId = adminRes.rows[0].id;

    // 2. Lookup branch 1234
    const branchRes = await client.query(`SELECT id FROM branches WHERE dms_code = '1234' LIMIT 1`);
    branchId = branchRes.rows[0].id;

    // 3. Write dummy signature PNG files to storage directory (.data-test)
    const storageDir = path.resolve(process.cwd(), process.env.STORAGE_DIR || '.data-test');
    await fs.promises.mkdir(storageDir, { recursive: true });
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    for (const sigFile of allSigFiles) {
      await fs.promises.writeFile(path.join(storageDir, sigFile), sigFile === sigRefTyped ? 'Test Rejectee' : pngBuffer);
    }

    // 4. Insert test requests
    await client.query(
      `INSERT INTO requests (
         id, branch_id, first_name, last_name, email,
         consent_text_version, consent_at, signature_kind, signature_ref,
         status, proof_jti, domain_mismatch
       ) VALUES
       ($1, $2, 'Test', 'Approvee', $3, 'v0-draft', NOW(), 'drawn', $4, 'pending_review', $5, false),
       ($6, $2, 'Test', 'Rejectee', $7, 'v0-draft', NOW(), 'typed', $21, 'pending_review', $8, false),
       ($9, $2, 'Test', 'EmptyBody', $10, 'v0-draft', NOW(), 'drawn', $11, 'pending_review', $12, false),
       ($13, $2, 'Test', 'RoomOverride', $14, 'v0-draft', NOW(), 'drawn', $15, 'pending_review', $16, false),
       ($17, $2, 'Test', 'BadJson', $18, 'v0-draft', NOW(), 'drawn', $19, 'pending_review', $20, false)`,
      [
        reqIdApprove,
        branchId,
        approveEmail,
        sigRefDrawn,
        jtiApprove,
        reqIdReject,
        rejectEmail,
        jtiReject,
        reqIdApproveEmpty,
        approveEmptyEmail,
        sigRefEmpty,
        jtiEmpty,
        reqIdApproveRoom,
        approveRoomEmail,
        sigRefRoom,
        jtiRoom,
        reqIdApproveBad,
        approveBadEmail,
        sigRefBad,
        jtiBad,
        sigRefTyped,
      ]
    );

    await client.end();
  });

  test.afterAll(async () => {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();

    // Clean up created requests and audit logs
    await client.query(`DELETE FROM audit_log WHERE entity_id = ANY($1::text[])`, [allReqIds]);
    await client.query(`DELETE FROM requests WHERE id = ANY($1::text[])`, [allReqIds]);
    await deleteRequestsWhere(client, `email LIKE $1`, `%.${uniqueSuffix}@lotustelecom.example`);
    await client.query(`DELETE FROM email_verifications WHERE email LIKE $1`, [`%.${uniqueSuffix}@lotustelecom.example`]);
    await client.query(`DELETE FROM admin_users WHERE email LIKE 'admin.e2e@%'`);

    // Clean up signature files
    const storageDir = path.resolve(process.cwd(), process.env.STORAGE_DIR || '.data-test');
    for (const sigFile of allSigFiles) {
      try {
        await fs.promises.unlink(path.join(storageDir, sigFile));
      } catch {}
    }

    await client.end();
  });

  test('POST /api/admin/login authenticates and returns signed session cookie', async ({ request }) => {
    // 1. Wrong password returns 401
    const badRes = await request.post('/api/admin/login', {
      headers: {
        origin: ORIGIN,
      },
      data: {
        email: ADMIN_EMAIL,
        password: 'IncorrectPassword!',
      },
    });
    expect(badRes.status()).toBe(401);

    // 2. Correct password returns 200 and Set-Cookie
    const loginRes = await request.post('/api/admin/login', {
      headers: {
        origin: ORIGIN,
      },
      data: {
        email: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
      },
    });
    expect(loginRes.status()).toBe(200);

    const body = await loginRes.json();
    expect(body.success).toBe(true);
    expect(body.user.email).toBe(ADMIN_EMAIL);

    // Extract session cookie from header
    const setCookie = loginRes.headers()['set-cookie'];
    expect(setCookie).toBeDefined();
    expect(setCookie).toContain('admin_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');

    sessionCookie = setCookie.split(';')[0];
  });

  test('GET /api/admin/me returns authenticated admin identity', async ({ request }) => {
    const meRes = await request.get('/api/admin/me', {
      headers: {
        cookie: sessionCookie,
      },
    });
    expect(meRes.status()).toBe(200);

    const data = await meRes.json();
    expect(data.user.email).toBe(ADMIN_EMAIL);
    expect(data.user.id).toBe(adminId);
  });

  test('GET /api/admin/requests lists requests with pagination and filters', async ({ request }) => {
    const listRes = await request.get('/api/admin/requests?branchCode=1234&page=1&limit=10', {
      headers: {
        cookie: sessionCookie,
      },
    });
    expect(listRes.status()).toBe(200);

    const data = await listRes.json();
    expect(data.requests).toBeDefined();
    expect(Array.isArray(data.requests)).toBe(true);
    expect(data.pagination.page).toBe(1);

    // Assert counts are returned over all requests
    expect(data.counts).toBeDefined();
    expect(typeof data.counts.all).toBe('number');
    expect(typeof data.counts.pending_review).toBe('number');
    expect(typeof data.counts.approved).toBe('number');
    expect(typeof data.counts.invite_sent).toBe('number');
    expect(typeof data.counts.rejected).toBe('number');
    expect(data.counts.all).toBeGreaterThanOrEqual(1);

    // Assert no room URLs or invite links leaked in list response
    const listText = JSON.stringify(data);
    expect(listText).not.toContain('https://openchat.example');
    expect(listText).not.toContain('/rooms/');

    // Assert signatureRef or raw signature bytes are NOT exposed in list view
    for (const item of data.requests) {
      expect(item.signatureRef).toBeUndefined();
    }
  });

  test('GET /api/admin/requests validates status filter and search term escaping', async ({ request }) => {
    // 1. Invalid status value returns 400 with { reason: 'invalid_status' }
    const invalidStatusRes = await request.get('/api/admin/requests?status=invalid_status', {
      headers: {
        cookie: sessionCookie,
      },
    });
    expect(invalidStatusRes.status()).toBe(400);
    const errBody = await invalidStatusRes.json();
    expect(errBody.reason).toBe('invalid_status');

    // 2. Search with "%" wildcard escapes correctly and does not match all rows
    const searchPercentRes = await request.get('/api/admin/requests?search=%', {
      headers: {
        cookie: sessionCookie,
      },
    });
    expect(searchPercentRes.status()).toBe(200);
    const percentData = await searchPercentRes.json();
    expect(percentData.pagination.total).toBe(0);
  });

  test('GET /api/admin/requests/[id] returns detail, domainMismatch, defaultRoom, dealerDomains, and audit trail', async ({ request }) => {
    const detailRes = await request.get(`/api/admin/requests/${reqIdApprove}`, {
      headers: {
        cookie: sessionCookie,
      },
    });
    expect(detailRes.status()).toBe(200);

    const data = await detailRes.json();
    expect(data.id).toBe(reqIdApprove);
    expect(data.branchCode).toBe('1234');
    expect(data.email).toBe(approveEmail);
    expect(data.domainMismatch).toBe(false);
    expect(Array.isArray(data.auditTrail)).toBe(true);

    // Assert defaultRoom is resolved with name only, never url
    expect(data.defaultRoom).toEqual({
      id: 'r-lotus-central',
      name: 'Lotus Telecom - Central',
    });
    expect((data.defaultRoom as { url?: string }).url).toBeUndefined();

    // Assert dealerDomains is populated
    expect(Array.isArray(data.dealerDomains)).toBe(true);
    expect(data.dealerDomains).toContain('lotustelecom.example');

    // Assert no room URLs or invite links are leaked in detail response
    const detailText = JSON.stringify(data);
    expect(detailText).not.toContain('https://openchat.example');
    expect(detailText).not.toContain('/rooms/');
  });

  test('GET /api/admin/requests/[id]/signature returns PNG stream with CSP for drawn and JSON for typed', async ({ request }) => {
    // 1. Drawn signature: binary PNG stream with security headers incl. CSP
    const drawnRes = await request.get(`/api/admin/requests/${reqIdApprove}/signature`, {
      headers: {
        cookie: sessionCookie,
      },
    });
    expect(drawnRes.status()).toBe(200);

    const drawnHeaders = drawnRes.headers();
    expect(drawnHeaders['content-type']).toBe('image/png');
    expect(drawnHeaders['x-content-type-options']).toBe('nosniff');
    expect(drawnHeaders['cache-control']).toBe('private, no-store');
    expect(drawnHeaders['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(drawnHeaders['content-disposition']).toBe('inline');

    const bodyBuffer = await drawnRes.body();
    expect(bodyBuffer.length).toBeGreaterThan(0);
    // PNG magic bytes
    expect(bodyBuffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

    // 2. Typed signature: application/json shape { kind: 'typed', text: '<string>' }
    const typedRes = await request.get(`/api/admin/requests/${reqIdReject}/signature`, {
      headers: {
        cookie: sessionCookie,
      },
    });
    expect(typedRes.status()).toBe(200);
    expect(typedRes.headers()['content-type']).toContain('application/json');

    const typedJson = await typedRes.json();
    expect(typedJson).toEqual({
      kind: 'typed',
      text: 'Test Rejectee',
    });
  });

  test('POST /api/admin/requests/[id]/approve supports empty body, explicit roomId, and rejects invalid JSON', async ({ request }) => {
    // 1. Invalid non-empty JSON body returns 400
    const badJsonRes = await request.post(`/api/admin/requests/${reqIdApproveBad}/approve`, {
      headers: {
        cookie: sessionCookie,
        origin: ORIGIN,
        'content-type': 'application/json',
      },
      data: 'invalid json content {',
    });
    expect(badJsonRes.status()).toBe(400);

    // 2. Empty body (no data) succeeds with default mapped room URL
    const emptyApproveRes = await request.post(`/api/admin/requests/${reqIdApproveEmpty}/approve`, {
      headers: {
        cookie: sessionCookie,
        origin: ORIGIN,
      },
    });
    expect(emptyApproveRes.status()).toBe(200);
    const emptyBody = await emptyApproveRes.json();
    expect(emptyBody.success).toBe(true);
    expect(emptyBody.status).toBe('invite_sent');
    expect(emptyBody.roomId).toBe('r-lotus-central');

    // 3. Explicit roomId in body overrides the room assignment
    const roomApproveRes = await request.post(`/api/admin/requests/${reqIdApproveRoom}/approve`, {
      headers: {
        cookie: sessionCookie,
        origin: ORIGIN,
        'content-type': 'application/json',
      },
      data: {
        roomId: 'r-lotus-central',
      },
    });
    expect(roomApproveRes.status()).toBe(200);
    const roomBody = await roomApproveRes.json();
    expect(roomBody.success).toBe(true);
    expect(roomBody.status).toBe('invite_sent');
    expect(roomBody.roomId).toBe('r-lotus-central');
  });

  test('POST /api/admin/requests/[id]/approve approves request and delivers room URL via Mailpit only', async ({ request }) => {
    const approveRes = await request.post(`/api/admin/requests/${reqIdApprove}/approve`, {
      headers: {
        cookie: sessionCookie,
        origin: ORIGIN,
      },
      data: {},
    });

    expect(approveRes.status()).toBe(200);
    const body = await approveRes.json();
    expect(body.success).toBe(true);
    expect(body.status).toBe('invite_sent');

    // 1. Verify Mailpit received an invite email containing the room URL
    let inviteEmailText = '';
    await expect.poll(async () => {
      const res = await request.get('http://localhost:8025/api/v1/messages');
      const data = await res.json();
      const msg = data.messages?.find((m: { To?: Array<{ Address: string }> }) =>
        m.To?.some((t) => t.Address.toLowerCase() === approveEmail.toLowerCase())
      );
      if (msg) {
        // Fetch raw message
        const msgDetail = await request.get(`http://localhost:8025/api/v1/message/${msg.ID}`);
        const detailJson = await msgDetail.json();
        inviteEmailText = detailJson.Text || '';
      }
      return inviteEmailText;
    }).toContain('https://openchat.example/rooms/lotus-central');

    expect(inviteEmailText).toContain('Your request to join');

    // 2. GREP CHECK: Assert public pages and public API responses still contain NO room URL
    // Public home page
    const pageRes = await request.get('/');
    const pageHtml = await pageRes.text();
    expect(pageHtml).not.toContain('openchat.example/rooms');
    expect(pageHtml).not.toContain('line.me/ti/g2');

    // Public lookup endpoint
    const lookupRes = await request.post('/api/branch/lookup', {
      data: { branchCode: '1234' },
    });
    const lookupJson = await lookupRes.text();
    expect(lookupJson).not.toContain('openchat.example/rooms');
    expect(lookupJson).not.toContain('line.me');

    // Public checks endpoint
    const checksRes = await request.post('/api/checks', {
      data: { branchCode: '1234', email: 'test@lotustelecom.example' },
    });
    const checksJson = await checksRes.text();
    expect(checksJson).not.toContain('openchat.example/rooms');
    expect(checksJson).not.toContain('line.me');
  });

  test('POST /api/admin/requests/[id]/reject rejects request with neutral email without reason or links', async ({ request }) => {
    const rejectionReason = 'Branch code 1234 employment documentation was incomplete.';
    const rejectRes = await request.post(`/api/admin/requests/${reqIdReject}/reject`, {
      headers: {
        cookie: sessionCookie,
        origin: ORIGIN,
      },
      data: {
        reason: rejectionReason,
      },
    });

    expect(rejectRes.status()).toBe(200);
    const body = await rejectRes.json();
    expect(body.success).toBe(true);
    expect(body.status).toBe('rejected');

    // Verify Mailpit received a rejection email without reason text and without links
    let rejectEmailText = '';
    await expect.poll(async () => {
      const res = await request.get('http://localhost:8025/api/v1/messages');
      const data = await res.json();
      const msg = data.messages?.find((m: { To?: Array<{ Address: string }> }) =>
        m.To?.some((t) => t.Address.toLowerCase() === rejectEmail.toLowerCase())
      );
      if (msg) {
        const msgDetail = await request.get(`http://localhost:8025/api/v1/message/${msg.ID}`);
        const detailJson = await msgDetail.json();
        rejectEmailText = detailJson.Text || '';
      }
      return rejectEmailText;
    }).toContain('could not be approved');

    // Rejection email MUST NOT contain the rejection reason text
    expect(rejectEmailText).not.toContain(rejectionReason);
    expect(rejectEmailText).not.toContain('employment');
    // Rejection email MUST NOT contain any links
    expect(rejectEmailText).not.toContain('http');
    expect(rejectEmailText).not.toContain('openchat.example');
    expect(rejectEmailText).not.toContain('line.me');
  });

  test('POST /api/admin/logout terminates session and clears cookie', async ({ request }) => {
    const logoutRes = await request.post('/api/admin/logout', {
      headers: {
        cookie: sessionCookie,
        origin: ORIGIN,
      },
    });
    expect(logoutRes.status()).toBe(200);

    const setCookie = logoutRes.headers()['set-cookie'];
    expect(setCookie).toBeDefined();
    expect(setCookie).toContain('admin_session=');
    expect(setCookie).toContain('Max-Age=0');

    // Subsequent call to /api/admin/me returns 401
    const clearedCookie = setCookie.split(';')[0];
    const meRes = await request.get('/api/admin/me', {
      headers: {
        cookie: clearedCookie,
      },
    });
    expect(meRes.status()).toBe(401);
  });
});
