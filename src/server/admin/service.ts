import 'server-only';
import { db as defaultDb } from '@/db/client';
import * as schema from '@/db/schema';
import { eq, and, sql, desc, ilike, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { storageProvider, StorageProvider } from '@/server/storage';
import { emailSender as defaultEmailSender, EmailSender } from '@/server/email';
import { inviteLinkBuilder as defaultInviteBuilder, InviteLinkBuilder } from '@/server/invite';
import { logEvent } from '@/server/logger';

export interface ListRequestsOptions {
  status?: string;
  branchCode?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export async function listAdminRequests(
  options: ListRequestsOptions = {},
  targetDb: NodePgDatabase<typeof schema> = defaultDb
) {
  const page = Math.max(1, options.page || 1);
  const limit = Math.min(100, Math.max(1, options.limit || 20));
  const offset = (page - 1) * limit;

  const conditions = [];

  if (options.status) {
    conditions.push(eq(schema.requests.status, options.status as (typeof schema.requestStatusEnum.enumValues)[number]));
  }

  if (options.branchCode) {
    conditions.push(eq(schema.branches.dmsCode, options.branchCode.trim()));
  }

  if (options.search && options.search.trim()) {
    const escaped = options.search.trim().replace(/[\\%_]/g, '\\$&');
    const q = `%${escaped}%`;
    conditions.push(
      or(
        ilike(schema.requests.firstName, q),
        ilike(schema.requests.lastName, q),
        ilike(schema.requests.email, q)
      )
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Count total matching
  const countQuery = targetDb
    .select({ count: sql<number>`count(*)` })
    .from(schema.requests)
    .innerJoin(schema.branches, eq(schema.requests.branchId, schema.branches.id));

  if (whereClause) {
    countQuery.where(whereClause);
  }

  const countRes = await countQuery;
  const total = Number(countRes[0]?.count || 0);

  // Select requests with branch and dealer metadata
  const rowsQuery = targetDb
    .select({
      id: schema.requests.id,
      branchId: schema.requests.branchId,
      branchCode: schema.branches.dmsCode,
      branchName: schema.branches.name,
      dealerId: schema.branches.dealerId,
      dealerName: schema.dealers.name,
      firstName: schema.requests.firstName,
      lastName: schema.requests.lastName,
      email: schema.requests.email,
      emailVerifiedAt: schema.requests.emailVerifiedAt,
      consentTextVersion: schema.requests.consentTextVersion,
      consentAt: schema.requests.consentAt,
      signatureKind: schema.requests.signatureKind,
      status: schema.requests.status,
      rejectionReason: schema.requests.rejectionReason,
      reviewerId: schema.requests.reviewerId,
      roomId: schema.requests.roomId,
      inviteSentAt: schema.requests.inviteSentAt,
      domainMismatch: schema.requests.domainMismatch,
      createdAt: schema.requests.createdAt,
    })
    .from(schema.requests)
    .innerJoin(schema.branches, eq(schema.requests.branchId, schema.branches.id))
    .innerJoin(schema.dealers, eq(schema.branches.dealerId, schema.dealers.id))
    .orderBy(desc(schema.requests.createdAt))
    .limit(limit)
    .offset(offset);

  if (whereClause) {
    rowsQuery.where(whereClause);
  }

  const requests = await rowsQuery;

  // Counts over ALL requests (ignores filters, for status tab badges and chip)
  const countsRes = await targetDb
    .select({
      all: sql<number>`count(*)`,
      pending_review: sql<number>`count(*) filter (where ${schema.requests.status} = 'pending_review')`,
      approved: sql<number>`count(*) filter (where ${schema.requests.status} = 'approved')`,
      invite_sent: sql<number>`count(*) filter (where ${schema.requests.status} = 'invite_sent')`,
      rejected: sql<number>`count(*) filter (where ${schema.requests.status} = 'rejected')`,
    })
    .from(schema.requests);

  const counts = {
    all: Number(countsRes[0]?.all || 0),
    pending_review: Number(countsRes[0]?.pending_review || 0),
    approved: Number(countsRes[0]?.approved || 0),
    invite_sent: Number(countsRes[0]?.invite_sent || 0),
    rejected: Number(countsRes[0]?.rejected || 0),
  };

  return {
    requests,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
    counts,
  };
}

export async function getAdminRequestById(
  id: string,
  targetDb: NodePgDatabase<typeof schema> = defaultDb
) {
  const reqRows = await targetDb
    .select({
      id: schema.requests.id,
      branchId: schema.requests.branchId,
      branchCode: schema.branches.dmsCode,
      branchName: schema.branches.name,
      dealerId: schema.branches.dealerId,
      dealerName: schema.dealers.name,
      region: schema.branches.region,
      firstName: schema.requests.firstName,
      lastName: schema.requests.lastName,
      email: schema.requests.email,
      emailVerifiedAt: schema.requests.emailVerifiedAt,
      consentTextVersion: schema.requests.consentTextVersion,
      consentAt: schema.requests.consentAt,
      signatureKind: schema.requests.signatureKind,
      status: schema.requests.status,
      rejectionReason: schema.requests.rejectionReason,
      reviewerId: schema.requests.reviewerId,
      roomId: schema.requests.roomId,
      inviteSentAt: schema.requests.inviteSentAt,
      domainMismatch: schema.requests.domainMismatch,
      createdAt: schema.requests.createdAt,
    })
    .from(schema.requests)
    .innerJoin(schema.branches, eq(schema.requests.branchId, schema.branches.id))
    .innerJoin(schema.dealers, eq(schema.branches.dealerId, schema.dealers.id))
    .where(eq(schema.requests.id, id))
    .limit(1);

  if (reqRows.length === 0) {
    return null;
  }

  const req = reqRows[0];

  // Room details if assigned (name only, never URL)
  let room = null;
  if (req.roomId) {
    const roomRows = await targetDb
      .select({
        id: schema.openchatRooms.id,
        name: schema.openchatRooms.name,
      })
      .from(schema.openchatRooms)
      .where(eq(schema.openchatRooms.id, req.roomId))
      .limit(1);
    room = roomRows[0] || null;
  }

  // Default room resolved from room_to_dealer_region (name only, never URL)
  let defaultRoom: { id: string; name: string } | null = null;
  const defaultRoomRows = await targetDb
    .select({
      id: schema.openchatRooms.id,
      name: schema.openchatRooms.name,
    })
    .from(schema.roomToDealerRegion)
    .innerJoin(schema.openchatRooms, eq(schema.roomToDealerRegion.roomId, schema.openchatRooms.id))
    .where(
      and(
        eq(schema.roomToDealerRegion.dealerId, req.dealerId),
        eq(schema.roomToDealerRegion.regionName, req.region)
      )
    )
    .limit(1);

  if (defaultRoomRows.length > 0) {
    defaultRoom = defaultRoomRows[0];
  }

  // Dealer registered email domains (from dealer_email_domains)
  const domainRows = await targetDb
    .select({
      domain: schema.dealerEmailDomains.domain,
    })
    .from(schema.dealerEmailDomains)
    .where(eq(schema.dealerEmailDomains.dealerId, req.dealerId));

  const dealerDomains = domainRows.map((r) => r.domain);

  // Audit trail for this request
  const auditTrail = await targetDb
    .select({
      id: schema.auditLog.id,
      actor: schema.auditLog.actor,
      action: schema.auditLog.action,
      before: schema.auditLog.before,
      after: schema.auditLog.after,
      createdAt: schema.auditLog.createdAt,
    })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, 'requests'), eq(schema.auditLog.entityId, id)))
    .orderBy(desc(schema.auditLog.createdAt));

  return {
    ...req,
    room,
    defaultRoom,
    dealerDomains,
    auditTrail,
  };
}

export type AdminSignatureResult =
  | { kind: 'drawn'; bytes: Uint8Array | Buffer; contentType: 'image/png' }
  | { kind: 'typed'; text: string; contentType: 'application/json' };

export async function getAdminRequestSignature(
  id: string,
  targetDb: NodePgDatabase<typeof schema> = defaultDb,
  storage: StorageProvider = storageProvider
): Promise<AdminSignatureResult | null> {
  const reqRows = await targetDb
    .select({
      signatureRef: schema.requests.signatureRef,
      signatureKind: schema.requests.signatureKind,
    })
    .from(schema.requests)
    .where(eq(schema.requests.id, id))
    .limit(1);

  if (reqRows.length === 0) {
    return null;
  }

  const { signatureRef, signatureKind } = reqRows[0];
  if (signatureKind === 'typed') {
    const file = await storage.get(signatureRef);
    if (!file) {
      return null;
    }
    const text = Buffer.from(file.bytes).toString('utf8');
    return {
      kind: 'typed',
      text,
      contentType: 'application/json',
    };
  }

  const file = await storage.get(signatureRef);
  if (!file) {
    return null;
  }

  return {
    kind: 'drawn',
    bytes: file.bytes,
    contentType: 'image/png',
  };
}

export interface ApproveOptions {
  roomId?: string;
}

export type ApproveResult =
  | { success: true; status: 'invite_sent'; requestId: string; roomId: string }
  | { success: false; reason: 'not_found' | 'conflict' | 'room_not_found' | 'no_default_room' | 'email_delivery_failed'; message: string; status: number };

export async function approveAdminRequest(
  id: string,
  adminId: number,
  options: ApproveOptions = {},
  targetDb: NodePgDatabase<typeof schema> = defaultDb,
  emailSender: EmailSender = defaultEmailSender,
  inviteBuilder: InviteLinkBuilder = defaultInviteBuilder
): Promise<ApproveResult> {
  // 1. Fetch request with branch and region details
  const reqRows = await targetDb
    .select({
      id: schema.requests.id,
      status: schema.requests.status,
      email: schema.requests.email,
      branchId: schema.requests.branchId,
      dealerId: schema.branches.dealerId,
      region: schema.branches.region,
    })
    .from(schema.requests)
    .innerJoin(schema.branches, eq(schema.requests.branchId, schema.branches.id))
    .where(eq(schema.requests.id, id))
    .limit(1);

  if (reqRows.length === 0) {
    return { success: false, reason: 'not_found', message: 'Request not found', status: 404 };
  }

  const req = reqRows[0];

  // 2. Resolve room: explicit roomId or default mapping from room_to_dealer_region
  let targetRoomId = options.roomId?.trim();

  if (!targetRoomId) {
    const mappingRows = await targetDb
      .select({ roomId: schema.roomToDealerRegion.roomId })
      .from(schema.roomToDealerRegion)
      .where(
        and(
          eq(schema.roomToDealerRegion.dealerId, req.dealerId),
          eq(schema.roomToDealerRegion.regionName, req.region)
        )
      )
      .limit(1);

    if (mappingRows.length === 0) {
      return {
        success: false,
        reason: 'no_default_room',
        message: 'No default room mapping found for this branch dealer and region',
        status: 400,
      };
    }
    targetRoomId = mappingRows[0].roomId;
  }

  // 3. Verify room exists and get room details
  const roomRows = await targetDb
    .select({
      id: schema.openchatRooms.id,
      name: schema.openchatRooms.name,
      url: schema.openchatRooms.url,
    })
    .from(schema.openchatRooms)
    .where(eq(schema.openchatRooms.id, targetRoomId))
    .limit(1);

  if (roomRows.length === 0) {
    return { success: false, reason: 'room_not_found', message: 'Room not found', status: 400 };
  }

  const room = roomRows[0];

  // 4. Atomic conditional UPDATE: status pending_review -> approved
  const updatedRows = await targetDb
    .update(schema.requests)
    .set({
      status: 'approved',
      roomId: room.id,
      reviewerId: adminId,
    })
    .where(and(eq(schema.requests.id, id), eq(schema.requests.status, 'pending_review')))
    .returning();

  if (updatedRows.length === 0) {
    return {
      success: false,
      reason: 'conflict',
      message: 'Request is not pending review or was already updated by another administrator',
      status: 409,
    };
  }

  // Write audit log row for approve transition
  await targetDb.insert(schema.auditLog).values({
    actor: String(adminId),
    action: 'approve_request',
    entity: 'requests',
    entityId: id,
    before: { status: 'pending_review' },
    after: { status: 'approved', roomId: room.id },
  });

  // 5. Build invite link and send email
  const inviteUrl = inviteBuilder.buildInviteLink(room.url);

  try {
    await emailSender.sendInviteEmail({
      to: req.email,
      roomName: room.name,
      inviteUrl,
    });
  } catch {
    logEvent('admin_approve_email_failed', 500);
    return {
      success: false,
      reason: 'email_delivery_failed',
      message: 'Request approved, but failed to send invite email. You can resend the invite.',
      status: 502,
    };
  }

  // 6. Transition to invite_sent
  await targetDb
    .update(schema.requests)
    .set({
      status: 'invite_sent',
      inviteSentAt: new Date(),
    })
    .where(eq(schema.requests.id, id));

  // Write audit log row for invite_sent transition
  await targetDb.insert(schema.auditLog).values({
    actor: String(adminId),
    action: 'send_invite',
    entity: 'requests',
    entityId: id,
    before: { status: 'approved' },
    after: { status: 'invite_sent', roomId: room.id },
  });

  return {
    success: true,
    status: 'invite_sent',
    requestId: id,
    roomId: room.id,
  };
}

export type ResendResult =
  | { success: true; status: 'invite_sent' }
  | {
      success: false;
      reason: 'not_found' | 'invalid_status' | 'no_room' | 'room_not_found' | 'email_delivery_failed';
      message: string;
      status: number;
    };

export async function resendAdminInvite(
  id: string,
  adminId: number,
  targetDb: NodePgDatabase<typeof schema> = defaultDb,
  emailSender: EmailSender = defaultEmailSender,
  inviteBuilder: InviteLinkBuilder = defaultInviteBuilder
): Promise<ResendResult> {
  const reqRows = await targetDb
    .select({
      id: schema.requests.id,
      status: schema.requests.status,
      email: schema.requests.email,
      roomId: schema.requests.roomId,
    })
    .from(schema.requests)
    .where(eq(schema.requests.id, id))
    .limit(1);

  if (reqRows.length === 0) {
    return { success: false, reason: 'not_found', message: 'Request not found', status: 404 };
  }

  const req = reqRows[0];
  if (req.status !== 'approved' && req.status !== 'invite_sent') {
    return {
      success: false,
      reason: 'invalid_status',
      message: 'Can only resend invite for approved requests',
      status: 409,
    };
  }

  if (!req.roomId) {
    return {
      success: false,
      reason: 'no_room',
      message: 'No room assigned to this approved request',
      status: 400,
    };
  }

  const roomRows = await targetDb
    .select({
      id: schema.openchatRooms.id,
      name: schema.openchatRooms.name,
      url: schema.openchatRooms.url,
    })
    .from(schema.openchatRooms)
    .where(eq(schema.openchatRooms.id, req.roomId))
    .limit(1);

  if (roomRows.length === 0) {
    return { success: false, reason: 'room_not_found', message: 'Assigned room not found', status: 400 };
  }

  const room = roomRows[0];
  const inviteUrl = inviteBuilder.buildInviteLink(room.url);

  try {
    await emailSender.sendInviteEmail({
      to: req.email,
      roomName: room.name,
      inviteUrl,
    });
  } catch {
    logEvent('admin_resend_email_failed', 500);
    return {
      success: false,
      reason: 'email_delivery_failed',
      message: 'Failed to deliver invite email',
      status: 502,
    };
  }

  await targetDb
    .update(schema.requests)
    .set({
      status: 'invite_sent',
      inviteSentAt: new Date(),
    })
    .where(eq(schema.requests.id, id));

  await targetDb.insert(schema.auditLog).values({
    actor: String(adminId),
    action: 'resend_invite',
    entity: 'requests',
    entityId: id,
    before: { status: req.status },
    after: { status: 'invite_sent', roomId: room.id },
  });

  return { success: true, status: 'invite_sent' };
}

export type RejectResult =
  | { success: true; status: 'rejected' }
  | {
      success: false;
      reason: 'invalid_reason' | 'conflict';
      message: string;
      status: number;
    };

export async function rejectAdminRequest(
  id: string,
  adminId: number,
  reason: string,
  targetDb: NodePgDatabase<typeof schema> = defaultDb,
  emailSender: EmailSender = defaultEmailSender
): Promise<RejectResult> {
  const trimmedReason = (reason || '').trim();
  if (trimmedReason.length < 3 || trimmedReason.length > 500) {
    return {
      success: false,
      reason: 'invalid_reason',
      message: 'Rejection reason must be between 3 and 500 characters',
      status: 400,
    };
  }

  // Conditional update from pending_review only
  const updatedRows = await targetDb
    .update(schema.requests)
    .set({
      status: 'rejected',
      rejectionReason: trimmedReason,
      reviewerId: adminId,
    })
    .where(and(eq(schema.requests.id, id), eq(schema.requests.status, 'pending_review')))
    .returning({
      id: schema.requests.id,
      email: schema.requests.email,
    });

  if (updatedRows.length === 0) {
    return {
      success: false,
      reason: 'conflict',
      message: 'Request is not pending review or was already reviewed',
      status: 409,
    };
  }

  const req = updatedRows[0];

  // Write audit log: strictly actor, entity, entityId, status transition only - NO free-text reason or name in before/after!
  await targetDb.insert(schema.auditLog).values({
    actor: String(adminId),
    action: 'reject_request',
    entity: 'requests',
    entityId: id,
    before: { status: 'pending_review' },
    after: { status: 'rejected' },
  });

  // Send neutral rejection email without reason text and without links
  try {
    await emailSender.sendRejectionEmail({ to: req.email });
  } catch {
    logEvent('admin_reject_email_failed', 500);
  }

  return { success: true, status: 'rejected' };
}
