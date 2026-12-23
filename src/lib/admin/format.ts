const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "18 Jun 2026, 09:42" (24h). `timeZone` is for tests; the UI uses the browser's zone. */
export function formatDateTime(input: string | Date | null | undefined, timeZone?: string): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${Number(get('day'))} ${MONTHS[Number(get('month')) - 1]} ${get('year')}, ${get('hour')}:${get('minute')}`;
}

const AUDIT_LABELS: Record<string, string> = {
  create_request: 'Submitted',
  approve_request: 'Approved',
  send_invite: 'Invite sent',
  resend_invite: 'Invite re-sent',
  reject_request: 'Rejected',
};

export function auditLabel(action: string): string {
  return AUDIT_LABELS[action] ?? 'Updated';
}

export function auditActor(actor: string): string {
  if (actor === 'public_requester') return 'Requester';
  if (/^\d+$/.test(actor)) return `Admin #${actor}`;
  return 'System';
}

/** Only the status transition is ever shown, never other audit payload fields. */
export function auditTransition(before: unknown, after: unknown): string | null {
  const b = (before as { status?: unknown } | null)?.status;
  const a = (after as { status?: unknown } | null)?.status;
  if (typeof b !== 'string' || typeof a !== 'string' || a === b) return null;
  return `${b} → ${a}`;
}
