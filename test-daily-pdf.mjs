
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { generateDailyPdf } from './netlify/functions/daily-pdf.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const contentPath = path.join(
  HERE,
  'netlify/functions/daily-content-by-energy.json'
);

const library = JSON.parse(await readFile(contentPath, 'utf8'));

assert.equal(library.daily_content.length, 22);

const order = {
  productId: 'daily_personal',
  name: 'Тестовый клиент',
  birth: '1988-02-02',
  language: 'ru'
};

let firstPdf = null;

for (const [index, item] of library.daily_content.entries()) {
  const message = {
    displayDate: '30 декабря 2026 г.',
    energyTitle: item.energy,
    quote: item.quote,
    paragraphs: item.paragraphs,
    guideTitle: item.guideTitle,
    recommendation: item.recommendation,
    affirmation: item.affirmation
  };

  try {
    const pdfBytes = await generateDailyPdf(order, message);

    assert.ok(Buffer.isBuffer(pdfBytes));
    assert.ok(pdfBytes.length > 1000);

    const pdf = await PDFDocument.load(pdfBytes);

    assert.equal(pdf.getPageCount(), 1);

    const size = pdf.getPages()[0].getSize();

    assert.ok(Math.abs(size.width - 595.276) < 1);
    assert.ok(Math.abs(size.height - 841.89) < 1);

    if (index === 0) {
      firstPdf = pdfBytes;
    }

    console.log(`PASS: ${item.energy}`);
  } catch (error) {
    throw new Error(
      `PDF generation failed for ${item.energy}: ${error.message}`
    );
  }
}

const outputDir = path.join(HERE, 'artifacts');
await mkdir(outputDir, { recursive: true });

await writeFile(
  path.join(outputDir, 'daily-personal-test.pdf'),
  firstPdf
);

console.log('PASS: all 22 energies generate valid one-page PDFs.');
