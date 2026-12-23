'use client';

import * as React from 'react';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { IconAlertCircle, IconEye, IconEyeOff, IconInfo, IconShield, IconSpinner } from '@/components/admin/icons';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function LoginForm() {
  const router = useRouter();
  const expired = useSearchParams().get('expired') === '1';
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [show, setShow] = React.useState(false);
  const [errors, setErrors] = React.useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => emailRef.current?.focus(), []);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!EMAIL_RE.test(email.trim())) next.email = 'Enter a valid email address';
    if (!password) next.password = 'Enter your password';
    setErrors(next);
    setFormError('');
    if (next.email || next.password) return;

    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (res.ok) {
        router.replace('/admin');
        return;
      }
      setFormError(
        res.status === 423
          ? 'Account is temporarily locked. Please try again later.'
          : res.status === 429
            ? 'Too many login attempts. Please try again later.'
            : 'Invalid email or password'
      );
    } catch {
      setFormError('Connection problem. Please try again.');
    }
    setSubmitting(false);
  };

  const inputCls = (bad?: string) =>
    `h-10 w-full rounded-[10px] border bg-white px-3 text-[14px] text-ink placeholder:text-muted focus:outline-none focus:ring-2 ${
      bad ? 'border-[#DC2626] focus:ring-[rgba(220,38,38,.25)]' : 'border-line focus:border-brand-600 focus:ring-[rgba(124,58,237,.25)]'
    }`;

  return (
    <div className="min-h-screen">
      {expired && (
        <div role="status" className="flex items-center justify-center gap-2 border-b border-[#BFDBFE] bg-[#EFF6FF] py-3 text-[14px] font-semibold text-[#1E40AF]">
          <IconInfo size={15} />
          Your session has expired. Please sign in again.
        </div>
      )}
      <main className="flex min-h-[calc(100vh-48px)] items-center justify-center p-6">
        <div className="w-[330px] rounded-[16px] border border-line bg-white p-6 shadow-[0_8px_30px_rgb(15_23_42/0.08)]">
          <span className="mb-4 flex h-9 w-9 items-center justify-center rounded-[10px] bg-brand-600 text-white">
            <IconShield size={18} />
          </span>
          <h1 className="text-[20px] font-bold leading-tight text-ink">Admin sign in</h1>
          <p className="mb-4 text-[13px] text-muted">Line OpenChat Access Request · back office</p>

          {formError && (
            <div role="alert" className="mb-4 flex items-center gap-2 rounded-[10px] border border-[#FCA5A5] bg-[#FEF0F0] px-3 py-2 text-[13px] text-bad-fg">
              <IconAlertCircle size={14} className="shrink-0" />
              {formError}
            </div>
          )}

          <form onSubmit={onSubmit} noValidate>
            <label htmlFor="admin-email" className="mb-1.5 block text-[12px] font-semibold text-ink">Email</label>
            <input
              id="admin-email"
              ref={emailRef}
              type="email"
              autoComplete="username"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? 'admin-email-err' : undefined}
              className={inputCls(errors.email)}
            />
            {errors.email && (
              <p id="admin-email-err" className="mt-1.5 flex items-center gap-1.5 text-[12px] text-bad-fg">
                <IconAlertCircle size={12} /> {errors.email}
              </p>
            )}

            <label htmlFor="admin-password" className="mb-1.5 mt-4 block text-[12px] font-semibold text-ink">Password</label>
            <div className="relative">
              <input
                id="admin-password"
                type={show ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={!!errors.password}
                aria-describedby={errors.password ? 'admin-password-err' : undefined}
                className={`${inputCls(errors.password)} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? 'Hide password' : 'Show password'}
                aria-pressed={show}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-600"
              >
                {show ? <IconEyeOff size={15} /> : <IconEye size={15} />}
              </button>
            </div>
            {errors.password && (
              <p id="admin-password-err" className="mt-1.5 flex items-center gap-1.5 text-[12px] text-bad-fg">
                <IconAlertCircle size={12} /> {errors.password}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-brand-600 text-[14px] font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-70"
            >
              {submitting && <IconSpinner size={16} />}
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <p className="mt-4 text-center text-[11px] text-muted">Authorised administrators only. Activity is logged.</p>
        </div>
      </main>
    </div>
  );
}

export default function AdminLoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
