import { getStore } from '@netlify/blobs';

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  },
  body: JSON.stringify(body)
});

export const handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed' });
  }

  const reference = String(event.queryStringParameters?.reference || '');

  if (!/^HAN-[0-9a-f-]{36}$/i.test(reference)) {
    return json(400, { error: 'Invalid reference.' });
  }

  try {
    const store = getStore('matrix2027-orders');
    const order = await store.get(reference, { type: 'json' });

    if (!order) {
      return json(404, { error: 'Order not found.' });
    }

    return json(200, {
      status: order.status,
      productTitle: order.productTitle,
      fulfillmentStatus: order.fulfillmentStatus || 'pending'
    });
  } catch (error) {
    console.error('[MATRIX PAYMENT STATUS] Lookup failed:', {
      message: error?.message
    });
    return json(500, { error: 'Could not check payment status.' });
  }
};
