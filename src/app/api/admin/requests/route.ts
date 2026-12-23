import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminSession } from '@/server/auth/session';
import { listAdminRequests } from '@/server/admin/service';
import { requestStatusEnum } from '@/db/schema';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

const statusSchema = z.enum(requestStatusEnum.enumValues);

export async function GET(req: Request) {
  const auth = requireAdminSession(req);
  if (!auth.authorized) {
    return auth.response;
  }

  const { searchParams } = new URL(req.url);
  const rawStatus = searchParams.get('status') || undefined;
  let status: (typeof requestStatusEnum.enumValues)[number] | undefined = undefined;
  if (rawStatus !== undefined) {
    const parsed = statusSchema.safeParse(rawStatus);
    if (!parsed.success) {
      logEvent('admin_list_requests_invalid_status', 400);
      return NextResponse.json({ reason: 'invalid_status' }, { status: 400 });
    }
    status = parsed.data;
  }

  const branchCode = searchParams.get('branchCode') || undefined;
  const search = searchParams.get('search') || undefined;
  const rawPage = parseInt(searchParams.get('page') || '1', 10);
  const rawLimit = parseInt(searchParams.get('limit') || '20', 10);
  const page = Math.max(1, isNaN(rawPage) ? 1 : rawPage);
  const limit = Math.min(100, Math.max(1, isNaN(rawLimit) ? 20 : rawLimit));

  const result = await listAdminRequests({
    status,
    branchCode,
    search,
    page,
    limit,
  });

  logEvent('admin_list_requests', 200);

  return NextResponse.json(result, { status: 200 });
}
