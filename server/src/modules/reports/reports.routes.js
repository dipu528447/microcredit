import { Router } from 'express';
import dayjs from 'dayjs';
import { pool } from '../../config/db.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { CASH } from '../../services/postingService.js';

const router = Router();
router.use(requireAuth, requireRole('admin', 'manager', 'accounts'));

// Opening balance entries belong to the opening balance, not to receipts
const OPENING_SOURCES = ['bank_opening', 'cash_opening', 'cash_opening_cancel'];

// [receipt label, payment label]
const LABEL = {
  '1101': ['Loan principal received', 'Loan disbursed'],
  '2001': ['General savings collected', 'General savings returned'],
  '2002': ['DPS deposits collected', 'DPS paid back'],
  '2003': ['FDR deposits collected', 'FDR paid back'],
  '2004': ['Risk fund collected', 'Risk fund refunded'],
  '2101': ['Loans received (borrowed)', 'Loan repayments'],
  '3001': ['Share collected', 'Share refunded'],
};

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const today = async () => (await pool.query('SELECT CURDATE() AS d'))[0][0].d;
const num = (v) => Number(v || 0);

// Balance (in cents) of the given ledger accounts before `from`,
// plus opening-balance entries dated up to `to`
async function openingBalance(ids, from, to) {
  if (!ids.length) return 0;
  const [r] = await pool.query(
    `SELECT COALESCE(ROUND(SUM(l.debit - l.credit)*100),0) AS v
     FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id
     WHERE l.account_id IN (?) AND (e.entry_date < ? OR (e.entry_date <= ? AND e.source IN (?)))`,
    [ids, from, to, OPENING_SOURCES]);
  return num(r[0].v);
}

async function balanceAt(ids, to) {
  if (!ids.length) return 0;
  const [r] = await pool.query(
    `SELECT COALESCE(ROUND(SUM(l.debit - l.credit)*100),0) AS v
     FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id
     WHERE l.account_id IN (?) AND e.entry_date <= ?`, [ids, to]);
  return num(r[0].v);
}

