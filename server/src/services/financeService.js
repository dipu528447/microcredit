import { postJournal } from './postingService.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
export const BORROWED = '2101';

// Balance in cents: debits minus credits
export async function balanceCents(db, accountId) {
  const [r] = await db.query(
    `SELECT COALESCE(ROUND(SUM(debit)*100),0) AS d, COALESCE(ROUND(SUM(credit)*100),0) AS c
     FROM journal_lines WHERE account_id=?`, [accountId]);
  return Number(r[0].d) - Number(r[0].c);
}

export async function nextNo(conn, counter, prefix) {
  await conn.query('INSERT INTO counters (name, value) VALUES (?,0) ON DUPLICATE KEY UPDATE name=name', [counter]);
  const [r] = await conn.query('SELECT value FROM counters WHERE name=? FOR UPDATE', [counter]);
  const n = r[0].value + 1;
  await conn.query('UPDATE counters SET value=? WHERE name=?', [n, counter]);
  return prefix + String(n).padStart(7, '0');
}

// Creates a ledger account with the next free code in a range
export async function createAccount(conn, { start, end, name, type }) {
  const [r] = await conn.query(
    `SELECT MAX(CAST(code AS UNSIGNED)) AS m FROM accounts
     WHERE code REGEXP '^[0-9]+$' AND CAST(code AS UNSIGNED) BETWEEN ? AND ?`, [start, end]);
  const n = Math.max(start, (r[0].m || 0) + 1);
  if (n > end) throw fail(400, 'No free account codes left in this range');
  const [i] = await conn.query('INSERT INTO accounts (code, name, type) VALUES (?,?,?)',
    [String(n), name.slice(0, 100), type]);
  return { id: i.insertId, code: String(n) };
}

// Posts the exact opposite of an existing journal. Returns the account codes it touched.
export async function reverseJournal(conn, { journalId, description, source, sourceId, userId }) {
  const [e] = await conn.query('SELECT entry_date FROM journal_entries WHERE id=?', [journalId]);
  const [ls] = await conn.query(
    `SELECT a.code, l.debit, l.credit FROM journal_lines l JOIN accounts a ON a.id=l.account_id
     WHERE l.journal_id=?`, [journalId]);
  await postJournal(conn, {
    date: e[0].entry_date, description, source, sourceId, userId,
    lines: ls.map((l) => ({ code: l.code, debit: l.credit, credit: l.debit })),
  });
  return ls.map((l) => l.code);
}

// Call after posting. Throws (so the transaction rolls back) if a bank balance
// would be negative, or a loan repayment is more than the amount borrowed.
export async function assertNoOverdraw(conn, codes) {
  const [accs] = await conn.query('SELECT id, code FROM accounts WHERE code IN (?)', [[...new Set(codes)]]);
  for (const a of accs) {
    const [b] = await conn.query('SELECT bank_name, account_no FROM bank_accounts WHERE account_id=?', [a.id]);
    const bal = await balanceCents(conn, a.id);
    if (b[0] && bal < 0)
      throw fail(400, `Not enough balance in ${b[0].bank_name} (${b[0].account_no})`);
    if (a.code === BORROWED && bal > 0)
      throw fail(400, 'This is more than the borrowed loans outstanding');
  }
}