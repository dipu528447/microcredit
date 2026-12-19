import dayjs from 'dayjs';

const ORG_NAME = 'Your Organization Name';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (Number(n) ? Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '');
const bal = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const d = (x) => dayjs(x).format('DD-MM-YYYY');

// Returns false if the browser blocked the print window
export function printCashBook({ data, tableRows, printedBy }) {
  const body = tableRows.map((r) => (r.kind === 'day'
    ? `<tr class="day"><td colspan="3" class="r">Day total ${d(r.date)}</td><td class="r">${num(r.receipt)}</td>
       <td class="r">${num(r.payment)}</td><td class="r">${bal(r.balance)}</td></tr>`
    : `<tr><td>${d(r.date)}</td><td>${esc(r.description)}</td><td>${esc(r.heads)}</td>
       <td class="r">${num(r.receipt)}</td><td class="r">${num(r.payment)}</td><td class="r">${bal(r.balance)}</td></tr>`)).join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(data.title)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #000; margin: 0; }
  h1 { font-size: 18px; margin: 0; text-align: center; }
  h2 { font-size: 14px; margin: 4px 0; text-align: center; }
  .meta { text-align: center; margin: 6px 0 10px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #333; padding: 3px 5px; vertical-align: top; }
  th { background: #eee; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; }
  .day td { background: #f5f5f5; font-weight: bold; }
  tfoot td { font-weight: bold; background: #eee; }
  .sign { display: flex; justify-content: space-between; margin-top: 50px; }
  .sign div { width: 22%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
  .foot { margin-top: 12px; color: #555; font-size: 9px; }
</style></head><body>
  <h1>${esc(ORG_NAME)}</h1>
  <h2>${esc(data.title)}</h2>
  <div class="meta">Period: <b>${d(data.from)} to ${d(data.to)}</b></div>
  <table>
    <thead><tr><th>Date</th><th>Particulars</th><th>Heads</th><th>Receipt</th><th>Payment</th><th>Balance</th></tr></thead>
    <tbody>
      <tr class="day"><td colspan="5">Opening balance</td><td class="r">${bal(data.opening)}</td></tr>
      ${body || '<tr><td colspan="6" class="r">No transactions in this period</td></tr>'}
    </tbody>
    <tfoot><tr><td colspan="3" class="r">Total / closing balance</td><td class="r">${bal(data.total_receipts)}</td>
      <td class="r">${bal(data.total_payments)}</td><td class="r">${bal(data.closing)}</td></tr></tfoot>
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