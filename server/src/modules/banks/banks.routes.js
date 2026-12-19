import { Router } from 'express';
import { z } from 'zod';
import dayjs from 'dayjs';
import { pool } from '../../config/db.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import { postJournal, CASH } from '../../services/postingService.js';
import {
  balanceCents, nextNo, createAccount, reverseJournal, assertNoOverdraw,
} from '../../services/financeService.js';

const router = Router();
router.use(requireAuth, requireRole('admin', 'manager', 'accounts'));
const canEdit = requireRole('admin', 'manager');

router.param('id', (req, res, next, value) => (/^\d+$/.test(value) ? next() : next('route')));

const OPENING_EQUITY = '3002';
const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = (res, parsed) => res.status(400).json({ message: parsed.error.issues[0]?.message || 'Invalid data' });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date');
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const today = async () => (await pool.query('SELECT CURDATE() AS d'))[0][0].d;

/* ------------------------------ bank accounts ------------------------------ */

const bankSchema = z.object({
  bank_name: z.string().trim().min(2, 'Enter the bank name').max(100),
  branch: z.string().trim().max(100).nullish(),
  account_name: z.string().trim().max(100).nullish(),
  account_no: z.string().trim().min(3, 'Enter the account number').max(40),
  account_type: z.enum(['current', 'savings', 'fdr', 'other']),
  opening_balance: z.number().min(0).max(999999999).default(0),
  opening_date: dateStr,
});
const bankUpdateSchema = z.object({
  bank_name: bankSchema.shape.bank_name,
  branch: bankSchema.shape.branch,
  account_name: bankSchema.shape.account_name,
  account_type: bankSchema.shape.account_type,
  is_active: z.boolean(),
});

router.get('/', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT b.*, a.code AS gl_code,
            COALESCE((SELECT SUM(l.debit - l.credit) FROM journal_lines l WHERE l.account_id=b.account_id),0) AS balance
     FROM bank_accounts b JOIN accounts a ON a.id=b.account_id
     ORDER BY b.is_active DESC, b.bank_name, b.account_no`);
  const [acc] = await pool.query("SELECT id FROM accounts WHERE code=?", [CASH]);
  const cash = acc[0] ? (await balanceCents(pool, acc[0].id)) / 100 : 0;
  res.json({
    cash_balance: cash,
    banks: rows.map((r) => ({ ...r, is_active: !!r.is_active, balance: round2(r.balance) })),
  });
});

router.post('/', canEdit, async (req, res) => {
  const parsed = bankSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  if (d.opening_date > (await today())) return res.status(400).json({ message: 'Date cannot be in the future' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const gl = await createAccount(conn, {
      start: 1010, end: 1099, type: 'asset', name: `Bank: ${d.bank_name} (${d.account_no})`,
    });
    const [r] = await conn.query(
      `INSERT INTO bank_accounts (bank_name, branch, account_name, account_no, account_type,
                                  opening_balance, opening_date, account_id, created_by)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [d.bank_name, d.branch || null, d.account_name || null, d.account_no, d.account_type,
       d.opening_balance, d.opening_date, gl.id, req.user.id]);
    if (d.opening_balance > 0) {
      await postJournal(conn, {
        date: d.opening_date, description: `Opening balance: ${d.bank_name} (${d.account_no})`,
        source: 'bank_opening', sourceId: r.insertId, userId: req.user.id,
        lines: [{ code: gl.code, debit: d.opening_balance }, { code: OPENING_EQUITY, credit: d.opening_balance }],
      });
    }
    await conn.commit();
    await audit(req.user.id, 'bank.create', 'bank_account', r.insertId, { account_no: d.account_no });
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'This account number already exists' });
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

// The account number and the opening balance cannot change after creation
router.put('/:id', canEdit, async (req, res) => {
  const id = Number(req.params.id);
  const parsed = bankUpdateSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;

  const [b] = await pool.query('SELECT * FROM bank_accounts WHERE id=?', [id]);
  if (!b[0]) return res.status(404).json({ message: 'Bank account not found' });
  if (!d.is_active && b[0].is_active && (await balanceCents(pool, b[0].account_id)) !== 0)
    return res.status(400).json({ message: 'Move the remaining balance out before deactivating this account' });

  await pool.query(
    'UPDATE bank_accounts SET bank_name=?, branch=?, account_name=?, account_type=?, is_active=? WHERE id=?',
    [d.bank_name, d.branch || null, d.account_name || null, d.account_type, d.is_active ? 1 : 0, id]);
  await audit(req.user.id, 'bank.update', 'bank_account', id);
  res.json({ message: 'Saved' });
});

/* ------------------------------- bank book ------------------------------- */

