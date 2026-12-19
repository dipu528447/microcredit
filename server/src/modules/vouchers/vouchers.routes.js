import { Router } from 'express';
import { z } from 'zod';
import dayjs from 'dayjs';
import { pool } from '../../config/db.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import {
  postJournal, CASH, SAVINGS_ACCOUNT, LOANS_RECEIVABLE, INTEREST_INCOME,
} from '../../services/postingService.js';
import { isWorkingDay } from '../../services/loanCalc.js';

const router = Router();
router.use(requireAuth);

const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = (res, parsed) =>
  res.status(400).json({ message: parsed.error.issues[0]?.message || 'Invalid data' });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date');
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const cents = (n) => Math.round(Number(n) * 100);
const today = async () => (await pool.query('SELECT CURDATE() AS d'))[0][0].d;

async function nextVoucherNo(conn) {
  await conn.query("INSERT INTO counters (name, value) VALUES ('voucher', 0) ON DUPLICATE KEY UPDATE name=name");
  const [r] = await conn.query("SELECT value FROM counters WHERE name='voucher' FOR UPDATE");
  const n = r[0].value + 1;
  await conn.query("UPDATE counters SET value=? WHERE name='voucher'", [n]);
  return 'V' + String(n).padStart(7, '0');
}

// How many DPS installments should have been paid by this date.
// Daily DPS skips Fridays and holidays.
function dueCount(collection, openedOn, onDate, total, holidays) {
  const a = dayjs(openedOn), b = dayjs(onDate);
  let n;
  if (collection === 'daily') {
    n = 0;
    for (let d = a; !d.isAfter(b, 'day'); d = d.add(1, 'day')) {
      if (isWorkingDay(d, holidays)) n++;
    }
  } else if (collection === 'weekly') n = Math.floor(b.diff(a, 'day') / 7) + 1;
  else if (collection === 'monthly') n = b.diff(a, 'month') + 1;
  else n = 1;
  return Math.max(0, Math.min(n, total ?? n));
}

async function resolveScope(user, productId, groupId) {
  const [p] = await pool.query('SELECT * FROM products WHERE id=? AND is_active=1', [productId]);
  const product = p[0];
  if (!product) throw fail(400, 'Select an active product');

  let gid = null;
  if (product.requires_group) {
    if (!groupId) throw fail(400, 'Select a group');
    const [g] = await pool.query('SELECT * FROM `groups` WHERE id=? AND product_id=?', [groupId, product.id]);
    if (!g[0]) throw fail(400, 'This group does not belong to the product');
    if (user.role === 'supervisor' && g[0].field_officer_id !== user.id)
      throw fail(403, 'This group is not assigned to you');
    gid = g[0].id;
  }
  return { product, groupId: gid };
}

