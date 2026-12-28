// apps/web/src/app/(protected)/brand/layout.tsx
//
// The brand workspace shell: sign-in check, header and the account menu.

import Link from 'next/link';
import { UserButton } from '@clerk/nextjs';

import { requireAuth } from '@/lib/auth/require-auth';

export default async function BrandLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireAuth();

  return (
    <div className="min-h-screen bg-[#080d12] text-slate-100">
      <header className="flex h-[68px] items-center justify-between border-b border-[#23323d] bg-[#0b131a] px-5 sm:px-8">
        <div className="flex min-w-0 items-center gap-4 sm:gap-6">
          <Link
            href="/brand"
            className="flex shrink-0 items-center gap-3 text-lg font-semibold"
          >
            <span className="grid size-9 place-items-center rounded-xl bg-emerald-400 font-black text-slate-950">
              S
            </span>
            socialbucks<span className="text-emerald-400">.</span>
          </Link>
          <div className="min-w-0">
            <p className="text-xs text-slate-500">BRAND WORKSPACE</p>
            <p className="mt-1 truncate text-sm font-medium text-slate-200">
              Your campaigns, in one place
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          <Link
            href="/brand"
            className="hidden text-xs text-slate-400 hover:text-slate-200 sm:block"
          >
            Brand home
          </Link>
          <UserButton />
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] p-5 sm:p-8 lg:p-10">
        {children}
      </main>
    </div>
  );
}
