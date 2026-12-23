import { NextResponse } from 'next/server';
import { requireAdminSession } from '@/server/auth/session';
import { resendAdminInvite } from '@/server/admin/service';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = requireAdminSession(req);
  if (!auth.authorized) {
    return auth.response;
  }

  const { id } = await params;
  const result = await resendAdminInvite(id, auth.session.adminId);

  if (!result.success) {
    logEvent(`admin_resend_${result.reason}`, result.status);
    return NextResponse.json(
      { reason: result.reason, message: result.message },
      { status: result.status }
    );
  }

  logEvent('admin_resend_success', 200);
  return NextResponse.json(result, { status: 200 });
}
