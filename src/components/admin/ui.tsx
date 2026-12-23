'use client';

import * as React from 'react';
import {
  IconAlertCircle,
  IconCheckCircle,
  IconClock,
  IconInfo,
  IconMail,
  IconSpinner,
  IconWarn,
  IconXCircle,
} from './icons';
import type { RequestStatus } from '@/lib/admin/client';

/* ---------- Status badge (icon + label, never colour alone) ---------- */

const STATUS: Record<RequestStatus, { label: string; cls: string; Icon: typeof IconClock }> = {
  pending_review: { label: 'Pending review', cls: 'bg-warn-bg text-warn-fg border-[#FCD34D]', Icon: IconClock },
  approved: { label: 'Approved', cls: 'bg-attn-bg text-attn-fg border-[#FDBA74]', Icon: IconWarn },
  invite_sent: { label: 'Invite sent', cls: 'bg-ok-bg text-ok-fg border-[#86EFAC]', Icon: IconMail },
  rejected: { label: 'Rejected', cls: 'bg-bad-bg text-bad-fg border-[#FCA5A5]', Icon: IconXCircle },
};

export function StatusBadge({ status }: { status: RequestStatus }) {
  const { label, cls, Icon } = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-[12px] font-semibold ${cls}`}>
      <Icon size={13} />
      {label}
    </span>
  );
}

export function MismatchBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FDBA74] bg-[#FFF7ED] px-2.5 py-[3px] text-[12px] font-semibold text-attn-fg">
      <IconWarn size={13} />
      Domain mismatch
    </span>
  );
}

/* ---------- Buttons ---------- */

type BtnVariant = 'primary' | 'secondary' | 'destructive' | 'destructive-solid';
const BTN: Record<BtnVariant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 border border-transparent',
  secondary: 'bg-white text-ink border border-line hover:bg-page',
  destructive: 'bg-white text-bad-fg border border-[#FCA5A5] hover:bg-bad-bg/50',
  'destructive-solid': 'bg-[#B91C1C] text-white hover:bg-[#991B1B] border border-transparent',
};

export const AdminButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; loading?: boolean; full?: boolean }
>(({ variant = 'primary', loading, full, className = '', children, disabled, ...rest }, ref) => (
  <button
    ref={ref}
    disabled={disabled || loading}
    className={`inline-flex h-10 items-center justify-center gap-2 rounded-[10px] px-4 text-[14px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed disabled:opacity-50 ${BTN[variant]} ${full ? 'w-full' : ''} ${className}`}
    {...rest}
  >
    {loading ? <IconSpinner size={16} /> : null}
    {children}
  </button>
));
AdminButton.displayName = 'AdminButton';

/* ---------- Banner ---------- */

const BANNER = {
  warning: { cls: 'bg-[#FFF7ED] border-[#FDBA74] text-attn-fg', Icon: IconWarn },
  error: { cls: 'bg-[#FEF0F0] border-[#FCA5A5] text-bad-fg', Icon: IconAlertCircle },
  info: { cls: 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]', Icon: IconInfo },
};

export function Banner({
  kind,
  children,
  action,
  role,
}: {
  kind: keyof typeof BANNER;
  children: React.ReactNode;
  action?: React.ReactNode;
  role?: 'alert' | 'status';
}) {
  const { cls, Icon } = BANNER[kind];
  return (
    <div
      role={role ?? (kind === 'info' ? 'status' : 'alert')}
      className={`flex items-center gap-3 rounded-[12px] border px-4 py-2.5 text-[14px] font-semibold ${cls}`}
    >
      <Icon size={16} className="shrink-0" />
      <div className="flex-1">{children}</div>
      {action}
    </div>
  );
}

/* ---------- Toasts (bottom-right, 24px inset) ---------- */

interface ToastItem {
  id: number;
  kind: 'success' | 'error';
  text: string;
}
const ToastCtx = React.createContext<(kind: 'success' | 'error', text: string) => void>(() => {});
export const useToast = () => React.useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const nextId = React.useRef(1);
  const push = React.useCallback((kind: 'success' | 'error', text: string) => {
    const id = nextId.current++;
    setItems((cur) => [...cur, { id, kind, text }]);
    window.setTimeout(() => setItems((cur) => cur.filter((t) => t.id !== id)), 6000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-6 right-6 z-50 flex flex-col items-end gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-center gap-2 rounded-[12px] px-4 py-3 text-[14px] font-semibold text-white shadow-dialog ${
              t.kind === 'error' ? 'bg-[#991B1B]' : 'bg-[#14532D]'
            }`}
          >
            {t.kind === 'error' ? <IconAlertCircle size={16} /> : <IconCheckCircle size={16} />}
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Modal dialog with focus trap ---------- */

const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Modal({
  title,
  busy,
  onClose,
  children,
  initialFocusRef,
}: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: React.ReactNode;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const busyRef = React.useRef(busy);
  React.useEffect(() => {
    busyRef.current = busy;
  });

  React.useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const first = initialFocusRef?.current ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      } else if (!node.contains(document.activeElement)) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[rgb(15_23_42/0.5)] p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-[436px] rounded-[16px] bg-white p-5 shadow-dialog"
      >
        <h2 id={titleId} className="mb-4 text-[20px] font-bold text-ink">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

/* ---------- Skeleton block ---------- */
export function Skel({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-[#E8EDF3] ${className}`} />;
}
