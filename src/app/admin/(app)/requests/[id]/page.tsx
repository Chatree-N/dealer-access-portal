'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Shell } from '@/components/admin/Shell';
import { AdminButton, Banner, MismatchBadge, Modal, Skel, StatusBadge, useToast } from '@/components/admin/ui';
import {
  IconCheckCircle,
  IconChat,
  IconChevronLeft,
  IconLock,
  IconMail,
  IconPen,
  IconRefresh,
  IconSearch,
  IconSend,
  IconType,
  IconUser,
  IconWarn,
  IconXCircle,
  IconAlertCircle,
} from '@/components/admin/icons';
import { adminFetch, postJson, signatureUrl, type AdminDetail } from '@/lib/admin/client';
import { auditActor, auditLabel, auditTransition, formatDateTime } from '@/lib/admin/format';

type Notice = { kind: 'conflict' | 'no_default_room' } | null;

const card = 'rounded-[16px] border border-line bg-white p-5 shadow-[0_1px_2px_rgb(15_18_32/.04)]';
const eyebrow = 'mb-3 text-[11px] font-bold uppercase tracking-wider text-muted';

function Field({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <div className="text-[12px] text-muted">{label}</div>
      <div className={`text-[14px] font-semibold text-ink ${mono ? 'font-mono' : ''}`}>{children}</div>
    </div>
  );
}