router.get('/receipt-payment', async (req, res) => {
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (!isDate(from) || !isDate(to)) return res.status(400).json({ message: 'Select the period' });
  if (from > to) return res.status(400).json({ message: 'The start date is after the end date' });
  if (to > (await today())) return res.status(400).json({ message: 'The end date cannot be in the future' });
  if (dayjs(to).diff(dayjs(from), 'day') > 400)
    return res.status(400).json({ message: 'Choose a period of up to 13 months' });

  const [[cashAcc]] = await pool.query('SELECT id FROM accounts WHERE code=?', [CASH]);
  const [banks] = await pool.query('SELECT account_id FROM bank_accounts');
  const cashIds = cashAcc ? [cashAcc.id] : [];
  const bankIds = banks.map((b) => b.account_id);
  const allIds = [...cashIds, ...bankIds];
  if (!allIds.length) return res.status(400).json({ message: 'The cash account is missing in the chart of accounts' });

  // every non-cash line of a journal that touched cash or a bank account
  const [rows] = await pool.query(
    `SELECT e.entry_date AS d,
            (e.source LIKE '%cancel' OR e.source = 'fee_reversal') AS is_cancel,
            a.code, a.name,
            ROUND(SUM(l.debit)*100) AS dr, ROUND(SUM(l.credit)*100) AS cr
     FROM journal_lines l
     JOIN journal_entries e ON e.id=l.journal_id
     JOIN accounts a ON a.id=l.account_id
     WHERE e.entry_date BETWEEN ? AND ?
       AND e.source NOT IN (?)
       AND l.account_id NOT IN (?)
       AND l.journal_id IN (SELECT journal_id FROM journal_lines WHERE account_id IN (?))
     GROUP BY e.entry_date, is_cancel, a.code, a.name`,
    [from, to, OPENING_SOURCES, allIds, allIds]);

  const label = (code, name, side) => (LABEL[code] ? LABEL[code][side] : name);
  const summary = new Map();   // code -> { code, rName, pName, r, p }
  const days = new Map();      // date -> Map(code -> {...})

  const add = (map, code, name, r, p) => {
    if (!map.has(code)) map.set(code, { code, rName: label(code, name, 0), pName: label(code, name, 1), r: 0, p: 0 });
    const x = map.get(code); x.r += r; x.p += p;
  };

  for (const row of rows) {
    const dr = num(row.dr), cr = num(row.cr);
    // a cancellation reduces the side it reverses
    const r = row.is_cancel ? -dr : cr;
    const p = row.is_cancel ? -cr : dr;
    add(summary, row.code, row.name, r, p);
    if (!days.has(row.d)) days.set(row.d, new Map());
    add(days.get(row.d), row.code, row.name, r, p);
  }

  const toLists = (map) => {
    const all = [...map.values()];
    return {
      receipts: all.filter((x) => x.r !== 0).sort((a, b) => a.code.localeCompare(b.code))
        .map((x) => ({ code: x.code, name: x.rName, amount: x.r / 100 })),
      payments: all.filter((x) => x.p !== 0).sort((a, b) => a.code.localeCompare(b.code))
        .map((x) => ({ code: x.code, name: x.pName, amount: x.p / 100 })),
      rTotal: all.reduce((s, x) => s + x.r, 0),
      pTotal: all.reduce((s, x) => s + x.p, 0),
    };
  };

  const openCash = await openingBalance(cashIds, from, to);
  const openBank = await openingBalance(bankIds, from, to);
  const closeCash = await balanceAt(cashIds, to);
  const closeBank = await balanceAt(bankIds, to);
  const total = toLists(summary);

  let run = openCash + openBank;
  const daily = [...days.keys()].sort().map((d) => {
    const l = toLists(days.get(d));
    const opening = run;
    run += l.rTotal - l.pTotal;
    return {
      date: d, opening: opening / 100, receipts: l.rTotal / 100, payments: l.pTotal / 100,
      closing: run / 100, items: { receipts: l.receipts, payments: l.payments },
    };
  });

  res.json({
    from, to,
    opening_cash: openCash / 100, opening_bank: openBank / 100, opening: (openCash + openBank) / 100,
    receipts: total.receipts, payments: total.payments,
    total_receipts: total.rTotal / 100, total_payments: total.pTotal / 100,
    closing_cash: closeCash / 100, closing_bank: closeBank / 100, closing: (closeCash + closeBank) / 100,
    // the figures must agree with the ledger: opening + receipts - payments = closing
    check_ok: openCash + openBank + total.rTotal - total.pTotal === closeCash + closeBank,
    daily,
  });
});
/* ------------------------------ cash book / bank book ------------------------------ */

router.get('/cash-accounts', async (req, res) => {
  const [banks] = await pool.query(
    'SELECT id, bank_name, account_no, is_active FROM bank_accounts ORDER BY is_active DESC, bank_name, account_no');
  res.json([
    { key: 'cash', label: 'Cash in hand' },
    ...banks.map((b) => ({
      key: String(b.id),
      label: `${b.bank_name} - ${b.account_no}${b.is_active ? '' : ' (inactive)'}`,
    })),
  ]);
});

