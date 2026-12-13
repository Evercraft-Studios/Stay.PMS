import { useEffect, useState } from 'react';
import { ArrowLeft, FileText } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import type {
  AppRoute,
  HostedLegalDocument,
  LegalPolicyKey,
  PublicLegalConfig,
} from '../shared/types.ts';
import { SiteFooter } from '../components/SiteFooter.tsx';

interface LegalDocumentPageProps {
  policyKey: LegalPolicyKey;
  legalConfig: PublicLegalConfig | null;
  onNavigate: (route: AppRoute) => void;
}

export function LegalDocumentPage({
  policyKey,
  legalConfig,
  onNavigate,
}: LegalDocumentPageProps) {
  const [doc, setDoc] = useState<HostedLegalDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundMessage, setNotFoundMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFoundMessage(null);
    api
      .getHostedLegalDocument(policyKey)
      .then((res) => {
        if (active) setDoc(res);
      })
      .catch((err) => {
        if (!active) return;
        setDoc(null);
        setNotFoundMessage(
          err instanceof ApiError ? err.message : 'This legal document is not available.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [policyKey]);

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#FAF9F6] text-[#1C1917]">
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6 lg:py-14">
        <div className="mb-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Guest Stay Portal</span>
          </button>
        </div>

        {loading ? (
          <section className="rounded-xl border border-stone-200 bg-white p-8" aria-busy="true">
            <div className="h-6 w-48 animate-pulse rounded bg-stone-200" />
            <div className="mt-4 space-y-2">
              <div className="h-4 w-full animate-pulse rounded bg-stone-100" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-stone-100" />
              <div className="h-4 w-4/6 animate-pulse rounded bg-stone-100" />
            </div>
          </section>
        ) : !doc ? (
          <section className="rounded-xl border border-stone-200 bg-white p-8 text-center">
            <FileText className="mx-auto h-6 w-6 text-stone-400" aria-hidden="true" />
            <h1 className="mt-3 font-serif text-2xl font-medium text-[#1C1917]">
              Document Not Available (404)
            </h1>
            <p className="mt-2 text-xs text-stone-600">
              {notFoundMessage || 'This policy document is disabled or hosted externally.'}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="mt-5 cursor-pointer rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23]"
            >
              Go Back to Guest Login
            </button>
          </section>
        ) : (
          <article className="rounded-xl border border-stone-200 bg-white p-6 sm:p-10">
            <header className="border-b border-stone-200 pb-5">
              {doc.hotelName && (
                <div className="text-xs font-medium uppercase tracking-wider text-[#9A6B3E]">
                  {doc.hotelName}
                </div>
              )}
              <h1 className="mt-1 font-serif text-3xl font-medium tracking-tight text-[#1C1917]">
                {doc.title}
              </h1>
              {doc.updatedAt && (
                <p className="mt-2 font-mono text-xs text-stone-500 tabular-nums">
                  Last updated: {doc.updatedAt.slice(0, 10)}
                </p>
              )}
            </header>

            <div className="mt-6 whitespace-pre-wrap break-words text-sm leading-relaxed text-stone-700">
              {doc.content}
            </div>
          </article>
        )}
      </main>

      <SiteFooter legalConfig={legalConfig} onNavigate={onNavigate} showCookieBanner={false} />
    </div>
  );
}
