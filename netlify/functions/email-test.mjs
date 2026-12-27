import { timingSafeEqual } from 'node:crypto';

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(body)
});

function equalSecret(received, expected) {
  if (!received || !expected) return false;
  const a = Buffer.from(String(received));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });

  const secret = process.env.RESEND_TEST_SECRET;
  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (!equalSecret(headers['x-test-secret'], secret)) return json(401, { error: 'Unauthorized.' });

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  const replyTo = process.env.RESEND_REPLY_TO;
  if (!apiKey || !from || !replyTo) {
    return json(500, { error: 'Email is not configured. Check RESEND_API_KEY, RESEND_FROM_EMAIL, and RESEND_REPLY_TO.' });
  }

  const recipient = replyTo;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `MATRIX 2027 by HAN <${from}>`,
        to: [recipient],
        reply_to: replyTo,
        subject: 'Тестове повідомлення — MATRIX 2027 by HAN',
        html: '<div style="font-family:Arial,sans-serif;line-height:1.6;color:#29232d"><h2>Вітаємо від MATRIX 2027 by HAN ✨</h2><p>Це тестове повідомлення. Налаштування Resend працює: лист надіслано, а відповіді спрямовуються на вашу контактну адресу.</p></div>',
        text: 'Вітаємо від MATRIX 2027 by HAN! Це тестове повідомлення Resend. Відповіді спрямовуються на вашу контактну адресу.'
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return json(502, { error: 'Resend rejected the test email.', details: data.message || data.name || `HTTP ${response.status}` });
    return json(200, { ok: true, message: 'Test email accepted by Resend.', id: data.id });
  } catch {
    return json(502, { error: 'Could not reach Resend.' });
  }
};
