'use client';

import { getLogoutHref, useAuthUser, withPageAuthRequiredCompat } from '@/lib/auth-client';
import { useLanguage } from '@/contexts/LanguageContext';
import Link from 'next/link';
import { ShoppingBag, Heart, LogOut, ChevronRight } from 'lucide-react';

function ProfilePage() {
  const { user } = useAuthUser();
  const hi = useLanguage().language === 'hi';
  const joined = user?.createdAt || user?.created_at;
  return (
    <section className="mx-auto max-w-2xl px-4 py-10 sm:py-16">
      <h1 className="mb-5 text-3xl font-semibold tracking-tight">{hi ? 'मेरा खाता' : 'My account'}</h1>
      <div className="rounded-3xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          {user?.picture && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.picture} alt="" className="size-16 rounded-full object-cover" />
          )}
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {user?.name && <h2 className="text-xl font-semibold">{user.name}</h2>}
            <p className="text-muted-foreground">{user?.email}</p>
            {user?.emailVerified === true && <p className="text-sm">{hi ? 'ईमेल सत्यापित' : 'Email verified'}</p>}
            {joined && <p className="text-sm text-muted-foreground">{hi ? 'सदस्यता की तारीख' : 'Member since'} {new Date(joined).toLocaleDateString(hi ? 'hi-IN' : 'en-IN')}</p>}
          </div>
        </div>
        <nav className="mt-6 divide-y divide-border border-y border-border">
          {[
            ['/orders', ShoppingBag, hi ? 'मेरे ऑर्डर' : 'My orders'],
            ['/wishlist', Heart, hi ? 'मेरी विशलिस्ट' : 'Wishlist'],
          ].map(([href, Icon, label]) => (
            <Link key={href} href={href} className="flex items-center gap-3 py-4 font-medium hover:text-primary">
              <Icon size={19} />{label}<ChevronRight size={18} className="ml-auto" />
            </Link>
          ))}
        </nav>
        <a href={getLogoutHref('/')} className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline">
          <LogOut size={16} />{hi ? 'साइन आउट' : 'Sign out'}
        </a>
      </div>
    </section>
  );
}

export default withPageAuthRequiredCompat(ProfilePage, { returnTo: '/profile' });