router.get('/:id/ledger', async (req, res) => {
  const id = Number(req.params.id);
  const [b] = await pool.query('SELECT * FROM bank_accounts WHERE id=?', [id]);
  const bank = b[0];
  if (!bank) return res.status(404).json({ message: 'Bank account not found' });

  const to = req.query.to ? String(req.query.to) : await today();
  const from = req.query.from ? String(req.query.from) : dayjs(to).subtract(29, 'day').format('YYYY-MM-DD');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    return res.status(400).json({ message: 'Enter valid dates' });

  const [[ob]] = await pool.query(
    `SELECT COALESCE(ROUND(SUM(l.debit - l.credit)*100),0) AS v
     FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id
     WHERE l.account_id=? AND e.entry_date<?`, [bank.account_id, from]);
  const [lines] = await pool.query(
    `SELECT e.entry_date, e.description, l.debit, l.credit
     FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id
     WHERE l.account_id=? AND e.entry_date BETWEEN ? AND ?
     ORDER BY e.entry_date, e.id, l.id`, [bank.account_id, from, to]);

  let run = Number(ob.v);
  const rows = lines.map((l) => {
    run += Math.round(l.debit * 100) - Math.round(l.credit * 100);
    return { date: l.entry_date, description: l.description, debit: l.debit, credit: l.credit, balance: run / 100 };
  });
  res.json({ bank, from, to, opening: Number(ob.v) / 100, rows, closing: run / 100 });
});

/* -------------------------- deposit, withdraw, transfer -------------------------- */

const txnSchema = z.object({
  kind: z.enum(['deposit', 'withdraw', 'transfer']),
  bank_account_id: z.number().int().positive('Select the bank account'),
  to_bank_account_id: z.number().int().positive().nullish(),
  amount: z.number().positive('Enter the amount').max(999999999),
  txn_date: dateStr,
  reference: z.string().trim().max(60).nullish(),
  note: z.string().trim().max(255).nullish(),
});