// The collection sheet. The same function is used when saving, so browser figures are never trusted.
async function loadSheet(db, user, product, groupId, date, accountIds = null) {
  const params = [date, date, product.id, date];
  let extra = '';
  if (groupId) { extra += ' AND a.group_id=?'; params.push(groupId); }
  else if (user.role === 'supervisor') { extra += ' AND c.created_by=?'; params.push(user.id); }
  if (accountIds) { extra += ' AND a.id IN (?)'; params.push(accountIds); }

  const [rows] = await db.query(
    `SELECT a.id AS account_id, a.member_no, a.deposit_amount, a.total_installments, a.opened_on,
            a.savings_balance, a.mandatory_balance, a.additional_balance, c.client_code, c.name,
            (SELECT COALESCE(SUM(t.amount),0) FROM savings_transactions t
              WHERE t.client_account_id=a.id AND t.type='deposit' AND t.savings_type='mandatory'
                AND t.is_void=0 AND t.tx_date=?) AS collected_today,
            (SELECT COALESCE(SUM(t.amount),0) FROM savings_transactions t
              WHERE t.client_account_id=a.id AND t.type='deposit' AND t.savings_type='mandatory'
                AND t.is_void=0 AND t.tx_date<?) AS paid_before
     FROM client_accounts a
     JOIN clients c ON c.id=a.client_id
     WHERE a.product_id=? AND a.status='active' AND a.opened_on<=? ${extra}
     ORDER BY CAST(a.member_no AS UNSIGNED), c.client_code`, params);

  const loans = new Map();
  if (product.product_type === 'general' && rows.length) {
    const [ls] = await db.query(
      `SELECT l.id AS loan_id, l.loan_no, l.client_account_id, l.regular_installment,
              SUM(s.amount_due - s.principal_paid - s.interest_paid) AS outstanding,
              SUM(CASE WHEN s.due_date<=? THEN s.amount_due - s.principal_paid - s.interest_paid ELSE 0 END) AS due,
              SUM(CASE WHEN s.due_date<? THEN s.amount_due - s.principal_paid - s.interest_paid ELSE 0 END) AS arrears,
              (SELECT COALESCE(SUM(p.amount),0) FROM loan_payments p
                WHERE p.loan_id=l.id AND p.is_void=0 AND p.pay_date=?) AS paid_today
       FROM loans l JOIN loan_schedule s ON s.loan_id=l.id
       WHERE l.status='active' AND l.disbursed_on<=? AND l.client_account_id IN (?)
       GROUP BY l.id`,
      [date, date, date, date, rows.map((r) => r.account_id)]);
    for (const l of ls) {
      const outstanding = round2(l.outstanding);
      loans.set(l.client_account_id, {
        loan_id: l.loan_id, loan_no: l.loan_no,
        installment: Number(l.regular_installment),
        outstanding,
        arrears: round2(l.arrears),
        payable: round2(Math.min(l.due, outstanding)),
        paid_today: Number(l.paid_today),
      });
    }
  }

  let holidays = new Set();
  if (product.product_type === 'dps' && product.collection_type === 'daily') {
    const [h] = await db.query('SELECT holiday_date FROM holidays WHERE holiday_date<=?', [date]);
    holidays = new Set(h.map((x) => x.holiday_date));
  }
  const dueCache = new Map();

  const out = [];
  for (const r of rows) {
    const collectedToday = Number(r.collected_today);
    const paidBefore = Number(r.paid_before);
    let demand, payable, arrears = 0, remaining = null;

    if (product.product_type === 'general') {
      demand = Number(product.min_savings);
      payable = demand;
    } else {
      demand = Number(r.deposit_amount);
      remaining = round2(demand * r.total_installments - paidBefore);
      if (product.product_type === 'fdr') {
        payable = remaining;
      } else {
        const key = `${r.opened_on}|${r.total_installments}`;
        if (!dueCache.has(key))
          dueCache.set(key, dueCount(product.collection_type, r.opened_on, date, r.total_installments, holidays));
        const due = dueCache.get(key);
        payable = Math.max(0, round2(Math.min(due * demand - paidBefore, remaining)));
        arrears = Math.max(0, round2(payable - demand));
      }
      if (remaining <= 0 && collectedToday === 0) continue;
    }

    out.push({
      account_id: r.account_id, client_code: r.client_code, name: r.name, member_no: r.member_no,
      savings_balance: Number(r.savings_balance),
      mandatory_balance: Number(r.mandatory_balance),
      additional_balance: Number(r.additional_balance),
      demand, arrears, payable, remaining,
      collected_today: collectedToday,
      loan: loans.get(r.account_id) || null,
    });
  }
  return out;
}

/* ------------------------------ sheet ------------------------------ */

