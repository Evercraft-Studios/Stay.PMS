import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { LegalPolicyMode, type AppRoute, type PublicLegalConfig } from '../shared/types.ts';

export const MIT_LICENSE_TEXT = `MIT License

Copyright (c) 2026 @canialhk

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const COOKIE_NOTICE_DISMISSED_KEY = 'pms_cookie_notice_dismissed';

interface SiteFooterProps {
  legalConfig?: PublicLegalConfig | null;
  onNavigate?: (route: AppRoute) => void;
  showCookieBanner?: boolean;
}

export function SiteFooter({
  legalConfig = null,
  onNavigate,
  showCookieBanner = true,
}: SiteFooterProps) {
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [cookieDismissed, setCookieDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(COOKIE_NOTICE_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!licenseOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLicenseOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [licenseOpen]);

  const policyLinks = [
    legalConfig?.terms,
    legalConfig?.privacy,
    legalConfig?.cookies,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item && item.enabled && item.url));

  const cookiePolicy = legalConfig?.cookies;
  const shouldShowCookieBanner =
    showCookieBanner && Boolean(cookiePolicy?.enabled && cookiePolicy.url) && !cookieDismissed;

  function dismissCookieBanner() {
    setCookieDismissed(true);
    try {
      window.localStorage.setItem(COOKIE_NOTICE_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage failures
    }
  }

  function renderPolicyLink(
    title: string,
    url: string,
    mode: LegalPolicyMode,
    extraClass = ''
  ) {
    if (mode === LegalPolicyMode.EXTERNAL_URL) {
      return (
        <a
          key={title}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className={`text-xs text-stone-500 underline-offset-4 hover:text-[#1C1917] hover:underline ${extraClass}`}
        >
          {title}
        </a>
      );
    }
    return (
      <a
        key={title}
        href={url}
        onClick={(e) => {
          if (onNavigate && (url === '/legal/terms' || url === '/legal/privacy' || url === '/legal/cookies')) {
            e.preventDefault();
            onNavigate(url);
          }
        }}
        className={`text-xs text-stone-500 underline-offset-4 hover:text-[#1C1917] hover:underline ${extraClass}`}
      >
        {title}
      </a>
    );
  }

  return (
    <>
      {shouldShowCookieBanner && cookiePolicy?.url && (
        <div
          role="region"
          aria-label="Cookie notice"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white/95 px-4 py-3 backdrop-blur-sm"
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <p className="text-xs leading-relaxed text-stone-600">
              This portal uses essential cookies to maintain active stay and member sessions. Read our{' '}
              {cookiePolicy.mode === LegalPolicyMode.EXTERNAL_URL ? (
                <a
                  href={cookiePolicy.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-[#1C1917] underline underline-offset-2"
                >
                  {cookiePolicy.title}
                </a>
              ) : (
                <a
                  href={cookiePolicy.url}
                  onClick={(e) => {
                    if (
                      onNavigate &&
                      (cookiePolicy.url === '/legal/terms' ||
                        cookiePolicy.url === '/legal/privacy' ||
                        cookiePolicy.url === '/legal/cookies')
                    ) {
                      e.preventDefault();
                      onNavigate(cookiePolicy.url);
                    }
                  }}
                  className="font-medium text-[#1C1917] underline underline-offset-2"
                >
                  {cookiePolicy.title}
                </a>
              )}
              .
            </p>
            <button
              type="button"
              onClick={dismissCookieBanner}
              className="cursor-pointer rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50 whitespace-nowrap shrink-0"
            >
              Acknowledge
            </button>
          </div>
        </div>
      )}

      <footer className="border-t border-stone-200/80 bg-white/80">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            {policyLinks.map((policy) =>
              policy.url ? renderPolicyLink(policy.title, policy.url, policy.mode) : null
            )}
          </div>

          <button
            type="button"
            onClick={() => setLicenseOpen(true)}
            className="cursor-pointer text-xs text-stone-500 underline-offset-4 hover:text-[#1C1917] hover:underline"
          >
            MIT License · @canialhk
          </button>
        </div>
      </footer>

      {licenseOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setLicenseOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mit-license-modal-title"
            className="w-full max-w-lg rounded-xl border border-stone-200 bg-white p-6 text-[#1C1917]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-stone-200 pb-3">
              <div>
                <h2
                  id="mit-license-modal-title"
                  className="text-base font-semibold text-[#1C1917]"
                >
                  Open-Source Software License
                </h2>
                <p className="mt-0.5 text-xs text-stone-500">MIT License · Copyright (c) 2026 @canialhk</p>
              </div>
              <button
                type="button"
                aria-label="Close license modal"
                onClick={() => setLicenseOpen(false)}
                className="cursor-pointer rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-[#1C1917]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <pre className="mt-4 max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-stone-200 bg-[#FAF9F6] p-4 font-mono text-[11px] leading-relaxed text-stone-700">
              {MIT_LICENSE_TEXT}
            </pre>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setLicenseOpen(false)}
                className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
