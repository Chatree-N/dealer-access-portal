import { NextResponse } from 'next/server';
import { checksRequestSchema, checkEmailDomain, checkDuplicateRequest } from '@/server/checks';
import { verifyOtpProof } from '@/server/otp';
import { checkRateLimit, hashIdentifier, getClientIp } from '@/server/rate-limit';
import { logEvent } from '@/server/logger';
import { readBoundedJson } from '@/server/body';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const jsonResult = await readBoundedJson(req);
  if (!jsonResult.ok) {
    logEvent(`checks_${jsonResult.reason}`, jsonResult.status);
    return NextResponse.json({ message: jsonResult.message }, { status: jsonResult.status });
  }
  const body = jsonResult.data;

  const parsed = checksRequestSchema.safeParse(body);
  if (!parsed.success) {
    logEvent('checks_validation_failed', 400);
    return NextResponse.json(
      { message: 'Invalid branch code or email address' },
      { status: 400 }
    );
  }

  const { branchCode, email, proof } = parsed.data;

  // Rate limiting check
  const clientIp = getClientIp(req);
  const rateLimitKey = hashIdentifier(clientIp, 'server_checks');
  const rateResult = await checkRateLimit(rateLimitKey, {
    limit: 20,
    windowMs: 60_000,
  });

  if (!rateResult.allowed) {
    logEvent('checks_rate_limited', 429);
    return NextResponse.json(
      { message: 'Too many requests. Please try again later.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rateResult.retryAfter ?? 60),
        },
      }
    );
  }

  const domainCheck = await checkEmailDomain(branchCode, email);

  // Duplicate check is ONLY evaluated when a valid verified OTP proof is presented
  let isDuplicate = false;
  if (proof && verifyOtpProof(proof, email)) {
    const dupeCheck = await checkDuplicateRequest(branchCode, email);
    isDuplicate = dupeCheck.isDuplicate;
  }

  logEvent('checks_completed', 200);

  return NextResponse.json(
    {
      isDomainMismatch: domainCheck.isDomainMismatch,
      isDuplicate,
    },
    { status: 200 }
  );
}