router.get('/sheet', async (req, res) => {
  const productId = Number(req.query.product_id);
  const groupId = req.query.group_id ? Number(req.query.group_id) : null;
  const date = String(req.query.date || '');
  if (!productId || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return res.status(400).json({ message: 'Select a product and a date' });
  if (date > (await today())) return res.status(400).json({ message: 'Date cannot be in the future' });

  const scope = await resolveScope(req.user, productId, groupId);
  const rows = await loadSheet(pool, req.user, scope.product, scope.groupId, date);
  res.json({ rows });
});

/* ------------------------------ save ------------------------------ */

const money = z.number().min(0).max(99999999).default(0);
const voucherSchema = z.object({
  product_id: z.number().int().positive('Select a product'),
  group_id: z.number().int().positive().nullish(),
  voucher_date: dateStr,
  note: z.string().trim().max(255).nullish(),
  lines: z.array(z.object({
    account_id: z.number().int().positive(),
    savings: money,        // mandatory savings
    additional: money,     // additional savings
    loan: money,
  })).min(1, 'Enter at least one amount').max(500),
});

// /* ------------------------- collected summary ------------------------- */

// router.get('/collection-summary', async (req, res) => {
//   const from = String(req.query.from || ''), to = String(req.query.to || '');
//   if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
//     return res.status(400).json({ message: 'Select the period' });
//   if (from > to) return res.status(400).json({ message: 'The start date is after the end date' });
//   if (dayjs(to).diff(dayjs(from), 'day') > 400)
//     return res.status(400).json({ message: 'Choose a period of up to 13 months' });

//   const where = ["v.status='posted'", 'v.voucher_date BETWEEN ? AND ?'], params = [from, to];
//   if (req.query.product_id) { where.push('v.product_id=?'); params.push(Number(req.query.product_id)); }
//   if (req.user.role === 'supervisor') { where.push('v.created_by=?'); params.push(req.user.id); }

//   const [rows] = await pool.query(
//     `SELECT v.voucher_date, p.name AS product_name, g.code AS group_code, g.name AS group_name,
//             COUNT(*) AS vouchers, SUM(v.member_count) AS members,
//             SUM(v.savings_total - v.additional_total) AS mandatory,
//             SUM(v.additional_total) AS additional, SUM(v.loan_total) AS loan, SUM(v.total) AS total
//      FROM vouchers v
//      JOIN products p ON p.id=v.product_id
//      LEFT JOIN \`groups\` g ON g.id=v.group_id
//      WHERE ${where.join(' AND ')}
//      GROUP BY v.voucher_date, v.product_id, v.group_id, p.name, g.code, g.name
//      ORDER BY v.voucher_date, p.name, g.code`, params);
//   res.json(rows);
// });

// router.post('/', async (req, res) => {
//   const parsed = voucherSchema.safeParse(req.body);
//   if (!parsed.success) return bad(res, parsed);
//   const d = parsed.data;
//   d.lines = d.lines
//     .map((l) => ({ ...l, savings: round2(l.savings), additional: round2(l.additional), loan: round2(l.loan) }))
//     .filter((l) => l.savings > 0 || l.additional > 0 || l.loan > 0);
//   if (d.lines.length === 0) return res.status(400).json({ message: 'Enter at least one amount' });

//   if (d.voucher_date > (await today()))
//     return res.status(400).json({ message: 'Date cannot be in the future' });
//   const ids = d.lines.map((l) => l.account_id);
//   if (new Set(ids).size !== ids.length)
//     return res.status(400).json({ message: 'A member appears twice in this voucher' });

//   const { product, groupId } = await resolveScope(req.user, d.product_id, d.group_id ?? null);

//   const conn = await pool.getConnection();
//   try {
//     await conn.beginTransaction();
//     await conn.query('SELECT id FROM client_accounts WHERE id IN (?) FOR UPDATE', [ids]);

//     const sheet = await loadSheet(conn, req.user, product, groupId, d.voucher_date, ids);
//     const byId = new Map(sheet.map((r) => [r.account_id, r]));

//     let mandC = 0, addC = 0, loanC = 0;
//     for (const l of d.lines) {
//       const row = byId.get(l.account_id);
//       if (!row) throw fail(400, 'A selected member is not in this list. Reload the sheet and try again.');
//       const label = `${row.client_code} ${row.name}`;

//       if (l.savings > 0) {
//         if (row.collected_today > 0) throw fail(400, `${label} already has a mandatory savings collection on this date`);
//         if (product.product_type === 'dps' && l.savings > row.remaining)
//           throw fail(400, `${label}: only ${row.remaining} is left to complete this DPS`);
//         if (product.product_type === 'fdr' && cents(l.savings) !== cents(row.remaining))
//           throw fail(400, `${label}: the FDR deposit must be exactly ${row.remaining}`);
//       }
//       if (l.additional > 0 && product.product_type !== 'general')
//         throw fail(400, `${label}: additional savings are only for general products`);
//       if (l.loan > 0) {
//         if (!row.loan) throw fail(400, `${label} has no active loan`);
//         if (row.loan.paid_today > 0) throw fail(400, `${label} already has a loan payment on this date`);
//         if (cents(l.loan) > cents(row.loan.outstanding))
//           throw fail(400, `${label}: the loan balance is only ${row.loan.outstanding}`);
//       }
//       mandC += cents(l.savings); addC += cents(l.additional); loanC += cents(l.loan);
//     }
//     const savingsC = mandC + addC;

//     const voucherNo = await nextVoucherNo(conn);
//     const [v] = await conn.query(
//       `INSERT INTO vouchers (voucher_no, voucher_date, product_id, group_id, total, savings_total, additional_total,
//                              loan_total, member_count, note, created_by)
//        VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
//       [voucherNo, d.voucher_date, product.id, groupId, (savingsC + loanC) / 100, savingsC / 100, addC / 100,
//        loanC / 100, d.lines.length, d.note || null, req.user.id]);

//     // savings, one transaction per type
//     const tx = [];
//     for (const l of d.lines) {
//       if (l.savings > 0) tx.push([l.account_id, v.insertId, d.voucher_date, 'deposit', 'mandatory', l.savings, req.user.id]);
//       if (l.additional > 0) tx.push([l.account_id, v.insertId, d.voucher_date, 'deposit', 'additional', l.additional, req.user.id]);
//     }
//     if (tx.length) {
//       await conn.query(
//         `INSERT INTO savings_transactions (client_account_id, voucher_id, tx_date, type, savings_type, amount, created_by)
//          VALUES ?`, [tx]);
//       for (const l of d.lines.filter((x) => x.savings > 0 || x.additional > 0)) {
//         await conn.query(
//           `UPDATE client_accounts SET savings_balance = savings_balance + ?,
//                   mandatory_balance = mandatory_balance + ?, additional_balance = additional_balance + ? WHERE id=?`,
//           [round2(l.savings + l.additional), l.savings, l.additional, l.account_id]);
//       }
//     }

//     // loan installments: oldest installment first, interest before principal
//     let principalC = 0, interestC = 0;
//     for (const l of d.lines.filter((x) => x.loan > 0)) {
//       const loan = byId.get(l.account_id).loan;
//       const [sch] = await conn.query(
//         `SELECT * FROM loan_schedule
//          WHERE loan_id=? AND (amount_due - principal_paid - interest_paid) > 0
//          ORDER BY installment_no FOR UPDATE`, [loan.loan_id]);

//       let left = cents(l.loan), pSum = 0, iSum = 0;
//       const allocs = [];
//       for (const s of sch) {
//         if (left <= 0) break;
//         const rem = cents(s.amount_due) - cents(s.principal_paid) - cents(s.interest_paid);
//         const intRem = cents(s.interest_due) - cents(s.interest_paid);
//         const take = Math.min(rem, left);
//         const i = Math.min(take, intRem);
//         const p = take - i;
//         await conn.query(
//           'UPDATE loan_schedule SET principal_paid = principal_paid + ?, interest_paid = interest_paid + ? WHERE id=?',
//           [p / 100, i / 100, s.id]);
//         allocs.push([v.insertId, loan.loan_id, s.id, p / 100, i / 100]);
//         pSum += p; iSum += i; left -= take;
//       }
//       if (left > 0) throw fail(400, 'The loan payment is more than the loan balance');

//       await conn.query(
//         `INSERT INTO loan_payments (voucher_id, loan_id, client_account_id, pay_date, amount, principal, interest)
//          VALUES (?,?,?,?,?,?,?)`,
//         [v.insertId, loan.loan_id, l.account_id, d.voucher_date, l.loan, pSum / 100, iSum / 100]);
//       await conn.query(
//         'INSERT INTO loan_payment_allocations (voucher_id, loan_id, schedule_id, principal, interest) VALUES ?', [allocs]);

//       const [open] = await conn.query(
//         `SELECT COUNT(*) AS n FROM loan_schedule
//          WHERE loan_id=? AND (amount_due - principal_paid - interest_paid) > 0.001`, [loan.loan_id]);
//       if (open[0].n === 0) await conn.query("UPDATE loans SET status='closed' WHERE id=?", [loan.loan_id]);

//       principalC += pSum; interestC += iSum;
//     }

//     const lines = [{ code: CASH, debit: (savingsC + loanC) / 100 }];
//     if (savingsC) lines.push({ code: SAVINGS_ACCOUNT[product.product_type], credit: savingsC / 100 });
//     if (principalC) lines.push({ code: LOANS_RECEIVABLE, credit: principalC / 100 });
//     if (interestC) lines.push({ code: INTEREST_INCOME, credit: interestC / 100 });

//     const journalId = await postJournal(conn, {
//       date: d.voucher_date, description: `Collection ${voucherNo} (${product.code})`,
//       source: 'voucher', sourceId: v.insertId, userId: req.user.id, lines,
//     });
//     await conn.query('UPDATE vouchers SET journal_id=? WHERE id=?', [journalId, v.insertId]);

//     await conn.commit();
//     await audit(req.user.id, 'voucher.create', 'voucher', v.insertId,
//       { voucher_no: voucherNo, mandatory: mandC / 100, additional: addC / 100, loan: loanC / 100, members: d.lines.length });
//     res.status(201).json({
//       id: v.insertId, voucher_no: voucherNo, total: (savingsC + loanC) / 100,
//       savings: savingsC / 100, mandatory: mandC / 100, additional: addC / 100, loan: loanC / 100,
//     });
//   } catch (e) {
//     await conn.rollback();
//     throw e;
//   } finally {
//     conn.release();
//   }
// });
/* ------------------------- collected summary (with fees) ------------------------- */

const FEE_KEYS = ['admission', 'passbook', 'share', 'loan_application', 'risk_fund', 'dropout'];

router.get('/collection-summary', async (req, res) => {
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    return res.status(400).json({ message: 'Select the period' });
  if (from > to) return res.status(400).json({ message: 'The start date is after the end date' });
  if (dayjs(to).diff(dayjs(from), 'day') > 400)
    return res.status(400).json({ message: 'Choose a period of up to 13 months' });

  const vWhere = ["v.status='posted'", 'v.voucher_date BETWEEN ? AND ?'], vParams = [from, to];
  const fWhere = ['fc.is_void=0', 'fc.charge_date BETWEEN ? AND ?'], fParams = [from, to];
  if (req.query.product_id) {
    vWhere.push('v.product_id=?'); vParams.push(Number(req.query.product_id));
    fWhere.push('a.product_id=?'); fParams.push(Number(req.query.product_id));
  }
  if (req.user.role === 'supervisor') {
    vWhere.push('v.created_by=?'); vParams.push(req.user.id);
    fWhere.push('fc.created_by=?'); fParams.push(req.user.id);
  }

  const [vrows] = await pool.query(
    `SELECT v.voucher_date AS d, v.product_id, v.group_id, p.name AS product_name,
            g.code AS group_code, g.name AS group_name,
            COUNT(*) AS vouchers,
            SUM(v.savings_total - v.additional_total) AS mandatory,
            SUM(v.additional_total) AS additional, SUM(v.loan_total) AS loan, SUM(v.total) AS total
     FROM vouchers v
     JOIN products p ON p.id=v.product_id
     LEFT JOIN \`groups\` g ON g.id=v.group_id
     WHERE ${vWhere.join(' AND ')}
     GROUP BY v.voucher_date, v.product_id, v.group_id, p.name, g.code, g.name`, vParams);

  const [frows] = await pool.query(
    `SELECT fc.charge_date AS d, a.product_id, a.group_id, p.name AS product_name,
            g.code AS group_code, g.name AS group_name, fc.fee_type, SUM(fc.amount) AS amount
     FROM fee_charges fc
     JOIN client_accounts a ON a.id=fc.client_account_id
     JOIN products p ON p.id=a.product_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE ${fWhere.join(' AND ')}
     GROUP BY fc.charge_date, a.product_id, a.group_id, p.name, g.code, g.name, fc.fee_type`, fParams);

  const map = new Map();
  const get = (r) => {
    const key = `${r.d}|${r.product_id}|${r.group_id ?? 0}`;
    if (!map.has(key)) {
      map.set(key, {
        voucher_date: r.d, product_name: r.product_name, group_code: r.group_code, group_name: r.group_name,
        vouchers: 0, mandatory: 0, additional: 0, loan: 0, total: 0,
        admission: 0, passbook: 0, share: 0, loan_application: 0, risk_fund: 0, dropout: 0,
      });
    }
    return map.get(key);
  };
  for (const r of vrows) {
    const x = get(r);
    x.vouchers += Number(r.vouchers); x.mandatory += Number(r.mandatory);
    x.additional += Number(r.additional); x.loan += Number(r.loan); x.total += Number(r.total);
  }
  for (const r of frows) get(r)[r.fee_type] += Number(r.amount);

  const r2 = (n) => Math.round(n * 100) / 100;
  const out = [...map.values()].map((x) => {
    const cashFees = x.admission + x.passbook + x.share + x.loan_application + x.risk_fund;
    return {
      ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'number' ? r2(v) : v])),
      fees_cash: r2(cashFees),
      grand_total: r2(x.total + cashFees),
    };
  }).sort((a, b) =>
    a.voucher_date.localeCompare(b.voucher_date) ||
    a.product_name.localeCompare(b.product_name) ||
    String(a.group_code || '').localeCompare(String(b.group_code || '')));
  res.json(out);
});

