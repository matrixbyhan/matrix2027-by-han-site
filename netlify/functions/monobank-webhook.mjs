import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { getStore } from '@netlify/blobs';

const reply = (statusCode, body = 'OK') => ({ statusCode, headers: { 'content-type': 'text/plain; charset=utf-8' }, body });
let cachedPublicKey;

async function getMonoPublicKey(token) {
  if (cachedPublicKey) return cachedPublicKey;
  const response = await fetch('https://api.monobank.ua/api/merchant/pubkey', { headers: { 'X-Token': token } });
  if (!response.ok) throw new Error('Unable to obtain Monobank webhook public key');
  const data = await response.json();
  const pem = Buffer.from(data.key, 'base64').toString('utf8');
  cachedPublicKey = createPublicKey(pem);
  return cachedPublicKey;
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, 'Method not allowed');
  try {
    const token = process.env.MONOBANK_TOKEN;
    if (!token) return reply(500, 'Missing token');
    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64')
      : Buffer.from(event.body || '', 'utf8');
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const signature = headers['x-sign'];
    if (!signature) return reply(400, 'Missing signature');
    const key = await getMonoPublicKey(token);
    const valid = verifySignature('sha256', rawBody, { key, dsaEncoding: 'der' }, Buffer.from(signature, 'base64'));
    if (!valid) return reply(403, 'Invalid signature');

    const paymentEvent = JSON.parse(rawBody.toString('utf8'));
    if (!paymentEvent.reference || !paymentEvent.invoiceId || !paymentEvent.status) return reply(400, 'Invalid event');
    const store = getStore('matrix2027-orders');
    const order = await store.get(paymentEvent.reference, { type: 'json' });
    if (!order || order.invoiceId !== paymentEvent.invoiceId) return reply(404, 'Order not found');
    if (paymentEvent.ccy !== 980 || paymentEvent.amount !== order.amount) return reply(400, 'Payment amount or currency mismatch');

    const incomingTime = Date.parse(paymentEvent.modifiedDate || paymentEvent.createdDate || '') || 0;
    const savedTime = Date.parse(order.paymentStatusModifiedDate || '') || 0;
    if (incomingTime >= savedTime) {
      const nextStatus = paymentEvent.status === 'success' ? 'paid' : paymentEvent.status;
      // Once paid, never downgrade the order because webhook delivery can be out of order.
      const finalStatus = order.status === 'paid' ? 'paid' : nextStatus;
      await store.setJSON(paymentEvent.reference, {
        ...order,
        status: finalStatus,
        paymentStatusModifiedDate: paymentEvent.modifiedDate || paymentEvent.createdDate || new Date().toISOString(),
        paidAt: finalStatus === 'paid' ? (order.paidAt || new Date().toISOString()) : order.paidAt
      });
    }
    // PDF generation and email delivery are intentionally a separate fulfillment stage.
    // Do not send any product before the paid status has been verified here.
    return reply(200, 'OK');
  } catch {
    return reply(500, 'Webhook processing failed');
  }
};
