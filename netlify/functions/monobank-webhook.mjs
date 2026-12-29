
import {
  createPublicKey,
  verify as verifySignature
} from 'node:crypto';

import {
  connectLambda,
  getStore
} from '@netlify/blobs';

import {
  fulfillDailyOrder
} from './daily-fulfillment.mjs';

let cachedPublicKey = null;

const reply = (statusCode, body = 'OK') => ({
  statusCode,
  headers: {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store'
  },
  body
});

async function getMonoPublicKey(token, forceRefresh = false) {
  if (cachedPublicKey && !forceRefresh) {
    return cachedPublicKey;
  }

  const response = await fetch(
    'https://api.monobank.ua/api/merchant/pubkey',
    {
      method: 'GET',
      headers: {
        'X-Token': token
      }
    }
  );

  if (!response.ok) {
    throw new Error('Unable to obtain Monobank public key');
  }

  const data = await response.json();

  if (!data.key) {
    throw new Error('Monobank public key is missing');
  }

  const pem = Buffer.from(data.key, 'base64').toString('utf8');

  cachedPublicKey = createPublicKey(pem);

  return cachedPublicKey;
}

function getRawBody(event) {
  return event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64')
    : Buffer.from(event.body || '', 'utf8');
}

function getHeader(event, name) {
  const headers = Object.fromEntries(
    Object.entries(event.headers || {}).map(([key, value]) => [
      key.toLowerCase(),
      value
    ])
  );

  return headers[name.toLowerCase()];
}

async function verifyMonoSignature(token, rawBody, signature) {
  let publicKey = await getMonoPublicKey(token);

  let valid = verifySignature(
    'sha256',
    rawBody,
    {
      key: publicKey,
      dsaEncoding: 'der'
    },
    Buffer.from(signature, 'base64')
  );

  if (!valid) {
    publicKey = await getMonoPublicKey(token, true);

    valid = verifySignature(
      'sha256',
      rawBody,
      {
        key: publicKey,
        dsaEncoding: 'der'
      },
      Buffer.from(signature, 'base64')
    );
  }

  return valid;
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return reply(405, 'Method not allowed');
  }

  try {
    const token = process.env.MONOBANK_TOKEN;

    if (!token) {
      console.error('[MATRIX WEBHOOK] Missing MONOBANK_TOKEN');
      return reply(500, 'Missing token');
    }

    const rawBody = getRawBody(event);
    const signature = getHeader(event, 'x-sign');

    if (!signature) {
      console.error('[MATRIX WEBHOOK] Missing signature');
      return reply(400, 'Missing signature');
    }

    // 1. Verify Monobank signature.
    const valid = await verifyMonoSignature(
      token,
      rawBody,
      signature
    );

    if (!valid) {
      console.error('[MATRIX WEBHOOK] Invalid signature');
      return reply(403, 'Invalid signature');
    }

    // 2. Parse verified notification.
    let paymentEvent;

    try {
      paymentEvent = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return reply(400, 'Invalid JSON');
    }

    if (
      !paymentEvent.reference ||
      !paymentEvent.invoiceId ||
      !paymentEvent.status
    ) {
      return reply(400, 'Invalid payment event');
    }

    // 3. Initialize Netlify Blobs.
    connectLambda(event);

    const store = getStore('matrix2027-orders');

    const order = await store.get(
      paymentEvent.reference,
      { type: 'json' }
    );

    if (!order) {
      console.error(
        '[MATRIX WEBHOOK] Order not found:',
        paymentEvent.reference
      );

      return reply(404, 'Order not found');
    }

    // 4. Verify invoice and payment details.
    if (order.invoiceId !== paymentEvent.invoiceId) {
      console.error('[MATRIX WEBHOOK] Invoice ID mismatch');
      return reply(400, 'Invoice mismatch');
    }

    if (
      paymentEvent.ccy !== 980 ||
      paymentEvent.amount !== order.amount
    ) {
      console.error('[MATRIX WEBHOOK] Payment amount mismatch');
      return reply(400, 'Payment amount mismatch');
    }

    const allowedStatuses = [
      'created',
      'processing',
      'hold',
      'success',
      'failure',
      'reversed'
    ];

    if (!allowedStatuses.includes(paymentEvent.status)) {
      console.error(
        '[MATRIX WEBHOOK] Unknown payment status:',
        paymentEvent.status
      );

      return reply(400, 'Unknown payment status');
    }

    // 5. Prevent older notifications overwriting newer ones.
    const incomingDate =
      paymentEvent.modifiedDate ||
      paymentEvent.createdDate;

    const incomingTime = incomingDate
      ? Date.parse(incomingDate)
      : 0;

    const savedTime = order.paymentStatusModifiedDate
      ? Date.parse(order.paymentStatusModifiedDate)
      : 0;

    if (
      !Number.isFinite(incomingTime) ||
      !Number.isFinite(savedTime)
    ) {
      return reply(400, 'Invalid payment date');
    }

    if (incomingTime < savedTime) {
      console.log(
        '[MATRIX WEBHOOK] Older notification ignored:',
        paymentEvent.reference
      );

      return reply(200, 'OK');
    }

    // 6. Update order status.
    const nextStatus =
      paymentEvent.status === 'success'
        ? 'paid'
        : paymentEvent.status;

    // Never downgrade an already paid order.
    const finalStatus =
      order.status === 'paid'
        ? 'paid'
        : nextStatus;

    const updatedOrder = {
      ...order,
      status: finalStatus,
      providerStatus: paymentEvent.status,
      paymentStatusModifiedDate: incomingDate,
      ...(finalStatus === 'paid'
        ? {
            paidAt:
              order.paidAt ||
              new Date().toISOString()
          }
        : {})
    };

    await store.setJSON(
      paymentEvent.reference,
      updatedOrder
    );

    console.log('[MATRIX WEBHOOK] Order updated:', {
      reference: paymentEvent.reference,
      status: finalStatus,
      providerStatus: paymentEvent.status
    });

    // 7. Generate and send PDF only after confirmed payment.
    if (
      paymentEvent.status === 'success' &&
      finalStatus === 'paid' &&
      updatedOrder.productId === 'daily_personal'
    ) {
      try {
        const result = await fulfillDailyOrder(
          updatedOrder,
          store
        );

        console.log('[MATRIX WEBHOOK] Daily fulfillment:', {
          reference: paymentEvent.reference,
          result
        });
      } catch (error) {
        console.error(
          '[MATRIX WEBHOOK] PDF fulfillment failed:',
          {
            reference: paymentEvent.reference,
            message: error?.message,
            stack: error?.stack
          }
        );

        // Ask Monobank to retry the notification.
        return reply(500, 'PDF fulfillment failed');
      }
    }

    return reply(200, 'OK');

  } catch (error) {
    console.error('[MATRIX WEBHOOK] Processing failed:', {
      name: error?.name,
      message: error?.message,
      stack: error?.stack
    });

    return reply(500, 'Webhook processing failed');
  }
};
