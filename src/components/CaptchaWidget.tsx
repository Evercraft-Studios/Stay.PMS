import { useEffect, useRef, useState } from 'react';
import 'altcha';
import type { AltchaWidgetElement } from 'altcha/types/generic';
import '@cap.js/widget';
import type { CapWidget as CapWidgetElement } from '@cap.js/widget';
import { AlertCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.ts';
import { CaptchaProvider, type CaptchaActionKey } from '../shared/types.ts';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'altcha-widget': React.DetailedHTMLProps<
        React.HTMLAttributes<AltchaWidgetElement> & {
          challenge?: string;
          configuration?: string;
          name?: string;
          auto?: string;
          ref?: React.Ref<AltchaWidgetElement>;
        },
        AltchaWidgetElement
      >;
      'cap-widget': React.DetailedHTMLProps<
        React.HTMLAttributes<CapWidgetElement> & {
          'data-cap-api-endpoint'?: string;
          'data-cap-worker-count'?: string;
          'data-cap-hidden-field-name'?: string;
          ref?: React.Ref<CapWidgetElement>;
        },
        CapWidgetElement
      >;
    }
  }
}

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

interface GrecaptchaApi {
  ready: (cb: () => void) => void;
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark';
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => number;
  reset: (widgetId?: number) => void;
  execute: (siteKey: string, options: { action: string }) => Promise<string>;
}

interface HcaptchaApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark';
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove?: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    grecaptcha?: GrecaptchaApi;
    hcaptcha?: HcaptchaApi;
  }
}

const scriptLoadPromises = new Map<string, Promise<void>>();

function loadExternalScript(src: string): Promise<void> {
  const existingPromise = scriptLoadPromises.get(src);
  if (existingPromise) return existingPromise;

  const promise = new Promise<void>((resolve, reject) => {
    const existingEl = document.querySelector(`script[src="${src}"]`);
    if (existingEl) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptLoadPromises.delete(src);
      reject(new Error(`Unable to load CAPTCHA script (${src})`));
    };
    document.head.appendChild(script);
  });

  scriptLoadPromises.set(src, promise);
  return promise;
}

export interface CaptchaOverrideConfig {
  provider: CaptchaProvider;
  siteKey?: string;
  challengeUrl?: string;
  capEndpoint?: string;
}

interface CaptchaWidgetProps {
  action: CaptchaActionKey;
  overrideConfig?: CaptchaOverrideConfig;
  resetKey?: number;
  onTokenChange: (token: string | null) => void;
  onRequiredChange?: (required: boolean) => void;
}

function normalizeClientCapEndpoint(provider: CaptchaProvider, raw?: string): string {
  if (provider === CaptchaProvider.CAP_EMBEDDED) {
    return '/api/public/captcha/cap/';
  }
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  return trimmed ? `${trimmed}/` : '';
}

