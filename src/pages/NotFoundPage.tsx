import { ArrowLeft, Compass } from 'lucide-react';
import type { AppRoute, GuestPortalBranding, PublicLegalConfig } from '../shared/types.ts';
import { SiteFooter } from '../components/SiteFooter.tsx';

interface NotFoundPageProps {
  branding?: GuestPortalBranding;
  legalConfig: PublicLegalConfig | null;
  onNavigate: (route: AppRoute) => void;
}

export function NotFoundPage({ branding, legalConfig, onNavigate }: NotFoundPageProps) {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#FAF9F6] text-[#1C1917]">
      {branding?.propertyConfigured && branding.hotelName && (
        <header className="border-b border-stone-200 bg-white">
          <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {branding.logoUrl && (
                <img
                  src={branding.logoUrl}
                  alt={branding.hotelName}
                  className="h-8 w-8 rounded border border-stone-200 object-cover"
                />
              )}
              <span className="truncate font-serif text-lg font-medium text-[#1C1917]">
                {branding.hotelName}
              </span>
            </div>
          </div>
        </header>
      )}

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-4 py-16 text-center sm:px-6">
        <section className="w-full rounded-xl border border-stone-200 bg-white p-8 sm:p-10">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-stone-200 bg-[#FAF9F6] text-[#9A6B3E]">
            <Compass className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="mt-4 font-mono text-xs font-medium uppercase tracking-widest text-[#9A6B3E] tabular-nums">
            404
          </div>
          <h1 className="mt-1 font-serif text-3xl font-medium tracking-tight text-[#1C1917]">
            Page Not Found
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-stone-600">
            The page you requested does not exist or is currently unavailable.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#1E3A2F] px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#162C23]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Go Back to Guest Login</span>
            </button>
          </div>
        </section>
      </main>

      <SiteFooter legalConfig={legalConfig} onNavigate={onNavigate} showCookieBanner={false} />
    </div>
  );
}