function RequestDetail() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [data, setData] = React.useState<AdminDetail | null>(null);
  const [loadState, setLoadState] = React.useState<'loading' | 'ready' | 'notfound' | 'error'>('loading');
  const [notice, setNotice] = React.useState<Notice>(null);
  const [dialog, setDialog] = React.useState<'approve' | 'reject' | null>(null);
  const [resending, setResending] = React.useState(false);

  const [reloadKey, setReloadKey] = React.useState(0);
  const load = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    let alive = true;
    adminFetch(`/api/admin/requests/${encodeURIComponent(id)}`)
      .then(async (res) => {
        if (!alive || res.status === 401) return;
        if (res.status === 404) return setLoadState('notfound');
        if (!res.ok) return setLoadState('error');
        setData(await res.json());
        setLoadState('ready');
      })
      .catch(() => alive && setLoadState('error'));
    return () => {
      alive = false;
    };
  }, [id, reloadKey]);

  const refresh = () => {
    setNotice(null);
    load();
  };

  const resend = async () => {
    setResending(true);
    try {
      const res = await postJson(`/api/admin/requests/${encodeURIComponent(id)}/resend-invite`);
      if (res.ok) {
        toast('success', `Invite re-sent to ${data?.email ?? 'requester'}`);
      } else if (res.status === 502) {
        toast('error', 'Invite email failed. The request stays Approved.');
      } else if (res.status === 409) {
        setNotice({ kind: 'conflict' });
      } else if (res.status !== 401) {
        toast('error', 'Something went wrong. Please try again.');
      }
      load();
    } catch {
      toast('error', 'Connection problem. Please try again.');
    } finally {
      setResending(false);
    }
  };

  if (loadState === 'notfound') {
    return (
      <>
        <BackLink />
        <div className="flex min-h-[420px] flex-col items-center justify-center text-center">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] bg-[#EEF2F6] text-muted">
            <IconSearch size={22} />
          </span>
          <h1 className="text-[18px] font-bold text-ink">Request not found</h1>
          <p className="mb-4 mt-1.5 text-[13px] text-muted">{id} does not exist or may have been removed.</p>
          <Link href="/admin" className="inline-flex h-10 items-center rounded-[10px] bg-brand-600 px-4 text-[14px] font-semibold text-white hover:bg-brand-700">
            Back to requests
          </Link>
        </div>
      </>
    );
  }

  if (loadState === 'error') {
    return (
      <>
        <BackLink />
        <div className="flex min-h-[420px] flex-col items-center justify-center text-center">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] bg-bad-bg text-bad-fg">
            <IconAlertCircle size={22} />
          </span>
          <h1 className="text-[18px] font-bold text-ink">We couldn&apos;t load this request</h1>
          <p className="mb-4 mt-1.5 text-[13px] text-muted">Check your connection and try again.</p>
          <AdminButton onClick={() => { setLoadState('loading'); load(); }}>
            <IconRefresh size={15} /> Retry
          </AdminButton>
        </div>
      </>
    );
  }

  if (loadState === 'loading' || !data) {
    return (
      <>
        <BackLink />
        <div role="status" aria-busy="true">
          <span className="sr-only">Loading request…</span>
          <Skel className="mb-5 h-8 w-80" />
          <div className="grid grid-cols-[1fr_340px] gap-5">
            <div className="grid grid-cols-2 gap-5">
              <Skel className="h-44" />
              <Skel className="h-44" />
              <Skel className="h-28" />
              <Skel className="h-28" />
              <Skel className="col-span-2 h-40" />
            </div>
            <div className="space-y-5">
              <Skel className="h-32" />
              <Skel className="h-36" />
            </div>
          </div>
        </div>
      </>
    );
  }

  const d = data;

  return (
    <>
      <BackLink />
      <div className="mb-4 flex items-center gap-3">
        <h1 className="font-mono text-[24px] font-bold text-ink">{d.id}</h1>
        <StatusBadge status={d.status} />
        {d.domainMismatch && <MismatchBadge />}
        <span className="text-[14px] text-muted">Submitted {formatDateTime(d.createdAt)}</span>
      </div>

      <div className="mb-4 space-y-3">
        {notice?.kind === 'conflict' && (
          <Banner
            kind="error"
            action={
              <AdminButton variant="destructive" className="h-8" onClick={refresh}>
                <IconRefresh size={14} /> Refresh
              </AdminButton>
            }
          >
            This request was already reviewed by another administrator. Refresh to see the latest status.
          </Banner>
        )}
        {notice?.kind === 'no_default_room' && (
          <Banner kind="error">No default room is configured for this dealer and region.</Banner>
        )}
        {d.status === 'approved' && (
          <Banner
            kind="warning"
            action={
              <AdminButton variant="destructive" className="h-8 border-[#FDBA74] text-attn-fg" onClick={resend} loading={resending}>
                <IconRefresh size={14} /> Resend invite
              </AdminButton>
            }
          >
            Request approved, but the invite email could not be delivered.
          </Banner>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-5">
        <div className="grid grid-cols-2 gap-5">
          <section className={card} aria-labelledby="sec-requester">
            <h2 id="sec-requester" className={eyebrow}>Requester</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name">{d.firstName}</Field>
              <Field label="Last name">{d.lastName}</Field>
            </div>
            <div className="mt-3">
              <Field label="Email">{d.email}</Field>
              {d.emailVerifiedAt && (
                <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold text-ok-fg">
                  <IconCheckCircle size={13} /> Email verified · {formatDateTime(d.emailVerifiedAt)}
                </div>
              )}
            </div>
            {d.domainMismatch && (
              <div role="note" className="mt-3 flex gap-2 rounded-[10px] border border-[#FDBA74] bg-[#FFF7ED] p-3 text-[12px] leading-relaxed text-attn-fg">
                <IconWarn size={14} className="mt-0.5 shrink-0" />
                <p>
                  <strong>Domain mismatch.</strong> The email domain ({d.email.split('@')[1]}) does not match this
                  dealer&apos;s registered {d.dealerDomains.length === 1 ? 'domain' : 'domains'}
                  {d.dealerDomains.length > 0 ? ` (${d.dealerDomains.join(', ')})` : ''}. Confirm the requester before approving.
                </p>
              </div>
            )}
          </section>

          <section className={card} aria-labelledby="sec-dealer">
            <h2 id="sec-dealer" className={eyebrow}>Dealer &amp; Branch</h2>
            <div className="space-y-3">
              <Field label="Dealer">{d.dealerName}</Field>
              <Field label="Branch">{d.branchName}</Field>
              <Field label="Branch code" mono>{d.branchCode}</Field>
            </div>
          </section>

          <section className={card} aria-labelledby="sec-consent">
            <h2 id="sec-consent" className={eyebrow}>Consent</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Consent text version" mono>{d.consentTextVersion}</Field>
              <Field label="Consent given">{formatDateTime(d.consentAt)}</Field>
            </div>
          </section>

          <section className={card} aria-labelledby="sec-room">
            <h2 id="sec-room" className={eyebrow}>Room assignment</h2>
            {d.room ? (
              <p className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                <IconChat size={15} className="text-brand-600" /> {d.room.name}
              </p>
            ) : (
              <p className="text-[14px] text-ink">Will use the default room for this dealer and region.</p>
            )}
            <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
              <IconLock size={12} /> Invite links are never shown in the admin.
            </p>
          </section>

          <section className={`${card} col-span-2`} aria-labelledby="sec-signature">
            <h2 id="sec-signature" className={eyebrow}>Signature</h2>
            <Signature id={d.id} kind={d.signatureKind} />
          </section>
        </div>

        <div className="space-y-5">
          <section className={card} aria-labelledby="sec-review">
            <h2 id="sec-review" className={eyebrow}>Review</h2>
            {d.status === 'pending_review' && (
              <div className="space-y-2.5">
                <AdminButton full onClick={() => setDialog('approve')} disabled={notice?.kind === 'no_default_room'}>
                  <IconSend size={15} /> Approve and send invite
                </AdminButton>
                <AdminButton full variant="destructive" onClick={() => setDialog('reject')}>
                  <IconXCircle size={15} /> Reject
                </AdminButton>
                {notice?.kind === 'no_default_room' && (
                  <p className="text-[12px] text-bad-fg">Approval is unavailable until a default room is configured.</p>
                )}
              </div>
            )}
            {d.status === 'approved' && (
              <div className="space-y-3">
                <p className="text-[13px] text-ink">Approved, but the invite email has not been delivered.</p>
                <AdminButton full onClick={resend} loading={resending}>
                  <IconRefresh size={15} /> Resend invite
                </AdminButton>
              </div>
            )}
            {d.status === 'invite_sent' && (
              <div className="space-y-3">
                <p className="flex items-center gap-2 text-[14px] font-semibold text-ok-fg">
                  <IconMail size={15} /> Invite sent on {formatDateTime(d.inviteSentAt)}
                </p>
                <AdminButton full variant="secondary" onClick={resend} loading={resending}>
                  <IconRefresh size={15} /> Resend invite
                </AdminButton>
              </div>
            )}
            {d.status === 'rejected' && (
              <div className="space-y-3">
                <p className="flex items-center gap-2 text-[14px] font-semibold text-bad-fg">
                  <IconXCircle size={15} /> Rejected · read-only
                </p>
                {d.rejectionReason && (
                  <div className="rounded-[10px] bg-[#EEF2F6] p-3">
                    <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-muted">Internal reason (not shared with requester)</div>
                    <p className="text-[13px] text-ink">{d.rejectionReason}</p>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className={card} aria-labelledby="sec-audit">
            <h2 id="sec-audit" className={eyebrow}>Audit trail</h2>
            <ol>
              {d.auditTrail.map((e, i) => {
                const transition = auditTransition(e.before, e.after);
                const last = i === d.auditTrail.length - 1;
                return (
                  <li key={e.id} className="relative flex gap-3 pb-4 last:pb-0">
                    {!last && <span className="absolute left-[13px] top-7 h-[calc(100%-18px)] w-px bg-line" aria-hidden="true" />}
                    <AuditIcon action={e.action} />
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-ink">{auditLabel(e.action)}</div>
                      <div className="text-[12px] text-muted">{auditActor(e.actor)} · {formatDateTime(e.createdAt)}</div>
                      {transition && (
                        <code className="mt-1 inline-block rounded bg-[#EEF2F6] px-1.5 py-0.5 font-mono text-[11px] text-ink">{transition}</code>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      </div>

      {dialog === 'approve' && (
        <ApproveDialog
          detail={d}
          onClose={() => setDialog(null)}
          onResult={(r) => {
            setDialog(null);
            if (r === 'ok') toast('success', `Invite sent to ${d.email}`);
            if (r === 'delivery_failed') toast('error', 'Invite email failed. The request stays Approved.');
            if (r === 'conflict') setNotice({ kind: 'conflict' });
            if (r === 'no_default_room') setNotice({ kind: 'no_default_room' });
            if (r === 'error') toast('error', 'Something went wrong. Please try again.');
            if (r === 'not_found') return setLoadState('notfound');
            if (r !== 'no_default_room' && r !== 'conflict') setNotice(null);
            load();
          }}
        />
      )}
      {dialog === 'reject' && (
        <RejectDialog
          detail={d}
          onClose={() => setDialog(null)}
          onResult={(r) => {
            setDialog(null);
            if (r === 'ok') toast('success', 'Request rejected');
            if (r === 'conflict') setNotice({ kind: 'conflict' });
            if (r === 'error') toast('error', 'Something went wrong. Please try again.');
            if (r === 'not_found') return setLoadState('notfound');
            load();
          }}
        />
      )}
    </>
  );
}

function BackLink() {
  return (
    <Link href="/admin" className="mb-4 inline-flex items-center gap-1 rounded text-[13px] font-semibold text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
      <IconChevronLeft size={14} /> All requests
    </Link>
  );
}

function AuditIcon({ action }: { action: string }) {
  const map: Record<string, { cls: string; icon: React.ReactNode }> = {
    create_request: { cls: 'bg-[#EDE9FE] text-brand-600', icon: <IconUser size={13} /> },
    approve_request: { cls: 'bg-attn-bg text-attn-fg', icon: <IconCheckCircle size={13} /> },
    send_invite: { cls: 'bg-ok-bg text-ok-fg', icon: <IconMail size={13} /> },
    resend_invite: { cls: 'bg-ok-bg text-ok-fg', icon: <IconMail size={13} /> },
    reject_request: { cls: 'bg-bad-bg text-bad-fg', icon: <IconXCircle size={13} /> },
  };
  const m = map[action] ?? { cls: 'bg-[#EEF2F6] text-muted', icon: <IconUser size={13} /> };
  return <span className={`relative z-10 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full ${m.cls}`}>{m.icon}</span>;
}

function Signature({ id, kind }: { id: string; kind: 'drawn' | 'typed' }) {
  const [typed, setTyped] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (kind !== 'typed') return;
    let alive = true;
    adminFetch(signatureUrl(id))
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) return setFailed(true);
        const body = await res.json();
        setTyped(body.text);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, kind]);

  return (
    <>
      <div className="relative flex h-[110px] items-center justify-center rounded-[12px] border border-line bg-[#FCFCFD]">
        {failed ? (
          <span className="text-[13px] text-muted">Signature unavailable</span>
        ) : kind === 'drawn' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={signatureUrl(id)} alt="Drawn signature" onError={() => setFailed(true)} className="max-h-[90px] max-w-[80%] object-contain" />
        ) : (
          <span className="text-[44px] leading-none text-ink" style={{ fontFamily: 'var(--font-caveat), cursive' }}>
            {typed ?? <span className="sr-only">Loading signature…</span>}
          </span>
        )}
        <span className="absolute bottom-[18px] left-5 right-5 h-px bg-line" aria-hidden="true" />
      </div>
      <p className="mt-2.5 flex items-center gap-1.5 text-[12px] font-semibold text-ink">
        {kind === 'drawn' ? <IconPen size={13} /> : <IconType size={13} />}
        {kind === 'drawn' ? 'Drawn signature' : 'Typed signature'}
      </p>
    </>
  );
}

type ApproveResult = 'ok' | 'conflict' | 'delivery_failed' | 'no_default_room' | 'not_found' | 'error';

function ApproveDialog({
  detail,
  onClose,
  onResult,
}: {
  detail: AdminDetail;
  onClose: () => void;
  onResult: (r: ApproveResult) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const room = detail.defaultRoom;

  const confirm = async () => {
    setBusy(true);
    let result: ApproveResult = 'error';
    try {
      const res = await postJson(`/api/admin/requests/${encodeURIComponent(detail.id)}/approve`);
      if (res.ok) result = 'ok';
      else if (res.status === 409) result = 'conflict';
      else if (res.status === 502) result = 'delivery_failed';
      else if (res.status === 404) result = 'not_found';
      else if (res.status === 400) {
        const body = await res.json().catch(() => ({}));
        result = body.reason === 'no_default_room' ? 'no_default_room' : 'error';
      }
    } catch {
      result = 'error';
    }
    onResult(result);
  };

  return (
    <Modal title="Approve and send invite?" busy={busy} onClose={onClose}>
      <dl className="mb-3 grid grid-cols-[84px_1fr] gap-x-3 gap-y-2 rounded-[10px] bg-page p-3 text-[13px]">
        <dt className="text-muted">Requester</dt>
        <dd className="font-semibold text-ink">{detail.firstName} {detail.lastName}</dd>
        <dt className="text-muted">Branch</dt>
        <dd className="font-semibold text-ink">{detail.branchName} ({detail.branchCode})</dd>
        <dt className="text-muted">Room</dt>
        <dd className="font-semibold text-ink">{room ? room.name : 'No default room'}</dd>
      </dl>
      {room ? (
        <div className="mb-4 flex gap-2 rounded-[10px] border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-[13px] text-[#1E40AF]">
          <IconMail size={15} className="mt-0.5 shrink-0" />
          <p>An email with the invitation will be sent to {detail.email}</p>
        </div>
      ) : (
        <div role="alert" className="mb-4 flex gap-2 rounded-[10px] border border-[#FCA5A5] bg-[#FEF0F0] p-3 text-[13px] text-bad-fg">
          <IconAlertCircle size={15} className="mt-0.5 shrink-0" />
          <p>No default room is configured for this dealer and region.</p>
        </div>
      )}
      <div className="flex justify-end gap-2.5">
        <AdminButton variant="secondary" onClick={onClose} disabled={busy}>Cancel</AdminButton>
        <AdminButton onClick={confirm} loading={busy} disabled={!room}>
          {busy ? 'Sending invite…' : 'Confirm and send'}
        </AdminButton>
      </div>
    </Modal>
  );
}

function RejectDialog({
  detail,
  onClose,
  onResult,
}: {
  detail: AdminDetail;
  onClose: () => void;
  onResult: (r: 'ok' | 'conflict' | 'not_found' | 'error') => void;
}) {
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const len = reason.trim().length;
  const valid = len >= 3 && len <= 500;

  const submit = async () => {
    setBusy(true);
    let result: 'ok' | 'conflict' | 'not_found' | 'error' = 'error';
    try {
      const res = await postJson(`/api/admin/requests/${encodeURIComponent(detail.id)}/reject`, { reason: reason.trim() });
      if (res.ok) result = 'ok';
      else if (res.status === 409) result = 'conflict';
      else if (res.status === 404) result = 'not_found';
    } catch {
      result = 'error';
    }
    onResult(result);
  };

  return (
    <Modal title="Reject this request?" busy={busy} onClose={onClose} initialFocusRef={ref}>
      <p className="mb-3 text-[13px] text-muted">{detail.firstName} {detail.lastName} · {detail.branchName} · {detail.id}</p>
      <label htmlFor="reject-reason" className="mb-1.5 block text-[12px] font-bold text-ink">Reason (internal only)</label>
      <textarea
        id="reject-reason"
        ref={ref}
        rows={4}
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        disabled={busy}
        aria-describedby="reject-help"
        className="w-full resize-none rounded-[10px] border border-line px-3 py-2.5 text-[14px] text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-[rgba(124,58,237,.25)]"
      />
      <div id="reject-help" className="mb-4 mt-1.5 flex items-center justify-between text-[11px] text-muted">
        <span>The requester will receive a neutral email without this reason.</span>
        <span className="font-semibold text-ink" aria-live="polite">{reason.length} / 500 · min 3</span>
      </div>
      <div className="flex justify-end gap-2.5">
        <AdminButton variant="secondary" onClick={onClose} disabled={busy}>Cancel</AdminButton>
        <AdminButton variant="destructive-solid" onClick={submit} loading={busy} disabled={!valid}>
          <IconXCircle size={15} /> Reject request
        </AdminButton>
      </div>
    </Modal>
  );
}

export default function AdminRequestPage() {
  const { id } = useParams<{ id: string }>();
  // The body mounts (and fetches) only after Shell has confirmed the session
  return (
    <Shell crumb={`Requests / ${id}`}>
      <RequestDetail />
    </Shell>
  );
}
