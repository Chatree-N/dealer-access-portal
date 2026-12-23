import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readBoundedJson } from '@/server/body';
import { authProvider } from '@/server/auth';
import { createAdminSessionToken, createSessionCookie, verifyAdminOrigin } from '@/server/auth/session';
import { checkRateLimit, hashIdentifier, getClientIp } from '@/server/rate-limit';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

const loginSchema = z.object({
  email: z.string().trim().email('Invalid email address').max(255),
  password: z.string().min(1, 'Password is required').max(255),
});

export async function POST(req: Request) {
  // CSRF Origin verification
  if (!verifyAdminOrigin(req)) {
    logEvent('admin_csrf_rejected', 403);
    return NextResponse.json(
      { message: 'Forbidden: cross-origin request rejected' },
      { status: 403 }
    );
  }

  const jsonResult = await readBoundedJson(req);
  if (!jsonResult.ok) {
    logEvent(`admin_login_${jsonResult.reason}`, jsonResult.status);
    return NextResponse.json(
      { message: jsonResult.message },
      { status: jsonResult.status }
    );
  }

  const parsed = loginSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    logEvent('admin_login_validation_failed', 400);
    return NextResponse.json(
      { message: 'Invalid email or password' },
      { status: 400 }
    );
  }

  const { email, password } = parsed.data;
  const clientIp = getClientIp(req);

  // Rate limiting per IP (10 / min)
  const ipKey = hashIdentifier(clientIp, 'admin_login_ip');
  const ipRate = await checkRateLimit(ipKey, { limit: 10, windowMs: 60_000 });
  if (!ipRate.allowed) {
    logEvent('admin_login_rate_limited', 429);
    return NextResponse.json(
      { message: 'Too many login attempts. Please try again later.' },
      { status: 429, headers: { 'Retry-After': String(ipRate.retryAfter ?? 60) } }
    );
  }

  // Rate limiting per email (5 / min)
  const emailKey = hashIdentifier(email.toLowerCase(), 'admin_login_email');
  const emailRate = await checkRateLimit(emailKey, { limit: 5, windowMs: 60_000 });
  if (!emailRate.allowed) {
    logEvent('admin_login_rate_limited', 429);
    return NextResponse.json(
      { message: 'Too many login attempts for this account. Please try again later.' },
      { status: 429, headers: { 'Retry-After': String(emailRate.retryAfter ?? 60) } }
    );
  }

  const authResult = await authProvider.authenticate(email, password);

  if (!authResult.success) {
    if (authResult.reason === 'locked') {
      logEvent('admin_login_locked', 423);
      return NextResponse.json(
        { message: 'Account is temporarily locked. Please try again later.' },
        { status: 423 }
      );
    }

    logEvent('admin_login_failed', 401);
    return NextResponse.json(
      { message: 'Invalid email or password' },
      { status: 401 }
    );
  }

  const user = authResult.user;
  const sessionToken = createAdminSessionToken({
    adminId: user.id,
    email: user.email,
    role: user.role,
  });

  logEvent('admin_login_success', 200);

  const response = NextResponse.json(
    {
      success: true,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    },
    { status: 200 }
  );

  response.headers.set('Set-Cookie', createSessionCookie(sessionToken));
  return response;
}