router.post('/transactions', async (req, res) => {
  const parsed = txnSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  d.amount = round2(d.amount);
  if (d.txn_date > (await today())) return res.status(400).json({ message: 'Date cannot be in the future' });
  if (d.kind === 'transfer') {
    if (!d.to_bank_account_id) return res.status(400).json({ message: 'Select the receiving bank account' });
    if (d.to_bank_account_id === d.bank_account_id)
      return res.status(400).json({ message: 'Choose two different bank accounts' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const ids = [d.bank_account_id, d.kind === 'transfer' ? d.to_bank_account_id : null].filter(Boolean).sort((a, b) => a - b);
    const [banks] = await conn.query(
      `SELECT b.*, a.code AS gl FROM bank_accounts b JOIN accounts a ON a.id=b.account_id
       WHERE b.id IN (?) ORDER BY b.id FOR UPDATE OF b`, [ids]);
    const by = new Map(banks.map((b) => [b.id, b]));
    for (const id of ids) {
      const bank = by.get(id);
      if (!bank || !bank.is_active) throw fail(400, 'Select an active bank account');
      if (d.txn_date < bank.opening_date) throw fail(400, `${bank.bank_name}: the date is before the account opening date`);
    }
    const from = by.get(d.bank_account_id);
    const to = d.kind === 'transfer' ? by.get(d.to_bank_account_id) : null;

    const lines = d.kind === 'deposit'
      ? [{ code: from.gl, debit: d.amount }, { code: CASH, credit: d.amount }]
      : d.kind === 'withdraw'
        ? [{ code: CASH, debit: d.amount }, { code: from.gl, credit: d.amount }]
        : [{ code: to.gl, debit: d.amount }, { code: from.gl, credit: d.amount }];

    const no = await nextNo(conn, 'btxn', 'B');
    const [r] = await conn.query(
      `INSERT INTO bank_transactions (txn_no, txn_date, kind, bank_account_id, to_bank_account_id, amount,
                                      reference, note, created_by)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [no, d.txn_date, d.kind, d.bank_account_id, to?.id ?? null, d.amount,
       d.reference || null, d.note || null, req.user.id]);
    const label = { deposit: 'Bank deposit', withdraw: 'Bank withdrawal', transfer: 'Bank transfer' }[d.kind];
    const journalId = await postJournal(conn, {
      date: d.txn_date, description: `${label} ${no}`, source: 'bank_txn', sourceId: r.insertId,
      userId: req.user.id, lines,
    });
    await conn.query('UPDATE bank_transactions SET journal_id=? WHERE id=?', [journalId, r.insertId]);
    await assertNoOverdraw(conn, lines.map((l) => l.code));

    await conn.commit();
    await audit(req.user.id, 'bank_txn.create', 'bank_transaction', r.insertId, { no, kind: d.kind, amount: d.amount });
    res.status(201).json({ id: r.insertId, txn_no: no });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

router.get('/transactions', async (req, res) => {
  const { from, to, bank_id, kind, status } = req.query;
  const where = [], params = [];
  if (from) { where.push('t.txn_date>=?'); params.push(from); }
  if (to) { where.push('t.txn_date<=?'); params.push(to); }
  if (bank_id) { where.push('(t.bank_account_id=? OR t.to_bank_account_id=?)'); params.push(Number(bank_id), Number(bank_id)); }
  if (['deposit', 'withdraw', 'transfer'].includes(kind)) { where.push('t.kind=?'); params.push(kind); }
  if (['posted', 'cancelled'].includes(status)) { where.push('t.status=?'); params.push(status); }

  const [rows] = await pool.query(
    `SELECT t.*, b.bank_name, b.account_no, tb.bank_name AS to_bank_name, tb.account_no AS to_account_no,
            u.name AS entered_by
     FROM bank_transactions t
     JOIN bank_accounts b ON b.id=t.bank_account_id
     LEFT JOIN bank_accounts tb ON tb.id=t.to_bank_account_id
     LEFT JOIN users u ON u.id=t.created_by
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY t.txn_date DESC, t.id DESC LIMIT 500`, params);
  res.json(rows);
});

router.post('/transactions/:id/cancel', canEdit, async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ reason: z.string().trim().min(3, 'Enter the reason').max(255) }).safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [t] = await conn.query('SELECT * FROM bank_transactions WHERE id=? FOR UPDATE', [id]);
    const txn = t[0];
    if (!txn) throw fail(404, 'Transaction not found');
    if (txn.status !== 'posted') throw fail(400, 'This transaction is already cancelled');

    const codes = await reverseJournal(conn, {
      journalId: txn.journal_id, description: `Cancel ${txn.txn_no}: ${parsed.data.reason}`,
      source: 'bank_txn_cancel', sourceId: id, userId: req.user.id,
    });
    await assertNoOverdraw(conn, codes);
    await conn.query(
      "UPDATE bank_transactions SET status='cancelled', cancelled_by=?, cancelled_at=NOW(), cancel_reason=? WHERE id=?",
      [req.user.id, parsed.data.reason, id]);

    await conn.commit();
    await audit(req.user.id, 'bank_txn.cancel', 'bank_transaction', id, { reason: parsed.data.reason });
    res.json({ message: 'Cancelled' });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});
/* ---------------------------- opening cash balance ---------------------------- */

router.get('/opening-cash', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT o.*, u.name AS entered_by FROM cash_opening o LEFT JOIN users u ON u.id=o.created_by
     WHERE o.status='posted' ORDER BY o.id DESC LIMIT 1`);
  const [acc] = await pool.query('SELECT id FROM accounts WHERE code=?', [CASH]);
  res.json({
    current: rows[0] || null,
    cash_balance: acc[0] ? (await balanceCents(pool, acc[0].id)) / 100 : 0,
  });
});

router.post('/opening-cash', canEdit, async (req, res) => {
  const parsed = z.object({
    entry_date: dateStr,
    amount: z.number().positive('Enter the amount').max(999999999),
    note: z.string().trim().max(255).nullish(),
  }).safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  d.amount = round2(d.amount);
  if (d.entry_date > (await today())) return res.status(400).json({ message: 'Date cannot be in the future' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("SELECT id FROM counters WHERE name='client' FOR UPDATE");   // serialises double clicks
    const [ex] = await conn.query("SELECT id FROM cash_opening WHERE status='posted' LIMIT 1");
    if (ex[0]) throw fail(400, 'An opening cash balance already exists. Cancel it first to enter a new one.');

    const [r] = await conn.query(
      'INSERT INTO cash_opening (entry_date, amount, note, created_by) VALUES (?,?,?,?)',
      [d.entry_date, d.amount, d.note || null, req.user.id]);
    const journalId = await postJournal(conn, {
      date: d.entry_date, description: 'Opening cash balance', source: 'cash_opening',
      sourceId: r.insertId, userId: req.user.id,
      lines: [{ code: CASH, debit: d.amount }, { code: OPENING_EQUITY, credit: d.amount }],
    });
    await conn.query('UPDATE cash_opening SET journal_id=? WHERE id=?', [journalId, r.insertId]);
    await conn.commit();
    await audit(req.user.id, 'cash_opening.create', 'cash_opening', r.insertId, { amount: d.amount });
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

router.post('/opening-cash/:id/cancel', canEdit, async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ reason: z.string().trim().min(3, 'Enter the reason').max(255) }).safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [o] = await conn.query('SELECT * FROM cash_opening WHERE id=? FOR UPDATE', [id]);
    if (!o[0]) throw fail(404, 'Record not found');
    if (o[0].status !== 'posted') throw fail(400, 'This entry is already cancelled');

    await reverseJournal(conn, {
      journalId: o[0].journal_id, description: `Cancel opening cash: ${parsed.data.reason}`,
      source: 'cash_opening_cancel', sourceId: id, userId: req.user.id,
    });
    const [acc] = await conn.query('SELECT id FROM accounts WHERE code=?', [CASH]);
    if ((await balanceCents(conn, acc[0].id)) < 0)
      throw fail(400, 'Cash would become negative. Other cash payments depend on this opening balance.');

    await conn.query(
      "UPDATE cash_opening SET status='cancelled', cancelled_by=?, cancelled_at=NOW(), cancel_reason=? WHERE id=?",
      [req.user.id, parsed.data.reason, id]);
    await conn.commit();
    await audit(req.user.id, 'cash_opening.cancel', 'cash_opening', id, { reason: parsed.data.reason });
    res.json({ message: 'Cancelled' });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

export default router;