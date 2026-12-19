const cents = (n) => Math.round(Number(n || 0) * 100);

export const CASH = '1001';
export const SAVINGS_ACCOUNT = { general: '2001', dps: '2002', fdr: '2003' };
export const LOANS_RECEIVABLE = '1101';
export const INTEREST_INCOME = '4001';
export const INTEREST_EXPENSE = '5001';

// lines: [{ code: '1001', debit: 100 }, { code: '2001', credit: 100 }]
export async function postJournal(conn, { date, description, source, sourceId, userId, lines }) {
  let debit = 0, credit = 0;
  for (const l of lines) { debit += cents(l.debit); credit += cents(l.credit); }
  if (debit !== credit || debit === 0) throw new Error('Journal entry is not balanced');

  const codes = [...new Set(lines.map((l) => l.code))];
  const [accs] = await conn.query('SELECT id, code FROM accounts WHERE code IN (?)', [codes]);
  const idOf = Object.fromEntries(accs.map((a) => [a.code, a.id]));
  for (const c of codes) {
    if (!idOf[c]) throw new Error(`Account ${c} is missing in the chart of accounts`);
  }

  const [e] = await conn.query(
    `INSERT INTO journal_entries (entry_date, description, source, source_id, created_by)
     VALUES (?,?,?,?,?)`, [date, description, source, sourceId, userId]);
  await conn.query(
    'INSERT INTO journal_lines (journal_id, account_id, debit, credit) VALUES ?',
    [lines.map((l) => [e.insertId, idOf[l.code], l.debit || 0, l.credit || 0])]);
  return e.insertId;
}