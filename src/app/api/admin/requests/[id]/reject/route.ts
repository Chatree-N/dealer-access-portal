import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminSession } from '@/server/auth/session';
import { readBoundedJson } from '@/server/body';
import { rejectAdminRequest } from '@/server/admin/service';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

const rejectSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Rejection reason must be at least 3 characters')
    .max(500, 'Rejection reason cannot exceed 500 characters'),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = requireAdminSession(req);
  if (!auth.authorized) {
    return auth.response;
  }

  const { id } = await params;
  const jsonResult = await readBoundedJson(req);
  if (!jsonResult.ok) {
    logEvent(`admin_reject_${jsonResult.reason}`, jsonResult.status);
    return NextResponse.json(
      { message: jsonResult.message },
      { status: jsonResult.status }
    );
  }

  const parsed = rejectSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    logEvent('admin_reject_validation_failed', 400);
    return NextResponse.json(
      { message: 'Rejection reason is required (3 to 500 characters)' },
      { status: 400 }
    );
  }

  const result = await rejectAdminRequest(id, auth.session.adminId, parsed.data.reason);

  if (!result.success) {
    logEvent(`admin_reject_${result.reason}`, result.status);
    return NextResponse.json(
      { reason: result.reason, message: result.message },
      { status: result.status }
    );
  }

  logEvent('admin_reject_success', 200);
  return NextResponse.json(result, { status: 200 });
}
