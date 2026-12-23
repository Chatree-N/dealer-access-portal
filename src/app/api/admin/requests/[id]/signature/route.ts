import { NextResponse } from 'next/server';
import { requireAdminSession } from '@/server/auth/session';
import { getAdminRequestSignature } from '@/server/admin/service';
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
  const signatureData = await getAdminRequestSignature(id);

  if (!signatureData) {
    logEvent('admin_get_signature_not_found', 404);
    return NextResponse.json({ message: 'Signature not found' }, { status: 404 });
  }

  logEvent('admin_get_signature', 200);

  if (signatureData.kind === 'typed') {
    return NextResponse.json(
      { kind: 'typed', text: signatureData.text },
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, no-store',
        },
      }
    );
  }

  return new Response(new Uint8Array(signatureData.bytes), {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': 'inline',
    },
  });
}
