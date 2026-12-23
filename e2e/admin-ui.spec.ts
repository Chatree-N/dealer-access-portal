import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { Client } from 'pg';
import fs from 'fs';
import path from 'path';
import { makeDemoSignaturePng } from '../src/db/demo-png';
import { deleteRequestsWhere } from './helpers/cleanup';

const DB_URL = process.env.DATABASE_URL || 'postgresql://user:password@localhost:5432/openchat';
const ADMIN_EMAIL = 'admin.ui@lotustelecom.example';
const ADMIN_PASSWORD = 'E2EAdminPassword123!';
const ADMIN_HASH =
  'scrypt$16384$8$1$689b1ce5d93799ba6d9686b0a4f3fc1c$5f47516e2ca64e23a601edf83835acd186e19ed3ec4f2ff882e9f60b7812a07262724eea46c5d6ac32988c941d31b87fa69002dd30ee5256f17ad7b6d0e77773';
const MAILPIT = 'http://localhost:8025/api/v1';

const sfx = Math.random().toString(36).substring(2, 8);
const mail = (n: string) => `ui.${n}.${sfx}@lotustelecom.example`;
const ids = {
  approve: `REQ-UIA-${sfx}`,
  reject: `REQ-UIR-${sfx}`,
  typed: `REQ-UIT-${sfx}`,
  sent: `REQ-UIS-${sfx}`,
};

test.use({ extraHTTPHeaders: { 'x-forwarded-for': '192.0.2.77' }, viewport: { width: 1440, height: 900 } });

