import dayjs from 'dayjs';

const ORG_NAME = 'Your Organization Name';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const d = (x) => dayjs(x).format('DD-MM-YYYY');

// Returns false if the browser blocked the print window
export function printLoansPaid({ data, monthLabel, productName, printedBy }) {
  const body = data.rows.map((r, i) => `<tr>
    <td class="c">${i + 1}</td><td>${esc(r.group_code)}</td><td>${esc(r.member_no || '')}</td>
    <td>${esc(r.name)}<br><small>${esc(r.client_code)}</small></td>
    <td class="r">${n(r.principal)}</td><td class="r">${n(r.last_installment)}</td><td>${d(r.paid_on)}</td></tr>`).join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Fully paid loans ${esc(monthLabel)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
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
  tfoot td { font-weight: bold; background: #f5f5f5; }
  .sign { display: flex; justify-content: space-between; margin-top: 50px; }
  .sign div { width: 22%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
  .foot { margin-top: 12px; color: #555; font-size: 10px; }
</style></head><body>
  <h1>${esc(ORG_NAME)}</h1>
  <h2>Fully Paid Loans Report</h2>
  <div class="meta"><span>Month: <b>${esc(monthLabel)}</b></span>
    <span>Product: <b>${esc(productName || 'All products')}</b></span>
    <span>Loans: <b>${data.total_loans}</b></span></div>
  <table>
    <thead><tr><th>SL</th><th>Group no</th><th>Member no</th><th>Name</th><th>Loan amount</th>
      <th>Last installment</th><th>Date</th></tr></thead>
    <tbody>${body || '<tr><td colspan="7" class="c">No loans were fully paid in this month</td></tr>'}</tbody>
    <tfoot><tr><td colspan="4" class="r">Total (${data.total_loans} loans)</td>
      <td class="r">${n(data.total_amount)}</td><td></td><td></td></tr></tfoot>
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