import dayjs from 'dayjs';

const ORG_NAME = 'Your Organization Name';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v) => (Number(v) ? Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '');
const DAY = { sat: 'Saturday', sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday' };

// sections: [{ group, rows }]  product: product object
// Returns false if the browser blocked the print window
export function printCollectionSheet({ date, product, sections, printedBy }) {
  const general = product.product_type === 'general';

  const head = general
    ? `<tr><th>SL</th><th>No</th><th>Member</th><th>Total savings</th><th>Mandatory payable</th>
        <th class="w">Mandatory received</th><th class="w">Additional</th><th>Loan installment</th>
        <th>Loan overdue</th><th>Loan payable</th><th class="w">Loan received</th><th class="w">Signature</th></tr>`
    : `<tr><th>SL</th><th>No</th><th>Member</th><th>${product.product_type === 'dps' ? 'Installment' : 'Deposit'}</th>
        <th>Arrears</th><th>Payable</th><th class="w">Received</th><th class="w">Signature</th></tr>`;
  const cols = general ? 12 : 8;

  const block = (s) => {
    const rows = s.rows;
    const sum = (f) => rows.reduce((t, r) => t + (Number(f(r)) || 0), 0);
    const body = rows.map((r, i) => general
      ? `<tr><td class="c">${i + 1}</td><td>${esc(r.member_no || '')}</td>
          <td>${esc(r.name)}${r.loan ? ' <b>(L)</b>' : ''}<br><small>${esc(r.client_code)}</small></td>
          <td class="r">${n(r.savings_balance)}</td><td class="r">${n(r.collected_today ? 0 : r.payable)}</td><td></td><td></td>
          <td class="r">${r.loan ? n(r.loan.installment) : ''}</td><td class="r">${r.loan ? n(r.loan.arrears) : ''}</td>
          <td class="r">${r.loan ? n(r.loan.paid_today ? 0 : r.loan.payable) : ''}</td><td></td><td></td></tr>`
      : `<tr><td class="c">${i + 1}</td><td>${esc(r.member_no || '')}</td>
          <td>${esc(r.name)}<br><small>${esc(r.client_code)}</small></td>
          <td class="r">${n(r.demand)}</td><td class="r">${n(r.arrears)}</td>
          <td class="r">${n(r.collected_today ? 0 : r.payable)}</td><td></td><td></td></tr>`).join('');

    const totals = general
      ? `<td colspan="3" class="r">Total (${rows.length} members)</td><td class="r">${n(sum((r) => r.savings_balance))}</td>
         <td class="r">${n(sum((r) => (r.collected_today ? 0 : r.payable)))}</td><td></td><td></td>
         <td class="r">${n(sum((r) => r.loan?.installment))}</td><td class="r">${n(sum((r) => r.loan?.arrears))}</td>
         <td class="r">${n(sum((r) => (r.loan && !r.loan.paid_today ? r.loan.payable : 0)))}</td><td></td><td></td>`
      : `<td colspan="3" class="r">Total (${rows.length} members)</td><td class="r">${n(sum((r) => r.demand))}</td>
         <td class="r">${n(sum((r) => r.arrears))}</td><td class="r">${n(sum((r) => (r.collected_today ? 0 : r.payable)))}</td><td></td><td></td>`;

    const title = s.group
      ? `Group: ${esc(s.group.code)} - ${esc(s.group.name)}${s.group.meeting_day ? ` | Meeting day: ${DAY[s.group.meeting_day]}` : ''}${s.group.supervisor_name ? ` | Supervisor: ${esc(s.group.supervisor_name)}` : ''}`
      : 'All members';
    return `<div class="sec"><h3>${title}</h3>
      <table><thead>${head}</thead><tbody>${body || `<tr><td colspan="${cols}" class="c">No members</td></tr>`}</tbody>
      <tfoot><tr>${totals}</tr></tfoot></table>
      <div class="sign"><div>Collected by</div><div>Group leader</div><div>Supervisor</div></div></div>`;
  };

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Collection sheet ${esc(dayjs(date).format('DD-MM-YYYY'))}</title>
<style>
  @page { size: A4 landscape; margin: 8mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #000; margin: 0; }
  h1 { font-size: 16px; margin: 0; text-align: center; }
  h2 { font-size: 12px; margin: 2px 0 6px; text-align: center; }
  h3 { font-size: 11px; margin: 6px 0 4px; }
  .sec { page-break-after: always; }
  .sec:last-child { page-break-after: auto; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #333; padding: 3px 4px; vertical-align: middle; height: 20px; }
  th { background: #eee; }
  th.w { width: 70px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; } .c { text-align: center; }
  small { color: #555; }
  tfoot td { font-weight: bold; background: #f5f5f5; }
  .sign { display: flex; justify-content: space-between; margin-top: 28px; }
  .sign div { width: 25%; border-top: 1px solid #000; text-align: center; padding-top: 3px; }
  .foot { margin-top: 6px; color: #555; font-size: 9px; }
</style></head><body>
  ${sections.map((s, i) => `
    ${i === 0 || true ? `<h1>${esc(ORG_NAME)}</h1>
    <h2>Daily Collection Sheet | ${esc(product.name)} | Date: ${esc(dayjs(date).format('DD-MM-YYYY, dddd'))}</h2>` : ''}
    ${block(s)}`).join('')}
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