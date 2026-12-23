import type { Metadata } from 'next';
import { Caveat } from 'next/font/google';
import { ToastProvider } from '@/components/admin/ui';

const caveat = Caveat({ variable: '--font-caveat', subsets: ['latin'], weight: ['600'] });

export const metadata: Metadata = {
  title: 'OpenChat Access · Admin',
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${caveat.variable} min-h-screen bg-page text-ink`}>
      <ToastProvider>{children}</ToastProvider>
    </div>
  );
}