/* ------------------------------ fee collections ------------------------------ */

router.get('/fees', async (req, res) => {
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    return res.status(400).json({ message: 'Select the period' });
  if (from > to) return res.status(400).json({ message: 'The start date is after the end date' });
  if (dayjs(to).diff(dayjs(from), 'day') > 400)
    return res.status(400).json({ message: 'Choose a period of up to 13 months' });

  const where = ['fc.is_void=0', 'fc.charge_date BETWEEN ? AND ?'], params = [from, to];
  if (req.query.product_id) { where.push('a.product_id=?'); params.push(Number(req.query.product_id)); }
  if (FEE_KEYS.includes(req.query.fee_type)) { where.push('fc.fee_type=?'); params.push(req.query.fee_type); }
  if (req.user.role === 'supervisor') { where.push('fc.created_by=?'); params.push(req.user.id); }

  const [rows] = await pool.query(
    `SELECT fc.id, fc.charge_date, fc.fee_type, fc.amount, fc.source,
            c.client_code, c.name, a.member_no, p.name AS product_name,
            g.code AS group_code, l.loan_no, u.name AS entered_by
     FROM fee_charges fc
     JOIN client_accounts a ON a.id=fc.client_account_id
     JOIN clients c ON c.id=a.client_id
     JOIN products p ON p.id=a.product_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     LEFT JOIN loans l ON l.id=fc.loan_id
     LEFT JOIN users u ON u.id=fc.created_by
     WHERE ${where.join(' AND ')}
     ORDER BY fc.charge_date DESC, fc.id DESC LIMIT 1000`, params);
  res.json(rows);
});
/* ------------------------------ list and detail ------------------------------ */

