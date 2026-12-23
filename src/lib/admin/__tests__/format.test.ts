import { describe, it, expect } from 'vitest';
import { auditActor, auditLabel, auditTransition, formatDateTime } from '../format';

describe('admin formatting', () => {
  it('formats dates as "18 Jun 2026, 09:42"', () => {
    expect(formatDateTime('2026-06-18T09:42:00.000Z', 'UTC')).toBe('18 Jun 2026, 09:42');
    expect(formatDateTime('2026-09-01T00:05:00.000Z', 'UTC')).toBe('1 Sep 2026, 00:05');
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not a date')).toBe('—');
  });

  it('maps audit actions to labels', () => {
    expect(auditLabel('create_request')).toBe('Submitted');
    expect(auditLabel('approve_request')).toBe('Approved');
    expect(auditLabel('send_invite')).toBe('Invite sent');
    expect(auditLabel('resend_invite')).toBe('Invite re-sent');
    expect(auditLabel('reject_request')).toBe('Rejected');
  });

  it('maps actors', () => {
    expect(auditActor('public_requester')).toBe('Requester');
    expect(auditActor('7')).toBe('Admin #7');
    expect(auditActor('something-else')).toBe('System');
  });

  it('shows only the status transition', () => {
    expect(auditTransition({ status: 'pending_review' }, { status: 'approved', roomId: 'r-x' })).toBe(
      'pending_review → approved'
    );
    expect(auditTransition(null, { status: 'pending_review' })).toBeNull();
    expect(auditTransition({ status: 'approved' }, { status: 'approved' })).toBeNull();
  });
});
