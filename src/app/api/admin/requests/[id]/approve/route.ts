import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminSession } from '@/server/auth/session';
import { readBoundedJson } from '@/server/body';
import { approveAdminRequest } from '@/server/admin/service';
import { logEvent } from '@/server/logger';

export const dynamic = 'force-dynamic';

const approveSchema = z
  .object({
    roomId: z.string().trim().max(100).optional(),
  })
  .optional();

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = requireAdminSession(req);
  if (!auth.authorized) {
    return auth.response;
  }

  const { id } = await params;

  const jsonResult = await readBoundedJson<{ roomId?: string }>(req, { allowEmpty: true });
  if (!jsonResult.ok) {
    logEvent(`admin_approve_${jsonResult.reason}`, jsonResult.status);
    return NextResponse.json(
      { message: jsonResult.message },
      { status: jsonResult.status }
    );
  }

  const parsed = approveSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid approve request data' },
      { status: 400 }
    );
  }

  const roomId = parsed.data?.roomId;

  const result = await approveAdminRequest(id, auth.session.adminId, { roomId });

  if (!result.success) {
    logEvent(`admin_approve_${result.reason}`, result.status);
    return NextResponse.json(
      { reason: result.reason, message: result.message },
      { status: result.status }
    );
  }

  logEvent('admin_approve_success', 200);
  return NextResponse.json(result, { status: 200 });
}