router.get('/', async (req, res) => {
  const { from, to, product_id, status } = req.query;
  const where = [], params = [];
  if (req.user.role === 'supervisor') { where.push('v.created_by=?'); params.push(req.user.id); }
  if (from) { where.push('v.voucher_date>=?'); params.push(from); }
  if (to) { where.push('v.voucher_date<=?'); params.push(to); }
  if (product_id) { where.push('v.product_id=?'); params.push(Number(product_id)); }
  if (['posted', 'cancelled'].includes(status)) { where.push('v.status=?'); params.push(status); }

  const [rows] = await pool.query(
    `SELECT v.*, p.name AS product_name, g.code AS group_code, g.name AS group_name, u.name AS entered_by
     FROM vouchers v
     JOIN products p ON p.id=v.product_id
     LEFT JOIN \`groups\` g ON g.id=v.group_id
     LEFT JOIN users u ON u.id=v.created_by
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY v.id DESC LIMIT 200`, params);
  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [v] = await pool.query(
    `SELECT v.*, p.name AS product_name, g.code AS group_code, g.name AS group_name
     FROM vouchers v JOIN products p ON p.id=v.product_id
     LEFT JOIN \`groups\` g ON g.id=v.group_id WHERE v.id=?`, [id]);
  const voucher = v[0];
  if (!voucher) return res.status(404).json({ message: 'Voucher not found' });
  if (req.user.role === 'supervisor' && voucher.created_by !== req.user.id)
    return res.status(403).json({ message: 'You cannot access this voucher' });

  const [lines] = await pool.query(
    `SELECT a.id AS account_id, a.member_no, c.client_code, c.name,
            (SELECT COALESCE(SUM(t.amount),0) FROM savings_transactions t
              WHERE t.voucher_id=? AND t.client_account_id=a.id AND t.savings_type='mandatory') AS mandatory,
            (SELECT COALESCE(SUM(t.amount),0) FROM savings_transactions t
              WHERE t.voucher_id=? AND t.client_account_id=a.id AND t.savings_type='additional') AS additional,
            (SELECT COALESCE(SUM(p.amount),0) FROM loan_payments p
              WHERE p.voucher_id=? AND p.client_account_id=a.id) AS loan
     FROM client_accounts a JOIN clients c ON c.id=a.client_id
     WHERE a.id IN (SELECT client_account_id FROM savings_transactions WHERE voucher_id=?
                    UNION SELECT client_account_id FROM loan_payments WHERE voucher_id=?)
     ORDER BY CAST(a.member_no AS UNSIGNED), c.client_code`, [id, id, id, id, id]);
  res.json({ voucher, lines });
});

