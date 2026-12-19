import { postJournal, CASH } from './postingService.js';

export const FEE_ACCOUNT = {
  admission: '4002', passbook: '4003', share: '3001',
  loan_application: '4004', risk_fund: '2004', dropout: '4005',
};
export const FEE_LABEL = {
  admission: 'Admission fee', passbook: 'Passbook fee', share: 'Share',
  loan_application: 'Loan application fee', risk_fund: 'Risk fund', dropout: 'Drop-out fee',
};

const toC = (n) => Math.round(Number(n || 0) * 100);
const list = (pairs) => pairs
  .map(([type, amount]) => ({ type, amount: toC(amount) / 100 }))
  .filter((f) => f.amount > 0);

export const admissionFees = (p) =>
  list([['admission', p.admission_fee], ['passbook', p.passbook_fee], ['share', p.share_amount]]);

// risk fund = percent of the loan amount
export const loanFees = (p, principal) => list([
  ['loan_application', p.loan_application_fee],
  ['risk_fund', Math.round(Number(principal) * Number(p.risk_fund_percent || 0)) / 100],
]);

export const dropoutFees = (p) => list([['dropout', p.dropout_fee]]);

export async function recordFees(conn, { accountId, loanId = null, date, fees, source, sourceId, userId }) {
  if (!fees.length) return;
  await conn.query(
    `INSERT INTO fee_charges (client_account_id, loan_id, fee_type, amount, charge_date, source, source_id, created_by)
     VALUES ?`,
    [fees.map((f) => [accountId, loanId, f.type, f.amount, date, source, sourceId, userId])]);
}

// Records the fees and posts: Dr Cash, Cr each fee account
export async function chargeFees(conn, o) {
  if (!o.fees.length) return null;
  await recordFees(conn, o);
  const total = o.fees.reduce((s, f) => s + toC(f.amount), 0) / 100;
  return postJournal(conn, {
    date: o.date, description: o.description, source: 'fee', sourceId: o.sourceId, userId: o.userId,
    lines: [{ code: CASH, debit: total }, ...o.fees.map((f) => ({ code: FEE_ACCOUNT[f.type], credit: f.amount }))],
  });
}

// Reverses every active fee of a source: Dr each fee account, Cr Cash
export async function reverseFees(conn, { source, sourceId, date, userId, description }) {
  const [rows] = await conn.query(
    'SELECT fee_type, amount FROM fee_charges WHERE source=? AND source_id=? AND is_void=0 FOR UPDATE',
    [source, sourceId]);
  if (!rows.length) return;
  const total = rows.reduce((s, f) => s + toC(f.amount), 0) / 100;
  await postJournal(conn, {
    date, description, source: 'fee_reversal', sourceId, userId,
    lines: [...rows.map((f) => ({ code: FEE_ACCOUNT[f.fee_type], debit: f.amount })), { code: CASH, credit: total }],
  });
  await conn.query('UPDATE fee_charges SET is_void=1 WHERE source=? AND source_id=?', [source, sourceId]);
}