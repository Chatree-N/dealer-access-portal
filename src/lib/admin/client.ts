// Client-side helpers for the admin UI. Must not import anything from src/server or src/db.

export type RequestStatus = 'pending_review' | 'approved' | 'invite_sent' | 'rejected';

export interface AdminListItem {
  id: string;
  branchCode: string;
  branchName: string;
  dealerName: string;
  firstName: string;
  lastName: string;
  email: string;
  signatureKind: 'drawn' | 'typed';
  status: RequestStatus;
  domainMismatch: boolean;
  createdAt: string;
}

export interface AdminCounts {
  all: number;
  pending_review: number;
  approved: number;
  invite_sent: number;
  rejected: number;
}

export interface AdminListResponse {
  requests: AdminListItem[];
  pagination: { total: number; page: number; limit: number; totalPages: number };
  counts: AdminCounts;
}

export interface AdminAuditEntry {
  id: number;
  actor: string;
  action: string;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface AdminDetail extends AdminListItem {
  emailVerifiedAt: string | null;
  consentTextVersion: string;
  consentAt: string;
  rejectionReason: string | null;
  inviteSentAt: string | null;
  room: { id: string; name: string } | null;
  defaultRoom: { id: string; name: string } | null;
  dealerDomains: string[];
  auditTrail: AdminAuditEntry[];
}

export const signatureUrl = (id: string) => `/api/admin/requests/${encodeURIComponent(id)}/signature`;

/** Fetch an admin API route. A 401 sends the user to the login page with the "session expired" banner. */
export async function adminFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(path, { credentials: 'same-origin', ...init });
  if (res.status === 401 && typeof window !== 'undefined') {
    // Hard navigation on purpose: drops all in-memory admin state
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/admin/login?expired=1';
  }
  return res;
}

export async function postJson(path: string, body?: unknown): Promise<Response> {
  return adminFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}