/* ------------------------------ cancel ------------------------------ */

router.post('/:id/cancel', requireRole('admin', 'manager'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ reason: z.string().trim().min(3, 'Enter the reason').max(255) }).safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [v] = await conn.query(
      `SELECT v.*, p.product_type FROM vouchers v JOIN products p ON p.id=v.product_id
       WHERE v.id=? FOR UPDATE`, [id]);
    const voucher = v[0];
    if (!voucher) throw fail(404, 'Voucher not found');
    if (voucher.status !== 'posted') throw fail(400, 'This voucher is already cancelled');

    // savings: lock the accounts, then reverse each type
    await conn.query(
      `SELECT id FROM client_accounts
       WHERE id IN (SELECT client_account_id FROM savings_transactions WHERE voucher_id=?) FOR UPDATE`, [id]);
    const [lines] = await conn.query(
      `SELECT t.client_account_id, t.savings_type, SUM(t.amount) AS amount,
              a.mandatory_balance, a.additional_balance, c.name
       FROM savings_transactions t
       JOIN client_accounts a ON a.id=t.client_account_id
       JOIN clients c ON c.id=a.client_id
       WHERE t.voucher_id=? AND t.is_void=0
       GROUP BY t.client_account_id, t.savings_type, a.mandatory_balance, a.additional_balance, c.name`, [id]);
    for (const l of lines) {
      const have = l.savings_type === 'mandatory' ? l.mandatory_balance : l.additional_balance;
      if (cents(have) < cents(l.amount))
        throw fail(400, `${l.name} has already withdrawn this ${l.savings_type} savings, so the voucher cannot be cancelled`);
      const col = l.savings_type === 'mandatory' ? 'mandatory_balance' : 'additional_balance';
      await conn.query(
        `UPDATE client_accounts SET savings_balance = savings_balance - ?, ${col} = ${col} - ? WHERE id=?`,
        [l.amount, l.amount, l.client_account_id]);
    }
    await conn.query('UPDATE savings_transactions SET is_void=1 WHERE voucher_id=?', [id]);

    // loan installments
    const [allocs] = await conn.query('SELECT * FROM loan_payment_allocations WHERE voucher_id=? FOR UPDATE', [id]);
    let principalC = 0, interestC = 0;
    for (const a of allocs) {
      await conn.query(
        'UPDATE loan_schedule SET principal_paid = principal_paid - ?, interest_paid = interest_paid - ? WHERE id=?',
        [a.principal, a.interest, a.schedule_id]);
      principalC += cents(a.principal); interestC += cents(a.interest);
    }
    const loanIds = [...new Set(allocs.map((a) => a.loan_id))];
    if (loanIds.length)
      await conn.query("UPDATE loans SET status='active' WHERE id IN (?) AND status='closed'", [loanIds]);
    await conn.query('UPDATE loan_payments SET is_void=1 WHERE voucher_id=?', [id]);

    await conn.query(
      `UPDATE vouchers SET status='cancelled', cancelled_by=?, cancelled_at=NOW(), cancel_reason=? WHERE id=?`,
      [req.user.id, parsed.data.reason, id]);

    const savingsC = cents(voucher.savings_total);
    const jl = [{ code: CASH, credit: (savingsC + principalC + interestC) / 100 }];
    if (savingsC) jl.push({ code: SAVINGS_ACCOUNT[voucher.product_type], debit: savingsC / 100 });
    if (principalC) jl.push({ code: LOANS_RECEIVABLE, debit: principalC / 100 });
    if (interestC) jl.push({ code: INTEREST_INCOME, debit: interestC / 100 });
    await postJournal(conn, {
      date: voucher.voucher_date, description: `Cancel ${voucher.voucher_no}: ${parsed.data.reason}`,
      source: 'voucher_cancel', sourceId: id, userId: req.user.id, lines: jl,
    });

    await conn.commit();
    await audit(req.user.id, 'voucher.cancel', 'voucher', id, { reason: parsed.data.reason });
    res.json({ message: 'Voucher cancelled' });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
});

export default router;