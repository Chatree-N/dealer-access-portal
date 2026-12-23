'use client';

import * as React from 'react';
import { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Shell } from '@/components/admin/Shell';
import { AdminButton, MismatchBadge, Skel, StatusBadge } from '@/components/admin/ui';
import {
  IconChevronRight,
  IconClock,
  IconInbox,
  IconAlertCircle,
  IconPen,
  IconRefresh,
  IconSearch,
  IconType,
} from '@/components/admin/icons';
import { adminFetch, type AdminListResponse, type RequestStatus } from '@/lib/admin/client';
import { formatDateTime } from '@/lib/admin/format';

const PAGE_SIZE = 20;
const STATUSES: RequestStatus[] = ['pending_review', 'approved', 'invite_sent', 'rejected'];
const TABS: { key: RequestStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending_review', label: 'Pending review' },
  { key: 'approved', label: 'Approved' },
  { key: 'invite_sent', label: 'Invite sent' },
  { key: 'rejected', label: 'Rejected' },
];

const GRID = 'grid grid-cols-[130px_minmax(0,1.1fr)_minmax(0,1.5fr)_150px_100px_minmax(290px,1fr)_28px] items-center gap-4 px-5';

function useDebounced(value: string, ms: number) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

function RequestsList() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  const statusParam = sp.get('status');
  const status = STATUSES.includes(statusParam as RequestStatus) ? (statusParam as RequestStatus) : null;
  const urlBranch = sp.get('branchCode') ?? '';
  const urlSearch = sp.get('search') ?? '';
  const page = Math.max(1, parseInt(sp.get('page') ?? '1', 10) || 1);

  const [branchInput, setBranchInput] = React.useState(urlBranch);
  const [searchInput, setSearchInput] = React.useState(urlSearch);
  const branchDebounced = useDebounced(branchInput, 300);
  const searchDebounced = useDebounced(searchInput, 300);

  const [reloadKey, setReloadKey] = React.useState(0);
  const queryKey = JSON.stringify([status, urlBranch, urlSearch, page, reloadKey]);
  const [result, setResult] = React.useState<{
    key: string;
    data: AdminListResponse | null;
    error: { status?: number } | null;
  } | null>(null);
  // Keep the previous result while a new query loads so counts do not flicker
  const loading = result?.key !== queryKey;
  const data = result?.data ?? null;
  const error = !loading ? (result?.error ?? null) : null;

  const update = React.useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [sp, router, pathname]
  );

  // Debounced inputs -> URL (resets to page 1)
  React.useEffect(() => {
    if (branchDebounced !== urlBranch || searchDebounced !== urlSearch) {
      update({ branchCode: branchDebounced.trim() || null, search: searchDebounced.trim() || null, page: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchDebounced, searchDebounced]);

  // URL changed externally (back/forward, clear filters): sync the inputs (adjust state during render)
  const [seenUrl, setSeenUrl] = React.useState({ urlBranch, urlSearch });
  if (seenUrl.urlBranch !== urlBranch || seenUrl.urlSearch !== urlSearch) {
    setSeenUrl({ urlBranch, urlSearch });
    if (urlBranch !== branchDebounced) setBranchInput(urlBranch);
    if (urlSearch !== searchDebounced) setSearchInput(urlSearch);
  }

  React.useEffect(() => {
    const ctrl = new AbortController();
    const qs = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (status) qs.set('status', status);
    if (urlBranch) qs.set('branchCode', urlBranch);
    if (urlSearch) qs.set('search', urlSearch);
    adminFetch(`/api/admin/requests?${qs}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (res.status === 401) return;
        if (!res.ok) setResult({ key: queryKey, data: null, error: { status: res.status } });
        else setResult({ key: queryKey, data: await res.json(), error: null });
      })
      .catch((e) => {
        if (e?.name === 'AbortError') return;
        setResult({ key: queryKey, data: null, error: {} });
      });
    return () => ctrl.abort();
  }, [status, urlBranch, urlSearch, page, queryKey]);

  const hasFilters = !!(status || urlBranch || urlSearch || branchInput || searchInput);
  const clearFilters = () => {
    setBranchInput('');
    setSearchInput('');
    router.replace(pathname, { scroll: false });
  };

  const counts = data?.counts;
  const total = data?.pagination.total ?? 0;
  const totalPages = data?.pagination.totalPages ?? 1;
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  const num = (n: number | undefined) => (n === undefined ? '–' : String(n));

  return (
    <>
      <div className="mb-5 flex items-center gap-3">
        <h1 className="text-[24px] font-bold text-ink">Access requests</h1>
        {counts && (
          <span className="rounded-full bg-[#EEF2F6] px-2.5 py-0.5 text-[12px] font-semibold text-ink">{counts.all} total</span>
        )}
        {counts && counts.pending_review > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FCD34D] bg-warn-bg px-2.5 py-0.5 text-[12px] font-semibold text-warn-fg">
            <IconClock size={13} />
            {counts.pending_review} pending review
          </span>
        )}
      </div>

      <div className="mb-4 flex items-center gap-2 rounded-[16px] border border-line bg-white p-2.5">
        <div role="group" aria-label="Filter by status" className="flex items-center gap-2">
          {TABS.map((t) => {
            const active = (status ?? 'all') === t.key;
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={active}
                onClick={() => update({ status: t.key === 'all' ? null : t.key, page: null })}
                className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                  active ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink hover:bg-page'
                }`}
              >
                {t.label}
                <span className={`text-[12px] font-medium ${active ? 'text-white/90' : 'text-muted'}`}>
                  {num(counts?.[t.key])}
                </span>
              </button>
            );
          })}
        </div>
        <span className="mx-1 h-6 w-px bg-line" aria-hidden="true" />
        <input
          type="text"
          inputMode="numeric"
          maxLength={4}
          aria-label="Branch code"
          placeholder="Branch code"
          value={branchInput}
          onChange={(e) => setBranchInput(e.target.value.replace(/\D/g, ''))}
          className="h-10 w-[125px] rounded-[10px] border border-line bg-white px-3 text-[13px] text-ink placeholder:text-muted focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-[rgba(124,58,237,.25)]"
        />
        <div className="relative flex-1">
          <IconSearch size={15} className="pointer-events-none absolute left-3 top-3 text-muted" />
          <input
            type="search"
            aria-label="Search name or email"
            placeholder="Search name or email"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="h-10 w-full rounded-[10px] border border-line bg-white pl-9 pr-3 text-[13px] text-ink placeholder:text-muted focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-[rgba(124,58,237,.25)]"
          />
        </div>
        <button
          type="button"
          onClick={clearFilters}
          disabled={!hasFilters}
          className={`px-3 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-brand-600 ${hasFilters ? 'text-brand-600' : 'cursor-default text-muted'}`}
        >
          Clear filters
        </button>
      </div>

      <section aria-label="Requests" className="overflow-hidden rounded-[16px] border border-line bg-white">
        <div className={`${GRID} h-11 border-b border-line text-[11px] font-bold uppercase tracking-wider text-muted`} role="presentation">
          <span>Request ID</span>
          <span>Requester</span>
          <span>Dealer / Branch</span>
          <span>Submitted ↓</span>
          <span>Signature</span>
          <span>Status</span>
          <span />
        </div>

        {loading ? (
          <div role="status" aria-busy="true" aria-label="Loading requests">
            <span className="sr-only">Loading requests…</span>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className={`${GRID} h-[46px] border-b border-line/60`}>
                <Skel className="h-4 w-20" />
                <Skel className="h-4 w-40" />
                <Skel className="h-4 w-36" />
                <Skel className="h-4 w-28" />
                <Skel className="h-4 w-16" />
                <Skel className="h-5 w-28 rounded-full" />
                <span />
              </div>
            ))}
          </div>
        ) : error ? (
          <Empty
            tone="bad"
            icon={<IconAlertCircle size={22} />}
            title="We couldn't load requests"
            body={`Check your connection and try again. If this keeps happening, contact the platform team.${error.status ? ` (Error ${error.status})` : ''}`}
            action={
              <AdminButton onClick={() => setReloadKey((k) => k + 1)}>
                <IconRefresh size={15} />
                Retry
              </AdminButton>
            }
          />
        ) : data && data.requests.length === 0 ? (
          counts && counts.all === 0 && !hasFilters ? (
            <Empty
              icon={<IconInbox size={22} />}
              title="No access requests yet"
              body="New requests from the public form will appear here."
            />
          ) : (
            <Empty
              icon={<IconSearch size={22} />}
              title="No requests match your filters"
              body="Try a different status, branch code or search term."
              action={
                <AdminButton variant="secondary" onClick={clearFilters} className="border-[#DDD6FE] bg-brand-50 text-brand-600">
                  Clear filters
                </AdminButton>
              }
            />
          )
        ) : (
          <ul>
            {data?.requests.map((r) => {
              const pending = r.status === 'pending_review';
              return (
                <li
                  key={r.id}
                  onClick={() => router.push(`/admin/requests/${r.id}`)}
                  className={`${GRID} min-h-[46px] cursor-pointer border-b border-line/60 py-2 border-l-[3px] ${
                    pending ? 'border-l-[#D97706] bg-[#FFFBEB]' : 'border-l-transparent hover:bg-page'
                  }`}
                >
                  <Link
                    href={`/admin/requests/${r.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className={`rounded font-mono text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-brand-600 ${pending ? 'text-warn-fg' : 'text-ink'}`}
                  >
                    {r.id}
                  </Link>
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-semibold text-ink">{r.firstName} {r.lastName}</span>
                    <span className="block truncate text-[12px] text-muted">{r.email}</span>
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-ink">{r.dealerName} · {r.branchName}</span>
                    <span className="block font-mono text-[11px] text-muted">{r.branchCode}</span>
                  </span>
                  <span className="text-[13px] text-ink">{formatDateTime(r.createdAt)}</span>
                  <span className="flex items-center gap-1.5 text-[13px] text-ink">
                    {r.signatureKind === 'drawn' ? <IconPen size={14} /> : <IconType size={14} />}
                    {r.signatureKind === 'drawn' ? 'Drawn' : 'Typed'}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={r.status} />
                    {r.domainMismatch && <MismatchBadge />}
                  </span>
                  <IconChevronRight size={16} className="text-muted" />
                </li>
              );
            })}
          </ul>
        )}

        {!loading && !error && data && data.requests.length > 0 && (
          <div className="flex items-center justify-between px-5 py-3.5 text-[13px] text-ink">
            <span>Showing {from}-{to} of {total}</span>
            <div className="flex items-center gap-3">
              <span className="text-muted">{PAGE_SIZE} per page</span>
              <AdminButton variant="secondary" className="h-9" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
                Previous
              </AdminButton>
              <span className="font-semibold" aria-live="polite">{page} / {totalPages}</span>
              <AdminButton variant="secondary" className="h-9" disabled={page >= totalPages} onClick={() => update({ page: String(page + 1) })}>
                Next
              </AdminButton>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function Empty({
  icon,
  title,
  body,
  action,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
  tone?: 'bad';
}) {
  return (
    <div className="flex min-h-[440px] flex-col items-center justify-center px-6 text-center">
      <span className={`mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] ${tone === 'bad' ? 'bg-bad-bg text-bad-fg' : 'bg-[#EDE9FE] text-brand-600'}`}>
        {icon}
      </span>
      <h2 className="text-[16px] font-bold text-ink">{title}</h2>
      <p className="mb-4 mt-1.5 max-w-[300px] text-[13px] text-muted">{body}</p>
      {action}
    </div>
  );
}

export default function AdminListPage() {
  return (
    <Shell crumb="Requests">
      <Suspense fallback={null}>
        <RequestsList />
      </Suspense>
    </Shell>
  );
}
