import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Stripe from 'stripe';
import { verifyAirwallexWebhook, verifyStripeWebhook } from './payments.ts';
import { PaymentGatewayProvider } from '../shared/types.ts';

test('verifyStripeWebhook validates signed checkout.session.completed payload', () => {
  const secret = 'whsec_test_secret_12345';
  const payload = JSON.stringify({
    id: 'evt_test_1',
    object: 'event',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_test_999',
        payment_status: 'paid',
      },
    },
  });

  const stripe = new Stripe('sk_test_dummy');
  const signatureHeader = stripe.webhooks.generateTestHeaderString({
    payload,
    secret,
  });

  const verified = verifyStripeWebhook({
    rawBody: Buffer.from(payload, 'utf8'),
    signatureHeader,
    webhookSecret: secret,
  });

  assert.equal(verified.verified, true);
  assert.equal(verified.provider, PaymentGatewayProvider.STRIPE);
  assert.equal(verified.providerSessionId, 'cs_test_999');
  assert.equal(verified.paid, true);

  assert.throws(() =>
    verifyStripeWebhook({
      rawBody: Buffer.from(payload, 'utf8'),
      signatureHeader: 't=123,v1=deadbeef',
      webhookSecret: secret,
    })
  );
});

test('verifyAirwallexWebhook validates HMAC x-signature and rejects tampering', () => {
  const secret = 'awx_whsec_test_secret';
  const timestamp = '1733770000';
  const body = JSON.stringify({
    name: 'payment_intent.succeeded',
    data: {
      object: {
        id: 'int_awx_12345',
        status: 'SUCCEEDED',
      },
    },
  });

  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}${body}`)
    .digest('hex');

  const verified = verifyAirwallexWebhook({
    rawBody: Buffer.from(body, 'utf8'),
    signatureHeader: sig,
    timestampHeader: timestamp,
    webhookSecret: secret,
  });

  assert.equal(verified.verified, true);
  assert.equal(verified.provider, PaymentGatewayProvider.AIRWALLEX);
  assert.equal(verified.providerSessionId, 'int_awx_12345');
  assert.equal(verified.paid, true);

  assert.throws(() =>
    verifyAirwallexWebhook({
      rawBody: Buffer.from(body, 'utf8'),
      signatureHeader: '0'.repeat(64),
      timestampHeader: timestamp,
      webhookSecret: secret,
    })
  );
});