router.get('/cash-book', async (req, res) => {
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  const acct = String(req.query.account || 'cash');
  if (!isDate(from) || !isDate(to)) return res.status(400).json({ message: 'Select the period' });
  if (from > to) return res.status(400).json({ message: 'The start date is after the end date' });
  if (to > (await today())) return res.status(400).json({ message: 'The end date cannot be in the future' });
  if (dayjs(to).diff(dayjs(from), 'day') > 400)
    return res.status(400).json({ message: 'Choose a period of up to 13 months' });

  let ledgerId, title;
  if (acct === 'cash') {
    const [a] = await pool.query('SELECT id FROM accounts WHERE code=?', [CASH]);
    if (!a[0]) return res.status(400).json({ message: 'The cash account is missing in the chart of accounts' });
    ledgerId = a[0].id; title = 'Cash Book';
  } else if (/^\d+$/.test(acct)) {
    const [b] = await pool.query('SELECT * FROM bank_accounts WHERE id=?', [Number(acct)]);
    if (!b[0]) return res.status(404).json({ message: 'Bank account not found' });
    ledgerId = b[0].account_id; title = `Bank Book: ${b[0].bank_name} ${b[0].account_no}`;
  } else {
    return res.status(400).json({ message: 'Select the account' });
  }

  const [[ob]] = await pool.query(
    `SELECT COALESCE(ROUND(SUM(l.debit - l.credit)*100),0) AS v
     FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id
     WHERE l.account_id=? AND e.entry_date<?`, [ledgerId, from]);

  const [entries] = await pool.query(
    `SELECT e.id, e.entry_date AS d, e.description,
            ROUND(SUM(l.debit)*100) AS dr, ROUND(SUM(l.credit)*100) AS cr,
            (SELECT GROUP_CONCAT(DISTINCT a2.name ORDER BY a2.code SEPARATOR ', ')
               FROM journal_lines l2 JOIN accounts a2 ON a2.id=l2.account_id
              WHERE l2.journal_id=e.id AND l2.account_id<>?) AS heads
     FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id
     WHERE l.account_id=? AND e.entry_date BETWEEN ? AND ?
     GROUP BY e.id, e.entry_date, e.description
     ORDER BY e.entry_date, e.id`, [ledgerId, ledgerId, from, to]);

  let run = num(ob.v), rTotal = 0, pTotal = 0;
  const rows = entries.map((e) => {
    const r = num(e.dr), p = num(e.cr);
    run += r - p; rTotal += r; pTotal += p;
    return {
      date: e.d, description: e.description, heads: e.heads || '',
      receipt: r / 100, payment: p / 100, balance: run / 100,
    };
  });

  const [[cl]] = await pool.query(
    `SELECT COALESCE(ROUND(SUM(l.debit - l.credit)*100),0) AS v
     FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id
     WHERE l.account_id=? AND e.entry_date<=?`, [ledgerId, to]);

  res.json({
    title, from, to, opening: num(ob.v) / 100, rows,
    total_receipts: rTotal / 100, total_payments: pTotal / 100, closing: run / 100,
    check_ok: run === num(cl.v),
  });
});

/* ------------------------- loan outstanding and overdue ------------------------- */