export function CaptchaWidget({
  action,
  overrideConfig,
  resetKey = 0,
  onTokenChange,
  onRequiredChange,
}: CaptchaWidgetProps) {
  const [resolvedConfig, setResolvedConfig] = useState<{
    loaded: boolean;
    required: boolean;
    provider: CaptchaProvider;
    siteKey: string;
    challengeUrl: string;
    capEndpoint: string;
  }>(() =>
    overrideConfig
      ? {
          loaded: true,
          required: overrideConfig.provider !== CaptchaProvider.NONE,
          provider: overrideConfig.provider,
          siteKey: overrideConfig.siteKey ?? '',
          challengeUrl:
            overrideConfig.challengeUrl ?? '/api/public/captcha/altcha-challenge',
          capEndpoint: normalizeClientCapEndpoint(
            overrideConfig.provider,
            overrideConfig.capEndpoint
          ),
        }
      : {
          loaded: false,
          required: false,
          provider: CaptchaProvider.NONE,
          siteKey: '',
          challengeUrl: '/api/public/captcha/altcha-challenge',
          capEndpoint: '',
        }
  );
  const [widgetError, setWidgetError] = useState<string | null>(null);
  const [v3Status, setV3Status] = useState<'loading' | 'ready' | 'error'>('loading');

  const altchaRef = useRef<AltchaWidgetElement | null>(null);
  const capRef = useRef<CapWidgetElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetInstanceRef = useRef<string | number | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);
  const onRequiredChangeRef = useRef(onRequiredChange);

  onTokenChangeRef.current = onTokenChange;
  onRequiredChangeRef.current = onRequiredChange;

  useEffect(() => {
    if (overrideConfig) {
      const required = overrideConfig.provider !== CaptchaProvider.NONE;
      setResolvedConfig({
        loaded: true,
        required,
        provider: overrideConfig.provider,
        siteKey: overrideConfig.siteKey ?? '',
        challengeUrl:
          overrideConfig.challengeUrl ?? '/api/public/captcha/altcha-challenge',
        capEndpoint: normalizeClientCapEndpoint(
          overrideConfig.provider,
          overrideConfig.capEndpoint
        ),
      });
      onRequiredChangeRef.current?.(required);
      onTokenChangeRef.current(null);
      return;
    }

    let active = true;
    api
      .getPublicCaptchaConfig(action)
      .then((cfg) => {
        if (!active) return;
        setResolvedConfig({
          loaded: true,
          required: cfg.required,
          provider: cfg.provider,
          siteKey: cfg.siteKey ?? '',
          challengeUrl: cfg.challengeUrl ?? '/api/public/captcha/altcha-challenge',
          capEndpoint: normalizeClientCapEndpoint(cfg.provider, cfg.capEndpoint),
        });
        onRequiredChangeRef.current?.(cfg.required);
        if (!cfg.required) {
          onTokenChangeRef.current(null);
        }
      })
      .catch(() => {
        if (!active) return;
        setResolvedConfig({
          loaded: true,
          required: false,
          provider: CaptchaProvider.NONE,
          siteKey: '',
          challengeUrl: '/api/public/captcha/altcha-challenge',
          capEndpoint: '',
        });
        onRequiredChangeRef.current?.(false);
      });

    return () => {
      active = false;
    };
  }, [
    action,
    overrideConfig?.provider,
    overrideConfig?.siteKey,
    overrideConfig?.challengeUrl,
    overrideConfig?.capEndpoint,
  ]);

  // ALTCHA event listener
  useEffect(() => {
    if (!resolvedConfig.required || resolvedConfig.provider !== CaptchaProvider.ALTCHA) {
      return;
    }
    const el = altchaRef.current;
    if (!el) return;

    const handleStateChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ payload?: string; state?: string }>).detail;
      if (!detail) return;
      if (detail.state === 'verified' && detail.payload) {
        setWidgetError(null);
        onTokenChangeRef.current(detail.payload);
      } else {
        onTokenChangeRef.current(null);
        if (detail.state === 'error') {
          setWidgetError('Verification challenge failed. Click reload to try again.');
        } else if (detail.state === 'expired') {
          setWidgetError('Verification expired. Complete the check again.');
        }
      }
    };

    el.addEventListener('statechange', handleStateChange);
    return () => {
      el.removeEventListener('statechange', handleStateChange);
    };
  }, [resolvedConfig.required, resolvedConfig.provider, resolvedConfig.challengeUrl]);

  // Cap (CAP_EMBEDDED & CAP_STANDALONE) event listeners & local WASM URL configuration
  useEffect(() => {
    const isCap =
      resolvedConfig.provider === CaptchaProvider.CAP_EMBEDDED ||
      resolvedConfig.provider === CaptchaProvider.CAP_STANDALONE;
    if (!resolvedConfig.required || !isCap) {
      return;
    }

    if (resolvedConfig.provider === CaptchaProvider.CAP_EMBEDDED) {
      window.CAP_CUSTOM_HASHWX_URL = `${window.location.origin}/api/public/captcha/cap/hashwx.wasm`;
      if (!resolvedConfig.capEndpoint) {
        setWidgetError('Embedded Cap endpoint is unavailable.');
        return;
      }
    } else {
      window.CAP_CUSTOM_HASHWX_URL = undefined;
      if (!resolvedConfig.capEndpoint) {
        setWidgetError('Cap Instance Endpoint is not configured by the property administrator.');
        return;
      }
    }

    const el = capRef.current;
    if (!el) return;
    setWidgetError(null);

    const handleSolve = (ev: Event) => {
      const detail = (ev as CustomEvent<{ token?: string }>).detail;
      if (detail?.token) {
        setWidgetError(null);
        onTokenChangeRef.current(detail.token);
      }
    };
    const handleReset = () => {
      onTokenChangeRef.current(null);
    };
    const handleError = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      onTokenChangeRef.current(null);
      setWidgetError(
        detail?.message || 'Cap verification encountered an error. Click the widget to retry.'
      );
    };

    el.addEventListener('solve', handleSolve);
    el.addEventListener('reset', handleReset);
    el.addEventListener('error', handleError);
    return () => {
      el.removeEventListener('solve', handleSolve);
      el.removeEventListener('reset', handleReset);
      el.removeEventListener('error', handleError);
    };
  }, [resolvedConfig.required, resolvedConfig.provider, resolvedConfig.capEndpoint]);

  // External Third-Party Widget Lifecycle
  useEffect(() => {
    const { required, provider, siteKey } = resolvedConfig;
    if (
      !required ||
      provider === CaptchaProvider.NONE ||
      provider === CaptchaProvider.ALTCHA ||
      provider === CaptchaProvider.CAP_EMBEDDED ||
      provider === CaptchaProvider.CAP_STANDALONE
    ) {
      return;
    }
    if (!siteKey) {
      setWidgetError('CAPTCHA Site Key is not configured by the property administrator.');
      return;
    }

    let cancelled = false;
    setWidgetError(null);
    onTokenChangeRef.current(null);

    async function mountExternal() {
      const container = containerRef.current;
      if (!container && provider !== CaptchaProvider.GOOGLE_RECAPTCHA_V3) return;
      if (container) container.innerHTML = '';

      try {
        if (provider === CaptchaProvider.CLOUDFLARE_TURNSTILE) {
          await loadExternalScript(
            'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
          );
          if (cancelled || !container || !window.turnstile) return;
          widgetInstanceRef.current = window.turnstile.render(container, {
            sitekey: siteKey,
            theme: 'light',
            callback: (tok) => {
              setWidgetError(null);
              onTokenChangeRef.current(tok);
            },
            'expired-callback': () => onTokenChangeRef.current(null),
            'error-callback': () => {
              onTokenChangeRef.current(null);
              setWidgetError('Turnstile challenge could not verify. Check Site Key or domain.');
            },
          });
        } else if (provider === CaptchaProvider.GOOGLE_RECAPTCHA_V2) {
          await loadExternalScript(
            'https://www.google.com/recaptcha/api.js?render=explicit'
          );
          if (cancelled || !container || !window.grecaptcha) return;
          window.grecaptcha.ready(() => {
            if (cancelled || !container || !window.grecaptcha) return;
            widgetInstanceRef.current = window.grecaptcha.render(container, {
              sitekey: siteKey,
              theme: 'light',
              callback: (tok) => {
                setWidgetError(null);
                onTokenChangeRef.current(tok);
              },
              'expired-callback': () => onTokenChangeRef.current(null),
              'error-callback': () => {
                onTokenChangeRef.current(null);
                setWidgetError('reCAPTCHA v2 failed to initialize.');
              },
            });
          });
        } else if (provider === CaptchaProvider.GOOGLE_RECAPTCHA_V3) {
          setV3Status('loading');
          await loadExternalScript(
            `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`
          );
          if (cancelled || !window.grecaptcha) return;
          window.grecaptcha.ready(async () => {
            if (cancelled || !window.grecaptcha) return;
            try {
              const tok = await window.grecaptcha.execute(siteKey, { action });
              if (cancelled) return;
              setV3Status('ready');
              setWidgetError(null);
              onTokenChangeRef.current(tok);
            } catch {
              if (!cancelled) {
                setV3Status('error');
                onTokenChangeRef.current(null);
                setWidgetError('reCAPTCHA v3 token request failed. Verify Site Key.');
              }
            }
          });
        } else if (provider === CaptchaProvider.HCAPTCHA) {
          await loadExternalScript('https://js.hcaptcha.com/1/api.js?render=explicit');
          if (cancelled || !container || !window.hcaptcha) return;
          widgetInstanceRef.current = window.hcaptcha.render(container, {
            sitekey: siteKey,
            theme: 'light',
            callback: (tok) => {
              setWidgetError(null);
              onTokenChangeRef.current(tok);
            },
            'expired-callback': () => onTokenChangeRef.current(null),
            'error-callback': () => {
              onTokenChangeRef.current(null);
              setWidgetError('hCaptcha challenge encountered an error.');
            },
          });
        }
      } catch {
        if (!cancelled) {
          onTokenChangeRef.current(null);
          setV3Status('error');
          setWidgetError(
            'Unable to load external CAPTCHA provider in this browser. Check network access or switch to Self-Hosted ALTCHA.'
          );
        }
      }
    }

    void mountExternal();

    return () => {
      cancelled = true;
      const instanceId = widgetInstanceRef.current;
      widgetInstanceRef.current = null;
      if (instanceId !== null) {
        try {
          if (provider === CaptchaProvider.CLOUDFLARE_TURNSTILE) {
            window.turnstile?.remove(String(instanceId));
          } else if (provider === CaptchaProvider.HCAPTCHA) {
            window.hcaptcha?.remove?.(String(instanceId));
          }
        } catch {
          // Ignore cleanup error
        }
      }
    };
  }, [resolvedConfig.required, resolvedConfig.provider, resolvedConfig.siteKey, action]);

  // Auto-reset token whenever parent increments resetKey (e.g., failed submit)
  const initialResetDone = useRef(false);
  useEffect(() => {
    if (!initialResetDone.current) {
      initialResetDone.current = true;
      return;
    }
    if (!resolvedConfig.required) return;
    onTokenChangeRef.current(null);
    const { provider, siteKey } = resolvedConfig;

    if (provider === CaptchaProvider.ALTCHA) {
      altchaRef.current?.reset?.();
      return;
    }
    if (
      provider === CaptchaProvider.CAP_EMBEDDED ||
      provider === CaptchaProvider.CAP_STANDALONE
    ) {
      capRef.current?.reset?.();
      return;
    }
    if (provider === CaptchaProvider.CLOUDFLARE_TURNSTILE && widgetInstanceRef.current !== null) {
      window.turnstile?.reset(String(widgetInstanceRef.current));
      return;
    }
    if (provider === CaptchaProvider.GOOGLE_RECAPTCHA_V2 && widgetInstanceRef.current !== null) {
      window.grecaptcha?.reset(Number(widgetInstanceRef.current));
      return;
    }
    if (provider === CaptchaProvider.HCAPTCHA && widgetInstanceRef.current !== null) {
      window.hcaptcha?.reset(String(widgetInstanceRef.current));
      return;
    }
    if (provider === CaptchaProvider.GOOGLE_RECAPTCHA_V3 && siteKey && window.grecaptcha) {
      setV3Status('loading');
      window.grecaptcha.ready(() => {
        window.grecaptcha
          ?.execute(siteKey, { action })
          .then((tok) => {
            setV3Status('ready');
            onTokenChangeRef.current(tok);
          })
          .catch(() => {
            setV3Status('error');
            onTokenChangeRef.current(null);
          });
      });
    }
  }, [resetKey, resolvedConfig.required, resolvedConfig.provider, resolvedConfig.siteKey, action]);

  if (!resolvedConfig.loaded || !resolvedConfig.required || resolvedConfig.provider === CaptchaProvider.NONE) {
    return null;
  }

  return (
    <div className="space-y-2" data-testid={`captcha-widget-${action}`}>
      {resolvedConfig.provider === CaptchaProvider.ALTCHA && (
        <altcha-widget
          ref={altchaRef}
          configuration={JSON.stringify({
            challenge: resolvedConfig.challengeUrl,
            hideFooter: true,
          })}
        />
      )}

      {(resolvedConfig.provider === CaptchaProvider.CAP_EMBEDDED ||
        resolvedConfig.provider === CaptchaProvider.CAP_STANDALONE) &&
        resolvedConfig.capEndpoint && (
          <cap-widget
            key={`${resolvedConfig.provider}:${resolvedConfig.capEndpoint}`}
            ref={capRef}
            data-cap-api-endpoint={resolvedConfig.capEndpoint}
          />
        )}

      {(resolvedConfig.provider === CaptchaProvider.CLOUDFLARE_TURNSTILE ||
        resolvedConfig.provider === CaptchaProvider.GOOGLE_RECAPTCHA_V2 ||
        resolvedConfig.provider === CaptchaProvider.HCAPTCHA) && (
        <div
          ref={containerRef}
          className="min-h-[68px] rounded-md border border-stone-200 bg-[#FAF9F6] p-2"
        />
      )}

      {resolvedConfig.provider === CaptchaProvider.GOOGLE_RECAPTCHA_V3 && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-stone-200 bg-[#FAF9F6] px-3 py-2 text-xs text-stone-600">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-[#1E3A2F]" aria-hidden="true" />
            <span>
              {v3Status === 'loading'
                ? 'Running automated verification...'
                : v3Status === 'ready'
                  ? 'Protected by reCAPTCHA v3'
                  : 'reCAPTCHA v3 unavailable'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!resolvedConfig.siteKey || !window.grecaptcha) return;
              setV3Status('loading');
              window.grecaptcha.ready(() => {
                window.grecaptcha
                  ?.execute(resolvedConfig.siteKey, { action })
                  .then((tok) => {
                    setV3Status('ready');
                    setWidgetError(null);
                    onTokenChangeRef.current(tok);
                  })
                  .catch(() => {
                    setV3Status('error');
                    onTokenChangeRef.current(null);
                  });
              });
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2 py-0.5 text-[11px] text-stone-700 hover:bg-stone-50"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      )}

      {widgetError && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{widgetError}</span>
        </div>
      )}
    </div>
  );
}