test.describe('Admin UI', () => {
  test.describe.configure({ mode: 'serial' });

  let cookie = { name: '', value: '' };

  test.beforeAll(async ({ request }) => {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    await client.query(
      `INSERT INTO admin_users (email, password_hash, role, failed_attempts, locked_until)
       VALUES ($1, $2, 'admin', 0, NULL)
       ON CONFLICT (email) DO UPDATE SET password_hash = $2, failed_attempts = 0, locked_until = NULL`,
      [ADMIN_EMAIL, ADMIN_HASH]
    );
    const branch = (await client.query(`SELECT id FROM branches WHERE dms_code = '1234' LIMIT 1`)).rows[0].id;

    const storageDir = path.resolve(process.cwd(), process.env.STORAGE_DIR || '.data-test');
    await fs.promises.mkdir(storageDir, { recursive: true });
    const png = makeDemoSignaturePng();
    for (const k of ['approve', 'reject', 'sent'] as const) {
      await fs.promises.writeFile(path.join(storageDir, `ui-${k}-${sfx}.png`), png);
    }
    await fs.promises.writeFile(path.join(storageDir, `ui-typed-${sfx}.txt`), 'Preecha Sombat');

    const rows: [string, string, string, string, string, string, boolean, string | null, string | null][] = [
      // id, email, first, last, kind, ref, mismatch, status, room
      [ids.approve, mail('a'), 'Anchalee', 'Rattana', 'drawn', `ui-approve-${sfx}.png`, false, 'pending_review', null],
      [ids.reject, mail('r'), 'Wirat', 'Suksan', 'drawn', `ui-reject-${sfx}.png`, false, 'pending_review', null],
      [ids.typed, `preecha.${sfx}@mailbox.example`, 'Preecha', 'Sombat', 'typed', `ui-typed-${sfx}.txt`, true, 'pending_review', null],
      [ids.sent, mail('s'), 'Kanda', 'Boonmee', 'drawn', `ui-sent-${sfx}.png`, false, 'invite_sent', 'r-lotus-central'],
    ];
    let offset = 0;
    for (const [id, email, first, last, kind, ref, mismatch, status, room] of rows) {
      await client.query(
        `INSERT INTO requests (id, branch_id, first_name, last_name, email, email_verified_at, consent_text_version,
           consent_at, signature_kind, signature_ref, status, room_id, domain_mismatch, created_at, proof_jti, invite_sent_at)
         VALUES ($1,$2,$3,$4,$5,NOW(),'v0-draft',NOW(),$6,$7,$8::request_status,$9,$10, NOW() + ($11 || ' seconds')::interval, $12,
           CASE WHEN $8::request_status = 'invite_sent' THEN NOW() ELSE NULL END)`,
        [id, branch, first, last, email, kind, ref, status, room, mismatch, String(offset++), `jti-ui-${id}`]
      );
    }
    await client.end();

    const login = await request.post('/api/admin/login', { headers: { origin: 'http://localhost:3100' }, data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    expect(login.status()).toBe(200);
    const c = (await request.storageState()).cookies.find((x) => x.name === 'admin_session');
    cookie = { name: 'admin_session', value: c!.value };
  });

  test.afterAll(async ({ request }) => {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    await deleteRequestsWhere(client, `id LIKE $1`, `REQ-UI_-${sfx}`);
    await client.query(`DELETE FROM admin_users WHERE email = $1`, [ADMIN_EMAIL]);
    await client.end();
    const storageDir = path.resolve(process.cwd(), process.env.STORAGE_DIR || '.data-test');
    for (const f of [`ui-typed-${sfx}.txt`, ...(['approve', 'reject', 'sent'] as const).map((k) => `ui-${k}-${sfx}.png`)]) {
      fs.rmSync(path.join(storageDir, f), { force: true });
    }
    // Remove the Mailpit messages this spec produced
    const res = await request.get(`${MAILPIT}/search?query=${encodeURIComponent(`to:ui.*.${sfx}@lotustelecom.example`)}`);
    const found = (await res.json()).messages ?? [];
    if (found.length > 0) {
      await request.delete(`${MAILPIT}/messages`, { data: { IDs: found.map((m: { ID: string }) => m.ID) } });
    }
  });

  const signedIn = async (page: Page) => {
    await page.context().addCookies([{ ...cookie, url: 'http://localhost:3100' }]);
  };
  const noSeriousAxe = async (page: Page) => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  };

  test('unauthenticated /admin redirects to login', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
    await expect(page.getByRole('link', { name: /admin/i })).toHaveCount(0);
  });

  test('wrong password shows the generic error; login passes axe', async ({ page }) => {
    await page.goto('/admin/login');
    await noSeriousAxe(page);
    await page.getByLabel('Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill('definitely-wrong');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Invalid email or password' })).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/login$/);
  });

  test('list shows rows and counts, passes axe', async ({ page }) => {
    await signedIn(page);
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Access requests' })).toBeVisible();
    await expect(page.getByRole('link', { name: ids.approve })).toBeVisible();
    await expect(page.getByText('Domain mismatch').first()).toBeVisible();

    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    const total = (await client.query(`SELECT count(*)::int AS n FROM requests`)).rows[0].n;
    const pending = (await client.query(`SELECT count(*)::int AS n FROM requests WHERE status='pending_review'`)).rows[0].n;
    await client.end();
    await expect(page.getByRole('button', { name: new RegExp(`^All\\s*${total}$`) })).toBeVisible();
    await expect(page.getByText(`${total} total`)).toBeVisible();
    await expect(page.getByText(`${pending} pending review`).first()).toBeVisible();
    await noSeriousAxe(page);

    // filters live in the URL
    await page.getByRole('button', { name: /^Invite sent/ }).click();
    await expect(page).toHaveURL(/status=invite_sent/);
    await expect(page.getByRole('link', { name: ids.sent })).toBeVisible();
    await expect(page.getByRole('link', { name: ids.approve })).toHaveCount(0);
  });

  test('approve: pending -> invite sent, one email, link never shown', async ({ page, request }) => {
    await signedIn(page);
    await page.goto(`/admin/requests/${ids.approve}`);
    await expect(page.getByRole('heading', { name: ids.approve })).toBeVisible();
    const img = page.getByRole('img', { name: 'Drawn signature' });
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    await noSeriousAxe(page);

    await page.getByRole('button', { name: 'Approve and send invite' }).click();
    const dialog = page.getByRole('dialog', { name: 'Approve and send invite?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Lotus Telecom - Central')).toBeVisible();
    await dialog.getByRole('button', { name: 'Confirm and send' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Invite sent to' })).toBeVisible();
    await expect(page.getByText(/Invite sent on/)).toBeVisible();
    const body = await page.locator('body').innerText();
    expect(body).not.toContain('openchat.example');
    expect(await page.content()).not.toContain('/rooms/');

    await expect
      .poll(async () => {
        const res = await request.get(`${MAILPIT}/search?query=${encodeURIComponent(`to:${mail('a')}`)}`);
        return (await res.json()).messages?.length ?? 0;
      })
      .toBe(1);
  });

  test('reject with a reason -> Rejected', async ({ page }) => {
    await signedIn(page);
    await page.goto(`/admin/requests/${ids.reject}`);
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Reject this request?' });
    const confirm = dialog.getByRole('button', { name: 'Reject request' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Reason (internal only)').fill('Branch code does not match the dealer records.');
    await expect(dialog.getByText('46 / 500 · min 3')).toBeVisible();
    await confirm.click();
    await expect(page.getByText('Rejected · read-only')).toBeVisible();
    await expect(page.getByText('Branch code does not match the dealer records.')).toBeVisible();
  });

  test('typed signature detail with domain mismatch; sign out', async ({ page }) => {
    await signedIn(page);
    await page.goto(`/admin/requests/${ids.typed}`);
    await expect(page.getByText('Preecha Sombat').last()).toBeVisible();
    await expect(page.getByText(/Domain mismatch\. The email domain \(mailbox\.example\)/)).toBeVisible();
    await expect(page.getByText(/registered domains \(lotustelecom\.example, lotus-retail\.example\)/)).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/admin\/login$/);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
  });
});
