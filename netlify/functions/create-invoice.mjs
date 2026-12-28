
import { randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';

const PRODUCTS = {
  forecast_basic: { amount: 19900, title: 'Загальний прогноз на 2027 рік' },
  forecast_monthly: { amount: 39900, title: 'Загальний прогноз + помісячний прогноз на 2027 рік' },
  matrix_full: { amount: 59900, title: 'Повний розбір матриці + прогноз + помісячний навігатор' },
  compatibility: { amount: 49900, title: 'Матриця сумісності партнерів' },
  daily_personal: { amount: 3900, title: 'Персональна порада дня за датою народження' }
};

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  },
  body: JSON.stringify(body)
});

const clean = (v, max = 120) => String(v ?? '').trim().slice(0, max);

const logError = (stage, error) => {
  console.error('[MATRIX PAYMENT]', {
    stage,
    name: error?.name || 'Error',
    message: clean(error?.message || 'Unknown error', 500)
  });
};

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const token = process.env.MONOBANK_TOKEN;
  const siteUrl = (
    process.env.URL ||
    process.env.SITE_URL ||
    'https://matrix2027.com.ua'
  ).replace(/\/$/, '');

  if (!token) {
    console.error('[MATRIX PAYMENT]', {
      stage: 'configuration',
      message: 'MONOBANK_TOKEN is missing'
    });
    return json(500, {
      error: 'Payment is not configured.'
    });
  }

  let input;

  try {
    input = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { error: 'Invalid JSON.' });
  }

  const product = PRODUCTS[input.productId];
  const email = clean(input.email, 254).toLowerCase();
  const language = input.language === 'Русский' ? 'ru' : 'uk';

  if (!product) {
    return json(400, { error: 'Unknown product.' });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(400, {
      error: 'Enter a valid email address.'
    });
  }

  const isCouple = input.productId === 'compatibility';

  const orderData = isCouple
    ? {
        himName: clean(input.himName),
        himBirth: clean(input.himBirth, 10),
        herName: clean(input.herName),
        herBirth: clean(input.herBirth, 10)
      }
    : {
        name: clean(input.name),
        birth: clean(input.birth, 10)
      };

  const required = isCouple
    ? [
        orderData.himName,
        orderData.himBirth,
        orderData.herName,
        orderData.herBirth
      ]
    : [orderData.name, orderData.birth];

  if (required.some(v => !v)) {
    return json(400, {
      error: 'Complete all required personal details.'
    });
  }

  const dates = isCouple
    ? [orderData.himBirth, orderData.herBirth]
    : [orderData.birth];

  for (const date of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return json(400, {
        error: 'Invalid date of birth.'
      });
    }

    const parsed = new Date(`${date}T00:00:00Z`);

    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== date
    ) {
      return json(400, {
        error: 'Invalid date of birth.'
      });
    }
  }

  if (
    input.privacyConsent !== true ||
    input.offerConsent !== true ||
    input.instantConsent !== true
  ) {
    return json(400, {
      error: 'Please confirm all required consents.'
    });
  }

  const reference = `HAN-${randomUUID()}`;

  const order = {
    reference,
    productId: input.productId,
    productTitle: product.title,
    amount: product.amount,
    email,
    language,
    ...orderData,
    status: 'pending',
    createdAt: new Date().toISOString()
  };

  let store;

  // Stage 1: initialize order storage
  try {
    store = getStore('matrix2027-orders');
    await store.setJSON(reference, order);
  } catch (error) {
    logError('order_storage', error);
    return json(500, {
      error: 'Could not save the order. Please try again later.'
    });
  }

  // Stage 2: request invoice from Monobank
  let response;
  let data;

  try {
    response = await fetch(
      'https://api.monobank.ua/api/merchant/invoice/create',
      {
        method: 'POST',
        headers: {
          'X-Token': token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          amount: product.amount,
          ccy: 980,
          merchantPaymInfo: {
            reference,
            destination: `MATRIX 2027 by HAN — ${product.title}`,
            comment: `Order ${reference}`,
            customerEmails: [email]
          },
          redirectUrl: `${siteUrl}/?payment=return&reference=${encodeURIComponent(reference)}`,
          webHookUrl: `${siteUrl}/.netlify/functions/monobank-webhook`,
          validity: 3600
        })
      }
    );

    data = await response.json().catch(() => ({}));
  } catch (error) {
    logError('monobank_network', error);

    try {
      await store.setJSON(reference, {
        ...order,
        status: 'invoice_error',
        providerError: 'Network request failed'
      });
    } catch (storageError) {
      logError('save_network_error', storageError);
    }

    return json(502, {
      error: 'Could not connect to Monobank. Please try again.'
    });
  }

  if (!response.ok || !data.pageUrl || !data.invoiceId) {
    console.error('[MATRIX PAYMENT]', {
      stage: 'monobank_response',
      httpStatus: response.status,
      errCode: clean(data.errCode, 100),
      errText: clean(data.errText, 300),
      hasPageUrl: Boolean(data.pageUrl),
      hasInvoiceId: Boolean(data.invoiceId)
    });

    try {
      await store.setJSON(reference, {
        ...order,
        status: 'invoice_error',
        providerError: clean(
          data.errText || `HTTP ${response.status}`,
          300
        )
      });
    } catch (error) {
      logError('save_invoice_error', error);
    }

    return json(502, {
      error: 'Monobank could not create the payment invoice. Please try again.'
    });
  }

  // Stage 3: save invoice ID
  try {
    await store.setJSON(reference, {
      ...order,
      invoiceId: data.invoiceId
    });
  } catch (error) {
    logError('save_invoice_id', error);

    return json(500, {
      error: 'The invoice was created, but the order could not be updated. Please contact support with your order reference.',
      reference
    });
  }

  console.log('[MATRIX PAYMENT]', {
    stage: 'success',
    reference,
    productId: input.productId
  });

  return json(200, {
    pageUrl: data.pageUrl,
    reference
  });
};
