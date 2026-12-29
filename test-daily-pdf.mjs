
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { generateDailyPdf } from './netlify/functions/daily-pdf.mjs';

const contentPath = new URL(
  './netlify/functions/daily-content-by-energy.json',
  import.meta.url
);

const library = JSON.parse(
  await readFile(contentPath, 'utf8')
);

assert.equal(library.daily_content.length, 22);

const item = library.daily_content[0];

const order = {
  productId: 'daily_personal',
  name: 'Тестовый клиент',
  birth: '1988-02-02',
  language: 'ru'
};

const message = {
  displayDate: '29 декабря 2026 г.',
  energyTitle: item.energy,
  quote: item.quote,
  paragraphs: item.paragraphs,
  guideTitle: item.guideTitle,
  recommendation: item.recommendation,
  affirmation: item.affirmation
};

const pdfBytes = await generateDailyPdf(order, message);

assert.ok(Buffer.isBuffer(pdfBytes));
assert.ok(pdfBytes.length > 1000);

const generatedPdf = await PDFDocument.load(pdfBytes);

assert.equal(generatedPdf.getPageCount(), 1);

const page = generatedPdf.getPages()[0];
const size = page.getSize();

assert.ok(Math.abs(size.width - 595.276) < 1);
assert.ok(Math.abs(size.height - 841.89) < 1);

console.log('PASS: package 05 PDF generated successfully.');
console.log(`PDF size: ${pdfBytes.length} bytes.`);
console.log('Pages: 1.');
