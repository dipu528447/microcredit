import dayjs from 'dayjs';

const ORG_NAME = 'Your Organization Name';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const d = (x) => dayjs(x).format('DD-MM-YYYY');

// Returns false if the browser blocked the print window
export function printReceiptPayment({ data, printedBy }) {
  const left = [
    { name: 'Opening balance: cash in hand', amount: data.opening_cash, b: true },
    { name: 'Opening balance: bank', amount: data.opening_bank, b: true },
    ...data.receipts,
  ];
  const right = [
    ...data.payments,
    { name: 'Closing balance: cash in hand', amount: data.closing_cash, b: true },
    { name: 'Closing balance: bank', amount: data.closing_bank, b: true },
  ];
  const n = Math.max(left.length, right.length);
  const cell = (r) => (r
    ? `<td${r.b ? ' class="b"' : ''}>${esc(r.name)}</td><td class="r${r.b ? ' b' : ''}">${num(r.amount)}</td>`
    : '<td></td><td></td>');
  const body = Array.from({ length: n }, (_, i) => `<tr>${cell(left[i])}${cell(right[i])}</tr>`).join('');

  const dailyRows = data.daily.map((x) => `<tr><td>${d(x.date)}</td><td class="r">${num(x.opening)}</td>
    <td class="r">${num(x.receipts)}</td><td class="r">${num(x.payments)}</td><td class="r">${num(x.closing)}</td></tr>`).join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt and Payment ${d(data.from)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #000; margin: 0; }
  h1 { font-size: 18px; margin: 0; text-align: center; }
  h2 { font-size: 14px; margin: 4px 0; text-align: center; }
  h3 { font-size: 12px; margin: 16px 0 4px; }
  .meta { text-align: center; margin: 6px 0 10px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #333; padding: 3px 5px; }
  th { background: #eee; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; } .b { font-weight: bold; }
  tfoot td { font-weight: bold; background: #f5f5f5; }
  .sign { display: flex; justify-content: space-between; margin-top: 50px; }
  .sign div { width: 22%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
  .foot { margin-top: 12px; color: #555; font-size: 10px; }
</style></head><body>
  <h1>${esc(ORG_NAME)}</h1>
  <h2>Receipt and Payment Account</h2>
  <div class="meta">Period: <b>${d(data.from)} to ${d(data.to)}</b></div>
  <table>
    <thead><tr><th colspan="2">Receipts</th><th colspan="2">Payments</th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr><td>Total</td><td class="r">${num(data.opening + data.total_receipts)}</td>
      <td>Total</td><td class="r">${num(data.total_payments + data.closing)}</td></tr></tfoot>
  </table>

  <h3>Date wise summary</h3>
  <table>
    <thead><tr><th>Date</th><th>Opening</th><th>Receipts</th><th>Payments</th><th>Closing</th></tr></thead>
    <tbody>${dailyRows || '<tr><td colspan="5" class="r">No transactions in this period</td></tr>'}</tbody>
  </table>

  <div class="sign"><div>Prepared by</div><div>Checked by</div><div>Accounts</div><div>Approved by</div></div>
  <div class="foot">Printed by ${esc(printedBy)} on ${esc(dayjs().format('DD-MM-YYYY hh:mm A'))}</div>
</body></html>`;

  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
  return true;
}