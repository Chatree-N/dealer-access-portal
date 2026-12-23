import 'server-only';
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

export const ADMIN_SESSION_COOKIE_NAME = 'admin_session';
export const ADMIN_SESSION_DURATION_MS = 8 * 60 * 60 * 1000; // 8 hours

export interface AdminSessionPayload {
  sid: string;
  adminId: number;
  email: string;
  role: string;
  exp: number; // expiry in ms
}

export function getAdminSessionSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('ADMIN_SESSION_SECRET is required in production');
    }
    return 'dev-admin-session-secret-example';
  }
  return secret;
}

/**
 * Creates an HMAC-signed session token.
 */
export function createAdminSessionToken(payload: Omit<AdminSessionPayload, 'sid' | 'exp'>): string {
  const fullPayload: AdminSessionPayload = {
    ...payload,
    sid: crypto.randomUUID(),
    exp: Date.now() + ADMIN_SESSION_DURATION_MS,
  };

  const serialized = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getAdminSessionSecret())
    .update(serialized)
    .digest('base64url');

  return `${serialized}.${signature}`;
}

/**
 * Verifies an HMAC-signed session token. Returns null if invalid or expired.
 */
export function verifyAdminSessionToken(token: string): AdminSessionPayload | null {
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [serialized, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getAdminSessionSecret())
    .update(serialized)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const jsonStr = Buffer.from(serialized, 'base64url').toString('utf-8');
    const payload = JSON.parse(jsonStr) as AdminSessionPayload;

    if (!payload.sid || !payload.adminId || !payload.email || !payload.exp) {
      return null;
    }

    if (payload.exp <= Date.now()) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * Parses and verifies the admin session from a Request's Cookie header.
 */
export function getAdminSession(req: Request): AdminSessionPayload | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) return null;

  const cookies = cookieHeader.split(';').map((c) => c.trim());
  const prefix = `${ADMIN_SESSION_COOKIE_NAME}=`;
  const sessionCookie = cookies.find((c) => c.startsWith(prefix));

  if (!sessionCookie) return null;

  const token = sessionCookie.slice(prefix.length);
  return verifyAdminSessionToken(token);
}

/**
 * Generates the Set-Cookie header for establishing an 8-hour admin session.
 */
export function createSessionCookie(token: string): string {
  const isProd = process.env.NODE_ENV === 'production';
  const maxAgeSeconds = Math.floor(ADMIN_SESSION_DURATION_MS / 1000);
  return `${ADMIN_SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${isProd ? '; Secure' : ''}`;
}

/**
 * Generates the Set-Cookie header for clearing the admin session.
 */
export function clearSessionCookie(): string {
  const isProd = process.env.NODE_ENV === 'production';
  return `${ADMIN_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${isProd ? '; Secure' : ''}`;
}

/**
 * CSRF Origin verification for mutating requests.
 * Compares Origin (or Referer origin) against the server request origin.
 */
export function verifyAdminOrigin(req: Request): boolean {
  const reqUrl = new URL(req.url);
  const expectedOrigin = reqUrl.origin;

  const originHeader = req.headers.get('origin');
  if (originHeader) {
    return originHeader === expectedOrigin;
  }

  const refererHeader = req.headers.get('referer');
  if (refererHeader) {
    try {
      const refererUrl = new URL(refererHeader);
      return refererUrl.origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  // Mutating requests without Origin or Referer header are rejected
  return false;
}

export type AdminAuthGuardResult =
  | { authorized: true; session: AdminSessionPayload }
  | { authorized: false; response: NextResponse };

/**
 * Guard function for all /api/admin/* route handlers.
 * Enforces session validity and checks same-origin CSRF on mutating methods.
 */
export function requireAdminSession(req: Request): AdminAuthGuardResult {
  const session = getAdminSession(req);
  if (!session) {
    return {
      authorized: false,
      response: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
    };
  }

  const isMutating = req.method !== 'GET' && req.method !== 'HEAD';
  if (isMutating && !verifyAdminOrigin(req)) {
    return {
      authorized: false,
      response: NextResponse.json(
        { message: 'Forbidden: cross-origin request rejected' },
        { status: 403 }
      ),
    };
  }

  return { authorized: true, session };
}
