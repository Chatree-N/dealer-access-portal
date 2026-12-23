'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IconChat, IconSignOut, IconUser } from './icons';
import { AdminButton } from './ui';
import { postJson } from '@/lib/admin/client';

/** Checks the session (redirecting to /admin/login on 401) and renders the top bar. */
export function Shell({ crumb, children }: { crumb: string; children: React.ReactNode }) {
  const router = useRouter();
  const [email, setEmail] = React.useState<string | null>(null);
  const [signingOut, setSigningOut] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    fetch('/api/admin/me', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!alive) return;
        if (res.status === 401) {
          router.replace('/admin/login');
          return;
        }
        const data = await res.json();
        setEmail(data.user.email);
      })
      .catch(() => router.replace('/admin/login'));
    return () => {
      alive = false;
    };
  }, [router]);

  const signOut = async () => {
    setSigningOut(true);
    try {
      await postJson('/api/admin/logout');
    } finally {
      router.replace('/admin/login');
    }
  };

  if (!email) {
    return (
      <div className="min-h-screen" aria-busy="true">
        <span className="sr-only" role="status">Checking session…</span>
      </div>
    );
  }

  return (
    <>
      <header className="flex h-[62px] items-center justify-between border-b border-line bg-white px-8">
        <nav aria-label="Breadcrumb" className="flex items-center gap-3 text-[14px]">
          <Link href="/admin" className="flex items-center gap-2 rounded font-semibold text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
            <span className="flex h-[26px] w-[26px] items-center justify-center rounded-[8px] bg-brand-600 text-white">
              <IconChat size={14} />
            </span>
            OpenChat Access
          </Link>
          <span className="text-muted" aria-hidden="true">/</span>
          <span className="font-semibold text-ink" aria-current="page">{crumb}</span>
        </nav>
        <div className="flex items-center gap-4 text-[13px] text-ink">
          <span className="flex items-center gap-2">
            <IconUser size={14} className="text-muted" />
            {email}
          </span>
          <AdminButton variant="secondary" onClick={signOut} loading={signingOut} className="h-9">
            <IconSignOut size={15} />
            Sign out
          </AdminButton>
        </div>
      </header>
      <main className="mx-auto max-w-[1440px] px-8 pb-12 pt-8">{children}</main>
    </>
  );
}
