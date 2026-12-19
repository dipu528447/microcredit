import dayjs from 'dayjs';

const OFF_WEEKDAYS = [5];                          // Friday
export const MEETING_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const toCents = (n) => Math.round(Number(n) * 100);
const FMT = 'YYYY-MM-DD';

export function calcLoan({ principal, ratePerYear, termMonths, count, lastPercent }) {
  if (count < 2) throw new Error('Installment count must be at least 2');
  const P = toCents(principal);
  const interest = Math.round((P * ratePerYear * termMonths) / 1200);   // flat interest
  const total = P + interest;

  // The last installment is exactly 1% of the loan (percent comes from the loan terms table)
  const last = Math.round((P * lastPercent) / 100);

  // Regular installment in whole taka
  const regular = Math.round((total - last) / (count - 1) / 100) * 100;

  const amounts = Array(count).fill(regular);
  amounts[count - 1] = last;
  // Any rounding difference goes to the installment just before the last one
  amounts[count - 2] = total - last - regular * (count - 2);

  if (regular <= 0 || last <= 0 || amounts[count - 2] <= 0)
    throw new Error('These figures do not make a valid schedule');

  const principals = amounts.map((a) => Math.round((a * P) / total));
  principals[count - 1] = P - principals.slice(0, count - 1).reduce((s, x) => s + x, 0);

  return {
    principal: P / 100, interest: interest / 100, total: total / 100,
    count, regular: regular / 100, last: last / 100,
    amounts, principals,                           // in cents
  };
}

export const isWorkingDay = (d, holidays) =>
  !OFF_WEEKDAYS.includes(d.day()) && !holidays.has(d.format(FMT));

const nextWorking = (d, holidays) => {
  let x = d;
  while (!isWorkingDay(x, holidays)) x = x.add(1, 'day');
  return x;
};

export function buildDates(collection, firstDate, count, holidays) {
  const first = dayjs(firstDate);
  const out = [];
  if (collection === 'daily') {
    let d = first;
    while (out.length < count) {
      if (isWorkingDay(d, holidays)) out.push(d.format(FMT));
      d = d.add(1, 'day');
    }
  } else {
    for (let i = 0; i < count; i++) {
      out.push(nextWorking(first.add(7 * i, 'day'), holidays).format(FMT));
    }
  }
  return out;
}