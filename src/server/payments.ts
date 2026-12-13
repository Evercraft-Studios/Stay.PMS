import Stripe from 'stripe';
import crypto from 'node:crypto';
import type { CryptoService } from './crypto.ts';
import {
  AirwallexEnvironment,
  PaymentGatewayProvider,
  type HotelSettingsRecord,
} from '../shared/types.ts';

export interface CreateCheckoutParams {
  settings: HotelSettingsRecord;
  cryptoSvc: CryptoService;
  reservationId: string;
  attemptId: string;
  requestId: string;
  amountCents: number;
  currency: string;
  description: string;
  guestEmail: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CreatedCheckoutSession {
  provider: PaymentGatewayProvider;
  providerSessionId: string;
  checkoutUrl: string;
}

export interface VerifiedWebhookPayment {
  verified: boolean;
  provider: PaymentGatewayProvider;
  providerSessionId: string | null;
  paid: boolean;
  eventType: string;
}

function getAirwallexApiBase(env: AirwallexEnvironment): string {
  return env === AirwallexEnvironment.PRODUCTION
    ? 'https://api.airwallex.com'
    : 'https://api-demo.airwallex.com';
}

function getAirwallexCheckoutBase(env: AirwallexEnvironment): string {
  return env === AirwallexEnvironment.PRODUCTION
    ? 'https://checkout.airwallex.com'
    : 'https://checkout-demo.airwallex.com';
}

export async function createHostedCheckoutSession(
  params: CreateCheckoutParams
): Promise<CreatedCheckoutSession> {
  const { settings, cryptoSvc } = params;

  if (settings.paymentProvider === PaymentGatewayProvider.STRIPE) {
    if (!settings.stripeSecretKeyEnc) {
      throw new Error('Stripe Secret Key is not configured in Payment Settings.');
    }
    const decryptedKey = cryptoSvc.decrypt(settings.stripeSecretKeyEnc);
    const secretKey = decryptedKey?.trim() ?? '';
    if (!secretKey) {
      throw new Error('Stripe Secret Key could not be decrypted.');
    }
    const stripe = new Stripe(secretKey);

    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        customer_email: params.guestEmail,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: params.currency.toLowerCase(),
              unit_amount: params.amountCents,
              product_data: {
                name: params.description,
                description: `${settings.hotelName} Folio Settlement`,
              },
            },
          },
        ],
        metadata: {
          reservationId: params.reservationId,
          attemptId: params.attemptId,
          requestId: params.requestId,
        },
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
      },
      { idempotencyKey: params.requestId }
    );

    if (!session.url) {
      throw new Error('Stripe Checkout did not return a hosted URL.');
    }

    return {
      provider: PaymentGatewayProvider.STRIPE,
      providerSessionId: session.id,
      checkoutUrl: session.url,
    };
  }

  if (settings.paymentProvider === PaymentGatewayProvider.AIRWALLEX) {
    if (!settings.airwallexClientId || !settings.airwallexApiKeyEnc) {
      throw new Error('Airwallex Client ID and API Key must be configured in Payment Settings.');
    }
    const decryptedApiKey = cryptoSvc.decrypt(settings.airwallexApiKeyEnc);
    const apiKey = decryptedApiKey?.trim() ?? '';
    if (!apiKey) {
      throw new Error('Airwallex API Key could not be decrypted.');
    }
    const baseUrl = getAirwallexApiBase(settings.airwallexEnvironment);

    const authRes = await fetch(`${baseUrl}/api/v1/authentication/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': settings.airwallexClientId.trim(),
        'x-api-key': apiKey,
      },
    });
    if (!authRes.ok) {
      const txt = await authRes.text();
      throw new Error(`Airwallex authentication failed (${authRes.status}): ${txt.slice(0, 140)}`);
    }
    const authJson = (await authRes.json()) as { token?: string };
    if (!authJson.token) {
      throw new Error('Airwallex authentication response did not contain a bearer token.');
    }

    const majorAmount = Number((params.amountCents / 100).toFixed(2));
    const intentRes = await fetch(`${baseUrl}/api/v1/pa/payment_intents/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authJson.token}`,
      },
      body: JSON.stringify({
        request_id: params.requestId,
        amount: majorAmount,
        currency: params.currency.toUpperCase(),
        merchant_order_id: params.attemptId,
        descriptor: `${settings.hotelName}`.slice(0, 32),
        return_url: params.successUrl,
        metadata: {
          reservationId: params.reservationId,
          attemptId: params.attemptId,
          description: params.description,
        },
      }),
    });

    if (!intentRes.ok) {
      const txt = await intentRes.text();
      throw new Error(`Airwallex PaymentIntent creation failed (${intentRes.status}): ${txt.slice(0, 180)}`);
    }
    const intentData = (await intentRes.json()) as {
      id?: string;
      client_secret?: string;
      next_action?: { url?: string };
    };
    if (!intentData.id) {
      throw new Error('Airwallex PaymentIntent did not return an ID.');
    }

    const hppBase = getAirwallexCheckoutBase(settings.airwallexEnvironment);
    const checkoutUrl =
      intentData.next_action?.url ||
      `${hppBase}/#/standalone/checkout?intent_id=${encodeURIComponent(intentData.id)}&client_secret=${encodeURIComponent(intentData.client_secret ?? '')}&currency=${encodeURIComponent(params.currency.toUpperCase())}&mode=payment&successUrl=${encodeURIComponent(params.successUrl)}&failUrl=${encodeURIComponent(params.cancelUrl)}`;

    return {
      provider: PaymentGatewayProvider.AIRWALLEX,
      providerSessionId: intentData.id,
      checkoutUrl,
    };
  }

  throw new Error('Online payment gateway is disabled.');
}

