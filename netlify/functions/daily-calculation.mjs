function reduceEnergy(value) {
  let n = Math.abs(Math.trunc(Number(value)));
  if (!Number.isFinite(n)) throw new Error('Invalid energy input');
  if (n === 0) return 22;
  while (n > 22) {
    n = String(n).split('').reduce((sum, digit) => sum + Number(digit), 0);
  }
  return n;
}

export function calculateDailyEnergy(birthISO, dateISO) {
  const birth = String(birthISO || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const date = String(dateISO || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (!birth || !date) throw new Error('Dates must use YYYY-MM-DD');

  const [by, bm, bd] = birth.slice(1).map(Number);
  const [year, month, day] = date.slice(1).map(Number);

  const validDate = (y, m, d) => {
    const x = new Date(Date.UTC(y, m - 1, d));
    return x.getUTCFullYear() === y &&
      x.getUTCMonth() === m - 1 &&
      x.getUTCDate() === d;
  };

  if (!validDate(by, bm, bd) || !validDate(year, month, day)) {
    throw new Error('Invalid calendar date');
  }

  const birthYearDigits = String(by).split('').reduce((s, d) => s + Number(d), 0);
  const calendarYearDigits = String(year).split('').reduce((s, d) => s + Number(d), 0);

  const annual = reduceEnergy(
    reduceEnergy(bd) +
    reduceEnergy(bm) +
    reduceEnergy(birthYearDigits) +
    reduceEnergy(calendarYearDigits)
  );

  const monthly = reduceEnergy(annual + month);
  return reduceEnergy(monthly + day);
}
