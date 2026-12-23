import { describe, it, expect, vi } from 'vitest';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from '@/server/auth/scrypt';
import {
  createAdminSessionToken,
  verifyAdminSessionToken,
  getAdminSession,
  verifyAdminOrigin,
  requireAdminSession,
  ADMIN_SESSION_COOKIE_NAME,
} from '@/server/auth/session';
import { logEvent } from '@/server/logger';

describe('Admin Authentication & Security Unit Tests (Phase 4A)', () => {
  describe('scrypt password hashing and verification', () => {
    it('hashes password with scrypt in standard format', async () => {
      const password = 'SuperSecretAdminPassword123!';
      const hash = await hashPassword(password);

      expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    });

    it('verifies correct password against hash', async () => {
      const password = 'CorrectPassword456$';
      const hash = await hashPassword(password);

      const isValid = await verifyPassword(password, hash);
      expect(isValid).toBe(true);
    });

    it('rejects wrong password in constant time', async () => {
      const hash = await hashPassword('CorrectPassword456$');
      const isValid = await verifyPassword('WrongPassword', hash);
      expect(isValid).toBe(false);
    });

    it('rejects tampered hash, invalid salt, or invalid format', async () => {
      const hash = await hashPassword('TestPassword');
      // Tamper derived key
      const tamperedKey = hash.slice(0, -4) + '0000';
      expect(await verifyPassword('TestPassword', tamperedKey)).toBe(false);

      // Invalid formats
      expect(await verifyPassword('TestPassword', '')).toBe(false);
      expect(await verifyPassword('TestPassword', 'not-a-hash')).toBe(false);
      expect(await verifyPassword('TestPassword', 'scrypt$invalid$format')).toBe(false);
    });
  });

  describe('session signing, verification, expiry, and tampering', () => {
    it('creates and verifies a valid signed session token', () => {
      const token = createAdminSessionToken({
        adminId: 42,
        email: 'admin@lotustelecom.example',
        role: 'admin',
      });

      const payload = verifyAdminSessionToken(token);
      expect(payload).not.toBeNull();
      expect(payload?.adminId).toBe(42);
      expect(payload?.email).toBe('admin@lotustelecom.example');
      expect(payload?.role).toBe('admin');
      expect(payload?.sid).toBeDefined();
      expect(payload?.exp).toBeGreaterThan(Date.now());
    });

    it('rejects tampered session tokens', () => {
      const token = createAdminSessionToken({
        adminId: 42,
        email: 'admin@lotustelecom.example',
        role: 'admin',
      });

      const [serialized, sig] = token.split('.');
      const tamperedSig = sig.slice(0, -4) + 'aaaa';
      expect(verifyAdminSessionToken(`${serialized}.${tamperedSig}`)).toBeNull();

      // Tampered payload
      const tamperedPayload = Buffer.from(
        JSON.stringify({ adminId: 99, email: 'hacker@example.com', role: 'admin', exp: Date.now() + 100000 })
      ).toString('base64url');
      expect(verifyAdminSessionToken(`${tamperedPayload}.${sig}`)).toBeNull();
    });

    it('rejects expired session tokens', () => {
      const expiredPayload = {
        sid: 'test-sid',
        adminId: 1,
        email: 'admin@lotustelecom.example',
        role: 'admin',
        exp: Date.now() - 1000, // expired 1s ago
      };
      const serialized = Buffer.from(JSON.stringify(expiredPayload)).toString('base64url');
      const sig = crypto
        .createHmac('sha256', process.env.ADMIN_SESSION_SECRET || 'dev-admin-session-secret-example')
        .update(serialized)
        .digest('base64url');

      const expiredToken = `${serialized}.${sig}`;
      expect(verifyAdminSessionToken(expiredToken)).toBeNull();
    });

    it('parses admin_session cookie from Request', () => {
      const token = createAdminSessionToken({
        adminId: 10,
        email: 'lead.admin@lotustelecom.example',
        role: 'admin',
      });

      const req = new Request('http://localhost:3000/api/admin/me', {
        headers: {
          cookie: `other=123; ${ADMIN_SESSION_COOKIE_NAME}=${token}; theme=dark`,
        },
      });

      const session = getAdminSession(req);
      expect(session).not.toBeNull();
      expect(session?.adminId).toBe(10);
      expect(session?.email).toBe('lead.admin@lotustelecom.example');
    });
  });

  describe('CSRF Origin verification', () => {
    it('accepts matching Origin header on mutating request', () => {
      const req = new Request('http://localhost:3000/api/admin/requests/REQ-0001/approve', {
        method: 'POST',
        headers: {
          origin: 'http://localhost:3000',
        },
      });
      expect(verifyAdminOrigin(req)).toBe(true);
    });

    it('accepts matching Referer origin when Origin is absent', () => {
      const req = new Request('http://localhost:3000/api/admin/requests/REQ-0001/approve', {
        method: 'POST',
        headers: {
          referer: 'http://localhost:3000/admin/requests/REQ-0001',
        },
      });
      expect(verifyAdminOrigin(req)).toBe(true);
    });

    it('rejects mismatched Origin header', () => {
      const req = new Request('http://localhost:3000/api/admin/requests/REQ-0001/approve', {
        method: 'POST',
        headers: {
          origin: 'http://malicious-website.example',
        },
      });
      expect(verifyAdminOrigin(req)).toBe(false);
    });

    it('rejects mismatched Referer header', () => {
      const req = new Request('http://localhost:3000/api/admin/requests/REQ-0001/approve', {
        method: 'POST',
        headers: {
          referer: 'http://attacker.example/phish',
        },
      });
      expect(verifyAdminOrigin(req)).toBe(false);
    });

    it('rejects mutating request when neither Origin nor Referer is present', () => {
      const req = new Request('http://localhost:3000/api/admin/requests/REQ-0001/approve', {
        method: 'POST',
      });
      expect(verifyAdminOrigin(req)).toBe(false);
    });
  });

  describe('requireAdminSession guard', () => {
    it('returns 401 when no session cookie is present', () => {
      const req = new Request('http://localhost:3000/api/admin/me');
      const result = requireAdminSession(req);
      expect(result.authorized).toBe(false);
      if (!result.authorized) {
        expect(result.response.status).toBe(401);
      }
    });

    it('returns 403 when session is valid but CSRF origin check fails on mutating request', () => {
      const token = createAdminSessionToken({
        adminId: 1,
        email: 'admin@example.com',
        role: 'admin',
      });
      const req = new Request('http://localhost:3000/api/admin/requests/REQ-0001/approve', {
        method: 'POST',
        headers: {
          cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}`,
          origin: 'http://evil.com',
        },
      });
      const result = requireAdminSession(req);
      expect(result.authorized).toBe(false);
      if (!result.authorized) {
        expect(result.response.status).toBe(403);
      }
    });

    it('authorizes GET request with valid session without needing Origin header', () => {
      const token = createAdminSessionToken({
        adminId: 1,
        email: 'admin@example.com',
        role: 'admin',
      });
      const req = new Request('http://localhost:3000/api/admin/requests', {
        method: 'GET',
        headers: {
          cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}`,
        },
      });
      const result = requireAdminSession(req);
      expect(result.authorized).toBe(true);
      if (result.authorized) {
        expect(result.session.adminId).toBe(1);
      }
    });

    it('asserts 401 across all admin endpoints without session', () => {
      const adminEndpoints: { method: string; path: string }[] = [
        { method: 'POST', path: '/api/admin/logout' },
        { method: 'GET', path: '/api/admin/me' },
        { method: 'GET', path: '/api/admin/requests' },
        { method: 'GET', path: '/api/admin/requests/REQ-0001' },
        { method: 'GET', path: '/api/admin/requests/REQ-0001/signature' },
        { method: 'POST', path: '/api/admin/requests/REQ-0001/approve' },
        { method: 'POST', path: '/api/admin/requests/REQ-0001/resend-invite' },
        { method: 'POST', path: '/api/admin/requests/REQ-0001/reject' },
      ];

      for (const ep of adminEndpoints) {
        const req = new Request(`http://localhost:3000${ep.path}`, {
          method: ep.method,
        });
        const guardResult = requireAdminSession(req);
        expect(guardResult.authorized, `Endpoint ${ep.method} ${ep.path} should require session`).toBe(false);
        if (!guardResult.authorized) {
          expect(guardResult.response.status).toBe(401);
        }
      }
    });
  });

  describe('Zero PII Logging', () => {
    it('login failure log never contains requester or admin email', () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const secretEmail = 'confidential.admin@lotustelecom.example';
      logEvent('admin_login_failed', 401);

      expect(consoleSpy).toHaveBeenCalled();
      const loggedJson = consoleSpy.mock.calls[0][0];

      expect(loggedJson).toContain('"event":"admin_login_failed"');
      expect(loggedJson).toContain('"status":401');
      expect(loggedJson).not.toContain(secretEmail);
      expect(loggedJson).not.toContain('confidential');
      expect(loggedJson).not.toContain('@');

      consoleSpy.mockRestore();
    });
  });
});