router.get('/loan-outstanding', async (req, res) => {
  const where = ["l.status='active'", 'x.outstanding > 0.001'], params = [];
  if (req.query.product_id) { where.push('l.product_id=?'); params.push(Number(req.query.product_id)); }
  if (req.query.group_id) { where.push('l.group_id=?'); params.push(Number(req.query.group_id)); }
  if (req.query.only_overdue === '1') where.push('x.overdue > 0.001');

  const [rows] = await pool.query(
    `SELECT l.id, l.loan_no, l.principal, l.total_payable, l.disbursed_on, l.installment_count,
            l.regular_installment, c.client_code, c.name, a.member_no, p.name AS product_name,
            g.id AS group_id, g.code AS group_code, g.name AS group_name, u.name AS supervisor_name,
            x.paid, x.outstanding, x.principal_outstanding, x.due_now, x.overdue, x.overdue_count,
            x.paid_count, DATEDIFF(CURDATE(), x.oldest_due) AS days_overdue
     FROM loans l
     JOIN (
       SELECT loan_id,
              SUM(principal_paid + interest_paid) AS paid,
              SUM(amount_due - principal_paid - interest_paid) AS outstanding,
              SUM(principal_due - principal_paid) AS principal_outstanding,
              SUM(CASE WHEN due_date <= CURDATE() THEN amount_due - principal_paid - interest_paid ELSE 0 END) AS due_now,
              SUM(CASE WHEN due_date < CURDATE() THEN amount_due - principal_paid - interest_paid ELSE 0 END) AS overdue,
              SUM(CASE WHEN due_date < CURDATE() AND amount_due - principal_paid - interest_paid > 0.001 THEN 1 ELSE 0 END) AS overdue_count,
              SUM(CASE WHEN amount_due - principal_paid - interest_paid <= 0.001 THEN 1 ELSE 0 END) AS paid_count,
              MIN(CASE WHEN due_date < CURDATE() AND amount_due - principal_paid - interest_paid > 0.001 THEN due_date END) AS oldest_due
       FROM loan_schedule GROUP BY loan_id
     ) x ON x.loan_id = l.id
     JOIN client_accounts a ON a.id = l.client_account_id
     JOIN clients c ON c.id = a.client_id
     JOIN products p ON p.id = l.product_id
     JOIN \`groups\` g ON g.id = l.group_id
     LEFT JOIN users u ON u.id = g.field_officer_id
     WHERE ${where.join(' AND ')}
     ORDER BY g.code, CAST(a.member_no AS UNSIGNED), l.id`, params);

  const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
  const out = rows.map((r) => ({
    ...r,
    paid: r2(r.paid), outstanding: r2(r.outstanding), principal_outstanding: r2(r.principal_outstanding),
    due_now: r2(r.due_now), overdue: r2(r.overdue),
    days_overdue: r.days_overdue === null ? 0 : Number(r.days_overdue),
  }));

  const bucketOf = (d) => (d <= 0 ? 'current' : d <= 7 ? 'd1_7' : d <= 30 ? 'd8_30' : d <= 90 ? 'd31_90' : 'd90p');
  const aging = {
    current: { loans: 0, overdue: 0 }, d1_7: { loans: 0, overdue: 0 }, d8_30: { loans: 0, overdue: 0 },
    d31_90: { loans: 0, overdue: 0 }, d90p: { loans: 0, overdue: 0 },
  };
  for (const r of out) {
    const b = aging[bucketOf(r.days_overdue)];
    b.loans += 1; b.overdue = r2(b.overdue + r.overdue);
  }
  const sum = (k) => r2(out.reduce((s, r) => s + r[k], 0));

  res.json({
    as_of: await today(),
    rows: out,
    aging,
    totals: {
      loans: out.length, overdue_loans: out.filter((r) => r.overdue > 0.001).length,
      principal: sum('principal'), total_payable: sum('total_payable'), paid: sum('paid'),
      outstanding: sum('outstanding'), principal_outstanding: sum('principal_outstanding'),
      due_now: sum('due_now'), overdue: sum('overdue'),
    },
  });
});
/* ------------------------- fully paid loans (monthly) ------------------------- */

router.get('/loans-paid', async (req, res) => {
  const month = String(req.query.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ message: 'Select a month' });

  const from = `${month}-01`;
  const to = dayjs(from).endOf('month').format('YYYY-MM-DD');
  const where = ["l.status='closed'", 'x.paid_on BETWEEN ? AND ?'], params = [from, to];
  if (req.query.product_id) { where.push('l.product_id=?'); params.push(Number(req.query.product_id)); }

  const [rows] = await pool.query(
    `SELECT l.id, l.loan_no, l.principal, l.last_installment, x.paid_on,
            g.code AS group_code, g.name AS group_name, a.member_no,
            c.name, c.client_code, p.name AS product_name
     FROM loans l
     JOIN (SELECT loan_id, MAX(pay_date) AS paid_on FROM loan_payments
           WHERE is_void=0 GROUP BY loan_id) x ON x.loan_id = l.id
     JOIN client_accounts a ON a.id = l.client_account_id
     JOIN clients c ON c.id = a.client_id
     JOIN products p ON p.id = l.product_id
     JOIN \`groups\` g ON g.id = l.group_id
     WHERE ${where.join(' AND ')}
     ORDER BY g.code, CAST(a.member_no AS UNSIGNED), x.paid_on`, params);

  res.json({
    from, to, rows,
    total_loans: rows.length,
    total_amount: Math.round(rows.reduce((s, r) => s + Number(r.principal), 0) * 100) / 100,
  });
});
export default router;