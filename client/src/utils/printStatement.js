import dayjs from 'dayjs';

const ORG_NAME = 'Badhon Sanchay O Rindan Somobay Samity Ltd.';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }));
const d = (x) => dayjs(x).format('DD-MM-YYYY');
const KIND = { withdrawal: 'Savings withdrawal', dropout: 'Drop-out payout', maturity: 'Maturity payout', premature_close: 'Premature closing payout' };

// Returns false if the browser blocked the print window
export function printStatement({ data, printedBy }) {
  const { client, account, savings: s, loans } = data;
  const general = account.product_type === 'general';
  const group = account.group_code ? `${account.group_code}-${account.member_no} (${account.group_name})` : '-';

  const sRows = s.rows.map((r) => `
    <tr><td>${d(r.date)}</td><td>${esc(r.ref)}</td><td>${esc(KIND[r.description] || r.description)}</td>
    <td class="r">${num(r.mandatory)}</td>
    ${general ? `<td class="r">${num(r.additional)}</td><td class="r">${num(r.mandatory_balance)}</td><td class="r">${num(r.additional_balance)}</td>` : ''}
    <td class="r"><b>${num(r.balance)}</b></td></tr>`).join('');
  const cols = general ? 8 : 5;

  const savingsHtml = `
  <h3>Savings</h3>
  <table>
    <thead><tr><th>Date</th><th>Ref</th><th>Description</th><th>${general ? 'Mandatory' : 'Amount'}</th>
      ${general ? '<th>Additional</th><th>Mandatory bal.</th><th>Additional bal.</th>' : ''}<th>Total balance</th></tr></thead>
    <tbody>
      <tr class="o"><td colspan="${cols - 1}">Opening balance${general ? ` (mandatory ${num(s.opening_mandatory)} + additional ${num(s.opening_additional)})` : ''}</td>
        <td class="r">${num(s.opening)}</td></tr>
      ${sRows || `<tr><td colspan="${cols}" class="c">No transactions in this period</td></tr>`}
    </tbody>
    <tfoot>
      ${general ? `
      <tr><td colspan="${cols - 1}" class="r">Deposited: mandatory ${num(s.deposit_mandatory)}, additional ${num(s.deposit_additional)}</td><td></td></tr>
      <tr><td colspan="${cols - 1}" class="r">Withdrawn: mandatory ${num(s.withdrawn_mandatory)}, additional ${num(s.withdrawn_additional)}</td><td></td></tr>
      <tr><td colspan="${cols - 1}" class="r">Closing: mandatory ${num(s.closing_mandatory)} + additional ${num(s.closing_additional)} = total</td>
        <td class="r">${num(s.closing)}</td></tr>` : `
      <tr><td colspan="${cols - 1}" class="r">Deposited ${num(s.deposit_mandatory)} | Withdrawn ${num(s.withdrawn_mandatory)} | Closing balance</td>
        <td class="r">${num(s.closing)}</td></tr>`}
    </tfoot>
  </table>`;

  const loanHtml = loans.map((l) => `
    <h3>Loan ${esc(l.loan_no)} <small>(${esc(l.status)})</small></h3>
    <div class="meta">
      <span>Disbursed: <b>${d(l.disbursed_on)}</b></span>
      <span>Loan: <b>${num(l.principal)}</b></span>
      <span>Interest: <b>${num(l.interest_amount)}</b></span>
      <span>Total payable: <b>${num(l.total_payable)}</b></span>
      <span>Installments: <b>${l.installment_count} (${num(l.regular_installment)}, last ${num(l.last_installment)})</b></span>
    </div>
    <table>
      <thead><tr><th>Date</th><th>Ref</th><th>Description</th><th>Received</th><th>Principal</th><th>Interest</th><th>Outstanding</th></tr></thead>
      <tbody>
        ${l.opening_outstanding !== null ? `<tr class="o"><td colspan="6">Opening outstanding</td><td class="r">${num(l.opening_outstanding)}</td></tr>` : ''}
        ${l.rows.map((r) => `<tr><td>${d(r.date)}</td><td>${esc(r.ref)}</td><td>${esc(r.description)}</td>
          <td class="r">${num(r.amount)}</td><td class="r">${num(r.principal)}</td><td class="r">${num(r.interest)}</td>
          <td class="r">${num(r.outstanding)}</td></tr>`).join('') || '<tr><td colspan="7" class="c">No transactions in this period</td></tr>'}
      </tbody>
      <tfoot><tr><td colspan="3" class="r">Total in this period</td><td class="r">${num(l.range_paid)}</td>
        <td class="r">${num(l.range_principal)}</td><td class="r">${num(l.range_interest)}</td><td></td></tr></tfoot>
    </table>
    <div class="meta"><span>Total paid to date: <b>${num(l.paid_total)}</b></span>
      <span>Outstanding: <b>${num(l.outstanding)}</b></span>
      <span>Due now: <b>${num(l.due_now)}</b></span></div>`).join('');

  const matured = account.product_type !== 'general'
    ? `<span>${account.product_type === 'dps' ? 'Installment' : 'Deposit'}: <b>${num(account.deposit_amount)}</b></span>
       <span>Maturity: <b>${d(account.maturity_date)} / ${num(account.maturity_amount)}</b></span>` : '';

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Statement ${esc(client.client_code)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #000; margin: 0; }
  h1 { font-size: 18px; margin: 0; text-align: center; }
  h2 { font-size: 14px; margin: 4px 0 8px; text-align: center; }
  h3 { font-size: 12px; margin: 14px 0 4px; }
  .meta { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; }
  th, td { border: 1px solid #333; padding: 3px 5px; }
  th { background: #eee; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; } .c { text-align: center; }
  .o td { background: #f5f5f5; font-style: italic; }
  tfoot td { font-weight: bold; background: #f5f5f5; }
  small { color: #555; font-weight: normal; }
  .sign { display: flex; justify-content: space-between; margin-top: 50px; }
  .sign div { width: 30%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
  .foot { margin-top: 12px; color: #555; font-size: 10px; }
</style></head><body>
  <h1>${esc(ORG_NAME)}</h1>
  <h2>Member Statement: ${esc(account.product_name)} (${esc(account.product_code)})</h2>
  <div class="meta">
    <span>Client: <b>${esc(client.client_code)} - ${esc(client.name)}</b></span>
    <span>Father / husband: <b>${esc(client.father_or_husband || '-')}</b></span>
    <span>Phone: <b>${esc(client.phone || '-')}</b></span>
  </div>
  <div class="meta">
    <span>Group / member: <b>${esc(group)}</b></span>
    <span>Opened: <b>${d(account.opened_on)}</b></span>
    <span>Status: <b>${esc(account.status)}</b></span>
    ${matured}
  </div>
  <div class="meta"><span>Period: <b>${d(data.from)} to ${d(data.to)}</b></span></div>

  ${savingsHtml}
  ${loanHtml}

  <div class="sign"><div>Member signature</div><div>Prepared by</div><div>Authorized signature</div></div>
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