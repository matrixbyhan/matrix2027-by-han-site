
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDailyPdf } from './daily-pdf.mjs';
import { calculateDailyEnergy } from './daily-calculation.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTENT_PATH = path.join(HERE, 'daily-content-by-energy.json');
let contentCache;

function kyivDate(iso = new Date().toISOString()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(iso));

  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${v.year}-${v.month}-${v.day}`;
}

async function getContent(energy) {
  if (!contentCache) {
    contentCache = JSON.parse(await readFile(CONTENT_PATH, 'utf8'));
  }

  const list = contentCache.daily_content;

  if (!Array.isArray(list) || list.length !== 22) {
    throw new Error('BY HAN content library must contain exactly 22 energies');
  }

  return list[energy === 22 ? 0 : energy - 1];
}

export async function fulfillDailyOrder(order, store) {
  if (order.productId !== 'daily_personal') {
    return { skipped: true };
  }

  if (order.status !== 'paid') {
    throw new Error('Cannot fulfill an unpaid order');
  }

  if (order.fulfillmentStatus === 'sent') {
    return { alreadySent: true };
  }

  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
    throw new Error('Missing RESEND_API_KEY or RESEND_FROM_EMAIL');
  }

  const adviceDate = order.adviceDate ||
    kyivDate(order.paidAt || new Date().toISOString());

  const energy = calculateDailyEnergy(order.birth, adviceDate);
  const item = await getContent(energy);

  const dateObj = new Date(`${adviceDate}T12:00:00+02:00`);

  const displayDate = new Intl.DateTimeFormat(
    order.language === 'ru' ? 'ru-RU' : 'uk-UA',
    {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Kyiv'
    }
  ).format(dateObj);

  const message = {
    displayDate,
    energyTitle: item.energy,
    quote: item.quote,
    paragraphs: item.paragraphs,
    guideTitle: item.guideTitle,
    recommendation: item.recommendation,
    affirmation: item.affirmation
  };

  const pdf = await generateDailyPdf(order, message);
  const filename = `MATRIX_by_HAN_Poslanie_dnya_${adviceDate}.pdf`;

  const payload = {
    from: process.env.RESEND_FROM_EMAIL,
    to: [order.email],
    reply_to: process.env.CONTACT_EMAIL || 'matrix2027han@gmail.com',
    subject: order.language === 'ru'
      ? 'Ваше персональное Послание дня · BY HAN'
      : 'Ваше персональне Послання дня · BY HAN',
    html: order.language === 'ru'
      ? `<p>Благодарим за заказ MATRIX 2027 by HAN.</p><p>Ваше персональное Послание дня во вложении.</p><p>С теплом,<br>HAN</p>`
      : `<p>Дякуємо за замовлення MATRIX 2027 by HAN.</p><p>Ваше персональне Послання дня у вкладенні.</p><p>З теплом,<br>HAN</p>`,
    attachments: [{ filename, content: pdf.toString('base64') }]
  };

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `matrix-daily-${order.reference}`
    },
    body: JSON.stringify(payload)
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      `Resend failed (${response.status}): ${result.message || result.name || 'unknown error'}`
    );
  }

  const updated = {
    ...order,
    adviceDate,
    fulfillmentStatus: 'sent',
    fulfilledAt: new Date().toISOString(),
    resendEmailId: result.id || null,
    dailyEnergy: energy
  };

  await store.setJSON(order.reference, updated);

  return { sent: true, energy, emailId: result.id || null };
}
