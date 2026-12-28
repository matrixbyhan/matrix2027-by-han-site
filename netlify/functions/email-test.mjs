
import { timingSafeEqual } from 'node:crypto';

const CONTACT_EMAIL = 'matrix2027han@gmail.com';

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  },
  body: JSON.stringify(body)
});

function equalSecret(received, expected) {
  if (!received || !expected) return false;

  const a = Buffer.from(String(received));
  const b = Buffer.from(String(expected));

  return a.length === b.length && timingSafeEqual(a, b);
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const secret = process.env.RESEND_TEST_SECRET;

  const headers = Object.fromEntries(
    Object.entries(event.headers || {}).map(([key, value]) => [
      key.toLowerCase(),
      value
    ])
  );

  if (!equalSecret(headers['x-test-secret'], secret)) {
    return json(401, { error: 'Unauthorized.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;

  if (!apiKey || !from) {
    return json(500, {
      error: 'Email is not configured. Check RESEND_API_KEY and RESEND_FROM_EMAIL.'
    });
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: `MATRIX 2027 by HAN <${from}>`,
        to: [CONTACT_EMAIL],
        reply_to: CONTACT_EMAIL,
        subject: 'Тестове повідомлення — MATRIX 2027 by HAN',
        html: `
          <div style="font-family:Arial,sans-serif;line-height:1.6;color:#29232d">
            <h2>Вітаємо від MATRIX 2027 by HAN!</h2>
            <p>Це тестове повідомлення Resend.</p>
            <p>Система перевіряє можливість надсилання листів.</p>
            <p>Відповіді на цей лист надходитимуть на ${CONTACT_EMAIL}.</p>
            <p><strong>MATRIX 2027 by HAN</strong></p>
          </div>
        `,
        text: `Вітаємо від MATRIX 2027 by HAN! Це тестове повідомлення Resend. Відповіді надходитимуть на ${CONTACT_EMAIL}.`
      })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error('[MATRIX EMAIL TEST] Resend rejected:', {
        status: response.status,
        message: data.message
      });

      return json(502, {
        error: 'Resend rejected the test email.',
        details: data.message || 'Unknown error.'
      });
    }

    console.log('[MATRIX EMAIL TEST] Email accepted:', data.id);

    return json(200, {
      ok: true,
      message: 'Test email accepted by Resend.',
      id: data.id
    });

  } catch (error) {
    console.error('[MATRIX EMAIL TEST] Request failed:', error.message);

    return json(502, {
      error: 'Could not reach Resend.'
    });
  }
};
