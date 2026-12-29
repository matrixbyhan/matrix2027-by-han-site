
import assert from 'node:assert/strict';
import { calculateDailyEnergy } from './netlify/functions/daily-calculation.mjs';

assert.equal(calculateDailyEnergy('1987-09-25', '2026-12-29'), 11);
assert.equal(calculateDailyEnergy('1988-02-02', '2026-12-29'), 9);

for (let day = 1; day <= 31; day++) {
  const result = calculateDailyEnergy(
    '1988-02-02',
    `2026-12-${String(day).padStart(2, '0')}`
  );

  assert.ok(result >= 1 && result <= 22);
}

assert.throws(() =>
  calculateDailyEnergy('1988-02-30', '2026-12-29')
);

assert.throws(() =>
  calculateDailyEnergy('1988-02-02', '2026-02-30')
);

console.log('PASS: reference examples, all December days, and invalid dates.');
