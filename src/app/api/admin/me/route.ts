import { NextResponse } from 'next/server';
import { requireAdminSession } from '@/server/auth/session';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAdminSession(req);
  if (!auth.authorized) {
    return auth.response;
  }

  logEvent('admin_me', 200);

  return NextResponse.json(
    {
      user: {
        id: auth.session.adminId,
        email: auth.session.email,
        role: auth.session.role,
      },
    },
    { status: 200 }
  );
}
