
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const file = new URL(
  './netlify/functions/daily-content-by-energy.json',
  import.meta.url
);

const content = JSON.parse(await readFile(file, 'utf8'));

assert.ok(Array.isArray(content.daily_content));
assert.equal(content.daily_content.length, 22);

for (const [index, item] of content.daily_content.entries()) {
  assert.ok(item.energy, `Energy title missing at item ${index + 1}`);
  assert.ok(item.quote, `Quote missing at item ${index + 1}`);
  assert.ok(
    Array.isArray(item.paragraphs) && item.paragraphs.length === 2,
    `Two paragraphs required at item ${index + 1}`
  );
  assert.ok(item.guideTitle, `Guide title missing at item ${index + 1}`);
  assert.ok(item.recommendation, `Recommendation missing at item ${index + 1}`);
  assert.ok(item.affirmation, `Affirmation missing at item ${index + 1}`);
}

console.log('PASS: all 22 BY HAN energies contain the required content.');