export function verifyStripeWebhook(params: {
  rawBody: Buffer;
  signatureHeader: string;
  webhookSecret: string;
}): VerifiedWebhookPayment {
  const stripe = new Stripe('sk_verify_placeholder');
  const event = stripe.webhooks.constructEvent(
    params.rawBody,
    params.signatureHeader,
    params.webhookSecret
  );

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const obj = event.data.object as { id?: string; payment_status?: string };
    return {
      verified: true,
      provider: PaymentGatewayProvider.STRIPE,
      providerSessionId: obj.id ?? null,
      paid: obj.payment_status === 'paid' || event.type === 'checkout.session.async_payment_succeeded',
      eventType: event.type,
    };
  }

  return {
    verified: true,
    provider: PaymentGatewayProvider.STRIPE,
    providerSessionId: null,
    paid: false,
    eventType: event.type,
  };
}

export function verifyAirwallexWebhook(params: {
  rawBody: Buffer;
  signatureHeader: string;
  timestampHeader: string;
  webhookSecret: string;
}): VerifiedWebhookPayment {
  if (!params.signatureHeader || !params.timestampHeader) {
    throw new Error('Missing Airwallex webhook signature or timestamp headers.');
  }

  const valueToDigest = `${params.timestampHeader}${params.rawBody.toString('utf8')}`;
  const expectedHex = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(valueToDigest)
    .digest('hex');

  const sigClean = params.signatureHeader.trim().toLowerCase();
  const a = Buffer.from(sigClean, 'utf8');
  const b = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Invalid Airwallex webhook HMAC signature.');
  }

  const payload = JSON.parse(params.rawBody.toString('utf8')) as {
    name?: string;
    data?: { object?: { id?: string; status?: string } };
  };
  const eventName = payload.name ?? '';
  const intentId = payload.data?.object?.id ?? null;
  const paid = eventName === 'payment_intent.succeeded';

  return {
    verified: true,
    provider: PaymentGatewayProvider.AIRWALLEX,
    providerSessionId: intentId,
    paid,
    eventType: eventName,
  };
}
