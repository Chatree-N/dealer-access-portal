import { NextResponse } from 'next/server';
import { requireAdminSession, clearSessionCookie } from '@/server/auth/session';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = requireAdminSession(req);
  if (!auth.authorized) {
    return auth.response;
  }

  logEvent('admin_logout', 200);

  const response = NextResponse.json({ success: true }, { status: 200 });
  response.headers.set('Set-Cookie', clearSessionCookie());
  return response;
}
