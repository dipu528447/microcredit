import dayjs from 'dayjs';

const ORG_NAME = 'Your Organization Name';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v) => (Number(v) ? Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '');
const d = (x) => dayjs(x).format('DD-MM-YYYY');

// Returns false if the browser blocked the print window
export function printLoanOutstanding({ data, filterText, printedBy }) {
  const groups = new Map();
  data.rows.forEach((r) => {
    if (!groups.has(r.group_id)) groups.set(r.group_id, { title: `${r.group_code} - ${r.group_name}`, sup: r.supervisor_name, rows: [] });
    groups.get(r.group_id).rows.push(r);
  });

  const sections = [...groups.values()].map((g) => {
    const sum = (k) => g.rows.reduce((s, r) => s + Number(r[k] || 0), 0);
    return `<h3>Group: ${esc(g.title)}${g.sup ? ` | Supervisor: ${esc(g.sup)}` : ''}</h3>
    <table><thead><tr><th>SL</th><th>No</th><th>Member</th><th>Loan no</th><th>Disbursed</th><th>Total payable</th>
      <th>Paid</th><th>Outstanding</th><th>Due now</th><th>Overdue</th><th>Overdue inst.</th><th>Days</th></tr></thead>
    <tbody>${g.rows.map((r, i) => `<tr><td class="c">${i + 1}</td><td>${esc(r.member_no || '')}</td>
      <td>${esc(r.name)}<br><small>${esc(r.client_code)}</small></td><td>${esc(r.loan_no)}</td><td>${d(r.disbursed_on)}</td>
      <td class="r">${n(r.total_payable)}</td><td class="r">${n(r.paid)}</td><td class="r">${n(r.outstanding)}</td>
      <td class="r">${n(r.due_now)}</td><td class="r">${n(r.overdue)}</td><td class="c">${r.overdue_count || ''}</td>
      <td class="c">${r.days_overdue || ''}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="5" class="r">Total (${g.rows.length} loans)</td><td class="r">${n(sum('total_payable'))}</td>
      <td class="r">${n(sum('paid'))}</td><td class="r">${n(sum('outstanding'))}</td><td class="r">${n(sum('due_now'))}</td>
      <td class="r">${n(sum('overdue'))}</td><td></td><td></td></tr></tfoot></table>`;
  }).join('');

  const t = data.totals;
  const a = data.aging;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Loan outstanding ${d(data.as_of)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #000; margin: 0; }
  h1 { font-size: 18px; margin: 0; text-align: center; }
  h2 { font-size: 14px; margin: 4px 0; text-align: center; }
  h3 { font-size: 11px; margin: 12px 0 4px; }
  .meta { text-align: center; margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #333; padding: 3px 4px; vertical-align: top; }
  th { background: #eee; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; } .c { text-align: center; }
  small { color: #555; }
  tfoot td { font-weight: bold; background: #f5f5f5; }
  .grand td { font-weight: bold; background: #eee; }
  .sign { display: flex; justify-content: space-between; margin-top: 40px; }
  .sign div { width: 22%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
  .foot { margin-top: 10px; color: #555; font-size: 9px; }
</style></head><body>
  <h1>${esc(ORG_NAME)}</h1>
  <h2>Loan Outstanding and Overdue Report</h2>
  <div class="meta">As on <b>${d(data.as_of)}</b>${filterText ? ` | ${esc(filterText)}` : ''}</div>
  ${sections || '<p class="c">No loans match the filters</p>'}
  <h3>Grand total</h3>
  <table><tbody>
    <tr class="grand"><td>Loans: ${t.loans} (overdue: ${t.overdue_loans})</td><td class="r">Total payable ${n(t.total_payable)}</td>
      <td class="r">Paid ${n(t.paid)}</td><td class="r">Outstanding ${n(t.outstanding)}</td>
      <td class="r">Principal outstanding ${n(t.principal_outstanding)}</td><td class="r">Due now ${n(t.due_now)}</td>
      <td class="r">Overdue ${n(t.overdue)}</td></tr>
    <tr><td colspan="7">Aging of overdue loans: not overdue ${a.current.loans} |
      1-7 days ${a.d1_7.loans} (${n(a.d1_7.overdue)}) | 8-30 days ${a.d8_30.loans} (${n(a.d8_30.overdue)}) |
      31-90 days ${a.d31_90.loans} (${n(a.d31_90.overdue)}) | over 90 days ${a.d90p.loans} (${n(a.d90p.overdue)})</td></tr>
  </tbody></table>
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