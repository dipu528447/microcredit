import dayjs from 'dayjs';

const ORG_NAME = 'Badhon Sanchay O Rindan Somobai Samity LTD.';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const KIND = { withdrawal: 'Withdrawal', dropout: 'Drop-out', maturity: 'Maturity', premature_close: 'Premature closing' };

// Returns false if the browser blocked the print window
export function printRegister({ title, period, productName, rows, printedBy }) {
  const posted = rows.filter((r) => r.status === 'posted');
  const sum = (k) => posted.reduce((s, r) => s + Number(r[k]), 0);

  const body = rows.map((r, i) => `
    <tr class="${r.status === 'cancelled' ? 'cx' : ''}">
      <td class="c">${i + 1}</td>
      <td>${esc(r.return_no)}</td>
      <td>${esc(dayjs(r.return_date).format('DD-MM-YYYY'))}</td>
      <td>${esc(`${r.group_code ? `${r.group_code}-${r.member_no} ` : ''}${r.name}`)}<br><small>${esc(r.client_code)}</small></td>
      <td>${esc(r.product_name)}</td>
      <td>${esc(KIND[r.kind] || r.kind)}</td>
      <td class="r">${num(r.savings_amount)}</td>
      <td class="r">${num(r.interest_amount)}</td>
      <td class="r"><b>${num(r.total_paid)}</b></td>
      <td>${esc(r.reason || '')}${r.status === 'cancelled' ? ' (Cancelled)' : ''}</td>
    </tr>`).join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #000; margin: 0; }
  h1 { font-size: 18px; margin: 0; text-align: center; }
  h2 { font-size: 14px; margin: 4px 0; text-align: center; }
  .meta { display: flex; justify-content: space-between; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #333; padding: 4px 5px; vertical-align: top; }
  th { background: #eee; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; } .c { text-align: center; }
  small { color: #555; }
  .cx td { text-decoration: line-through; color: #777; }
  tfoot td { font-weight: bold; background: #f5f5f5; }
  .sign { display: flex; justify-content: space-between; margin-top: 50px; }
  .sign div { width: 22%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
  .foot { margin-top: 12px; color: #555; font-size: 10px; }
</style></head><body>
  <h1>${esc(ORG_NAME)}</h1>
  <h2>${esc(title)}</h2>
  <div class="meta">
    <span>Period: <b>${esc(period)}</b></span>
    <span>Product: <b>${esc(productName || 'All products')}</b></span>
    <span>Records: <b>${posted.length}</b></span>
  </div>
  <table>
    <thead><tr>
      <th>#</th><th>No</th><th>Date</th><th>Member</th><th>Product</th><th>Type</th>
      <th>Savings</th><th>Interest</th><th>Total paid</th><th>Reason</th>
    </tr></thead>
    <tbody>${body || '<tr><td colspan="10" class="c">No records</td></tr>'}</tbody>
    <tfoot><tr>
      <td colspan="6" class="r">Total</td>
      <td class="r">${num(sum('savings_amount'))}</td>
      <td class="r">${num(sum('interest_amount'))}</td>
      <td class="r">${num(sum('total_paid'))}</td>
      <td></td>
    </tr></tfoot>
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