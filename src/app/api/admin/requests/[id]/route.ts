import { NextResponse } from 'next/server';
import { requireAdminSession } from '@/server/auth/session';
import { getAdminRequestById } from '@/server/admin/service';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = requireAdminSession(req);
  if (!auth.authorized) {
    return auth.response;
  }

  const { id } = await params;
  const request = await getAdminRequestById(id);

  if (!request) {
    logEvent('admin_get_request_not_found', 404);
    return NextResponse.json({ message: 'Request not found' }, { status: 404 });
  }

  logEvent('admin_get_request', 200);
  return NextResponse.json(request, { status: 200 });
}
