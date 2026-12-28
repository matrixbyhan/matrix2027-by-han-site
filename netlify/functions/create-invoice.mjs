import { randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';

const PRODUCTS = {
  forecast_basic: {
    amount: 19900,
    title: 'Загальний прогноз на 2027 рік'
  },
  forecast_monthly: {
    amount: 39900,
    title: 'Загальний прогноз + помісячний прогноз на 2027 рік'
  },
  matrix_full: {
    amount: 59900,
    title: 'Повний розбір матриці + прогноз + помісячний навігатор'
  },
  compatibility: {
    amount: 49900,
    title: 'Матриця сумісності партнерів'
  },
  daily_personal: {
    amount: 3900,
    title: 'Персональна порада дня за датою народження'
  }
};

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  },
  body: JSON.stringify(body)
});

const clean = (v, max = 120) =>
  String(v ?? '').trim().slice(0, max);

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  const token = process.env.MONOBANK_TOKEN;
  const netlifyToken = process.env.NETLIFY_API_TOKEN;
  const siteID = process.env.SITE_ID;
  const siteUrl =
    process.env.URL ||
    process.env.SITE_URL ||
    'https://matrix2027.com.ua';

  if (!token) {
    console.error('[MATRIX PAYMENT] Missing MONOBANK_TOKEN');
    return json(500, {
      error: 'Payment is not configured.'
    });
  }

  if (!netlifyToken || !siteID) {
    console.error('[MATRIX PAYMENT] Missing Blobs configuration', {
      hasNetlifyToken: Boolean(netlifyToken),
      hasSiteID: Boolean(siteID)
    });

    return json(500, {
      error: 'Order storage is not configured.'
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

  // STEP 1: Connect to Netlify Blobs
  try {
    store = getStore('matrix2027-orders', {
      siteID,
      token: netlifyToken
    });
  } catch (error) {
    console.error('[MATRIX PAYMENT] Blobs connection error', {
      name: error?.name,
      message: error?.message
    });

    return json(500, {
      error: 'Could not connect to order storage.'
    });
  }

  // STEP 2: Save the order
  try {
    await store.setJSON(reference, order);
  } catch (error) {
    console.error('[MATRIX PAYMENT] Order storage error', {
      name: error?.name,
      message: error?.message
    });

    return json(500, {
      error: 'Could not save the order. Please try again later.'
    });
  }

  // STEP 3: Create Monobank invoice
  try {
    const response = await fetch(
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
          redirectUrl:
            `${siteUrl}/?payment=return&reference=${encodeURIComponent(reference)}`,
          webHookUrl:
            `${siteUrl}/.netlify/functions/monobank-webhook`,
          validity: 3600
        })
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data.pageUrl || !data.invoiceId) {
      console.error('[MATRIX PAYMENT] Monobank API error', {
        status: response.status,
        errCode: data.errCode,
        errText: data.errText
      });

      try {
        await store.setJSON(reference, {
          ...order,
          status: 'invoice_error',
          providerError: data.errText || `HTTP ${response.status}`
        });
      } catch (storageError) {
        console.error('[MATRIX PAYMENT] Could not save invoice error', {
          name: storageError?.name,
          message: storageError?.message
        });
      }

      return json(502, {
        error: 'Monobank could not create the payment invoice. Please try again.'
      });
    }

    // STEP 4: Save invoice ID
    try {
      await store.setJSON(reference, {
        ...order,
        invoiceId: data.invoiceId
      });
    } catch (storageError) {
      console.error('[MATRIX PAYMENT] Could not save invoice ID', {
        name: storageError?.name,
        message: storageError?.message
      });

      return json(500, {
        error: 'Payment was created, but the order could not be updated. Contact support.'
      });
    }

    return json(200, {
      pageUrl: data.pageUrl,
      reference
    });

  } catch (error) {
    console.error('[MATRIX PAYMENT] Invoice request failed', {
      name: error?.name,
      message: error?.message
    });

    return json(500, {
      error: 'Could not create the payment. Please try again later.'
    });
  }
};
