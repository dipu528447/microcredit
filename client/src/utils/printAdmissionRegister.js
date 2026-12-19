import dayjs from 'dayjs';

const ORG_NAME = 'Badhon Sanchay O Rindan Samabay Samity Ltd.';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const d = (x) => (x ? dayjs(x).format('DD-MM-YYYY') : '');
const num = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString());
const STATUS = { active: 'Active', dropped_out: 'Dropped out', closed: 'Closed' };

// Returns false if the browser blocked the print window
export function printAdmissionRegister({ monthLabel, productName, rows, printedBy }) {
  const byProduct = new Map();
  rows.forEach((r) => {
    if (!byProduct.has(r.product_id)) byProduct.set(r.product_id, { name: `${r.product_name} (${r.product_code})`, rows: [] });
    byProduct.get(r.product_id).rows.push(r);
  });

  const sections = [...byProduct.values()].map((p) => `
    <h3>${esc(p.name)} <small>${p.rows.length} admission(s)</small></h3>
    <table>
      <thead><tr><th>#</th><th>Client code</th><th>Name</th><th>Father / husband</th><th>Phone</th>
        <th>National ID</th><th>Address</th><th>Group-No</th><th>Admission date</th><th>Account opened</th>
        <th>Installment / deposit</th><th>Status</th></tr></thead>
      <tbody>${p.rows.map((r, i) => `<tr>
        <td class="c">${i + 1}</td><td>${esc(r.client_code)}</td><td>${esc(r.name)}</td>
        <td>${esc(r.father_or_husband || '')}</td><td>${esc(r.phone || '')}</td><td>${esc(r.national_id || '')}</td>
        <td>${esc(r.address || '')}</td>
        <td>${r.group_code ? esc(`${r.group_code}-${r.member_no}`) : '-'}</td>
        <td>${d(r.admission_date)}</td><td>${d(r.opened_on)}</td>
        <td class="r">${r.product_type === 'general' ? '' : num(r.deposit_amount)}</td>
        <td>${esc(STATUS[r.status] || r.status)}</td></tr>`).join('')}</tbody>
    </table>`).join('');

  const summary = [...byProduct.values()]
    .map((p) => `<span>${esc(p.name)}: <b>${p.rows.length}</b></span>`).join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Admission Register ${esc(monthLabel)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #000; margin: 0; }
  h1 { font-size: 18px; margin: 0; text-align: center; }
  h2 { font-size: 14px; margin: 4px 0; text-align: center; }
  h3 { font-size: 12px; margin: 14px 0 4px; }
  small { color: #555; font-weight: normal; }
  .meta { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #333; padding: 3px 4px; vertical-align: top; }
  th { background: #eee; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; } .c { text-align: center; }
  .sign { display: flex; justify-content: space-between; margin-top: 50px; }
  .sign div { width: 22%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
  .foot { margin-top: 12px; color: #555; font-size: 9px; }
</style></head><body>
  <h1>${esc(ORG_NAME)}</h1>
  <h2>Admission Register</h2>
  <div class="meta">
    <span>Month: <b>${esc(monthLabel)}</b></span>
    <span>Product: <b>${esc(productName || 'All products')}</b></span>
    <span>Total admissions: <b>${rows.length}</b></span>
  </div>
  <div class="meta">${summary}</div>
  ${sections || '<p class="c">No admissions in this month</p>'}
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