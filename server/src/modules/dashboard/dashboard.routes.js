import { Router } from 'express';
import dayjs from 'dayjs';
import { pool } from '../../config/db.js';
import { requireAuth } from '../../middleware/auth.js';
import { CASH } from '../../services/postingService.js';

const router = Router();
router.use(requireAuth);

const num = (v) => Number(v || 0);
const r2 = (n) => Math.round(num(n) * 100) / 100;
const MONTH_START = "DATE_FORMAT(CURDATE(), '%Y-%m-01')";

router.get('/', async (req, res) => {
  const role = req.user.role;
  const isSup = role === 'supervisor';
  const canFinance = ['admin', 'manager', 'accounts'].includes(role);
  const uid = req.user.id;

  // scope for supervisors
  const accScope = isSup ? ' AND (g.field_officer_id=? OR (a.group_id IS NULL AND c.created_by=?))' : '';
  const accP = isSup ? [uid, uid] : [];
  const grpScope = isSup ? ' AND g.field_officer_id=?' : '';
  const grpP = isSup ? [uid] : [];
  const vScope = isSup ? ' AND v.created_by=?' : '';
  const vP = isSup ? [uid] : [];

  const [[{ d: today }]] = await pool.query('SELECT CURDATE() AS d');

  /* members and savings */
  const [byType] = await pool.query(
    `SELECT p.product_type, COUNT(*) AS accounts, COALESCE(SUM(a.savings_balance),0) AS balance
     FROM client_accounts a JOIN products p ON p.id=a.product_id JOIN clients c ON c.id=a.client_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE a.status='active' ${accScope} GROUP BY p.product_type`, accP);
  const [[mem]] = await pool.query(
    `SELECT COUNT(DISTINCT a.client_id) AS members
     FROM client_accounts a JOIN clients c ON c.id=a.client_id LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE a.status='active' ${accScope}`, accP);
  const [[adm]] = await pool.query(
    `SELECT COALESCE(SUM(a.opened_on = CURDATE()),0) AS today,
            COALESCE(SUM(a.opened_on >= ${MONTH_START}),0) AS month
     FROM client_accounts a JOIN clients c ON c.id=a.client_id LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE 1=1 ${accScope}`, accP);
  const [[mat]] = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(a.maturity_amount),0) AS amount
     FROM client_accounts a JOIN products p ON p.id=a.product_id JOIN clients c ON c.id=a.client_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE a.status='active' AND p.product_type<>'general'
       AND a.maturity_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 30 DAY) ${accScope}`, accP);

  /* collection */
  const [[col]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN v.voucher_date=CURDATE() THEN v.total END),0) AS today_total,
            COALESCE(SUM(CASE WHEN v.voucher_date=CURDATE() THEN v.savings_total END),0) AS today_savings,
            COALESCE(SUM(CASE WHEN v.voucher_date=CURDATE() THEN v.loan_total END),0) AS today_loan,
            COALESCE(SUM(CASE WHEN v.voucher_date=CURDATE() THEN 1 END),0) AS today_vouchers,
            COALESCE(SUM(v.total),0) AS month_total
     FROM vouchers v WHERE v.status='posted' AND v.voucher_date >= ${MONTH_START} ${vScope}`, vP);
  const [[fee]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN fc.charge_date=CURDATE() THEN fc.amount END),0) AS today,
            COALESCE(SUM(fc.amount),0) AS month
     FROM fee_charges fc
     WHERE fc.is_void=0 AND fc.fee_type<>'dropout' AND fc.charge_date >= ${MONTH_START}
       ${isSup ? 'AND fc.created_by=?' : ''}`, isSup ? [uid] : []);

  const [trendRows] = await pool.query(
    `SELECT v.voucher_date AS d, SUM(v.total) AS total
     FROM vouchers v
     WHERE v.status='posted' AND v.voucher_date >= DATE_SUB(CURDATE(), INTERVAL 13 DAY) ${vScope}
     GROUP BY v.voucher_date`, vP);
  const tmap = new Map(trendRows.map((r) => [r.d, num(r.total)]));
  const trend = Array.from({ length: 14 }, (_, i) => {
    const date = dayjs(today).subtract(13 - i, 'day').format('YYYY-MM-DD');
    return { date, total: r2(tmap.get(date)) };
  });

  /* loans */
  const loanBase = `
    FROM loans l
    JOIN (SELECT loan_id,
                 SUM(amount_due - principal_paid - interest_paid) AS outstanding,
                 SUM(principal_due - principal_paid) AS principal_outstanding,
                 SUM(CASE WHEN due_date < CURDATE() THEN amount_due - principal_paid - interest_paid ELSE 0 END) AS overdue
          FROM loan_schedule GROUP BY loan_id) x ON x.loan_id=l.id
    JOIN \`groups\` g ON g.id=l.group_id
    WHERE l.status='active' ${grpScope}`;
  const [[ln]] = await pool.query(
    `SELECT COUNT(*) AS loans, COALESCE(SUM(x.outstanding),0) AS outstanding,
            COALESCE(SUM(x.principal_outstanding),0) AS principal_outstanding,
            COALESCE(SUM(x.overdue),0) AS overdue,
            COALESCE(SUM(x.overdue > 0.001),0) AS overdue_loans ${loanBase}`, grpP);
  const [overdueGroups] = await pool.query(
    `SELECT g.id, g.code, g.name, COUNT(*) AS loans, SUM(x.overdue > 0.001) AS overdue_loans,
            SUM(x.overdue) AS overdue ${loanBase}
     GROUP BY g.id, g.code, g.name HAVING SUM(x.overdue) > 0.001
     ORDER BY overdue DESC LIMIT 5`, grpP);

  /* groups to collect from today */
  const [todayGroups] = await pool.query(
    `SELECT g.id, g.code, g.name, p.name AS product_name, p.collection_type, u.name AS supervisor_name,
            (SELECT COUNT(*) FROM client_accounts a WHERE a.group_id=g.id AND a.status='active') AS members,
            EXISTS(SELECT 1 FROM vouchers v WHERE v.group_id=g.id AND v.voucher_date=CURDATE() AND v.status='posted') AS collected
     FROM \`groups\` g
     JOIN products p ON p.id=g.product_id AND p.is_active=1
     LEFT JOIN users u ON u.id=g.field_officer_id
     WHERE g.is_active=1 ${grpScope}
       AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.holiday_date=CURDATE())
       AND ((p.collection_type='weekly' AND g.meeting_day = ELT(DAYOFWEEK(CURDATE()),'sun','mon','tue','wed','thu','fri','sat'))
         OR (p.collection_type='daily' AND DAYOFWEEK(CURDATE())<>6))
     HAVING members > 0
     ORDER BY collected, g.code`, grpP);

  /* latest vouchers */
  const [recent] = await pool.query(
    `SELECT v.id, v.voucher_no, v.voucher_date, v.total, p.name AS product_name, g.code AS group_code,
            u.name AS entered_by
     FROM vouchers v JOIN products p ON p.id=v.product_id
     LEFT JOIN \`groups\` g ON g.id=v.group_id LEFT JOIN users u ON u.id=v.created_by
     WHERE v.status='posted' ${vScope} ORDER BY v.id DESC LIMIT 6`, vP);

  /* finance (not for supervisors) */
  let finance = null;
  if (canFinance) {
    const [[cash]] = await pool.query(
      `SELECT COALESCE(SUM(l.debit - l.credit),0) AS v FROM journal_lines l
       JOIN accounts a ON a.id=l.account_id WHERE a.code=?`, [CASH]);
    const [[bank]] = await pool.query(
      `SELECT COALESCE(SUM(l.debit - l.credit),0) AS v FROM journal_lines l
       WHERE l.account_id IN (SELECT account_id FROM bank_accounts)`);
    const [pl] = await pool.query(
      `SELECT a.type, COALESCE(SUM(l.credit - l.debit),0) AS v
       FROM journal_lines l JOIN journal_entries e ON e.id=l.journal_id JOIN accounts a ON a.id=l.account_id
       WHERE a.type IN ('income','expense') AND e.entry_date >= ${MONTH_START} AND e.entry_date <= CURDATE()
       GROUP BY a.type`);
    const income = num(pl.find((x) => x.type === 'income')?.v);
    const expense = -num(pl.find((x) => x.type === 'expense')?.v);
    finance = {
      cash: r2(cash.v), bank: r2(bank.v), income: r2(income), expense: r2(expense), surplus: r2(income - expense),
    };
  }

  /* alerts (admin) */
  const alerts = [];
  if (role === 'admin') {
    const [yrs] = await pool.query('SELECT DISTINCT YEAR(holiday_date) AS y FROM holidays');
    const have = new Set(yrs.map((r) => r.y));
    const year = dayjs(today).year(), month = dayjs(today).month();
    if (!have.has(year)) alerts.push(`No holidays are entered for ${year}. Loan schedules and daily DPS ignore them.`);
    if (month >= 10 && !have.has(year + 1))
      alerts.push(`Holidays for ${year + 1} are not entered yet. Enter them before the new year.`);
  }

  const t = (k) => byType.find((x) => x.product_type === k);
  res.json({
    today, role,
    members: { active: num(mem.members), new_today: num(adm.today), new_month: num(adm.month) },
    savings: {
      general: { accounts: num(t('general')?.accounts), balance: r2(t('general')?.balance) },
      dps: { accounts: num(t('dps')?.accounts), balance: r2(t('dps')?.balance) },
      fdr: { accounts: num(t('fdr')?.accounts), balance: r2(t('fdr')?.balance) },
      maturing: { accounts: num(mat.n), amount: r2(mat.amount) },
    },
    collection: {
      today_total: r2(num(col.today_total) + num(fee.today)),
      today_savings: r2(col.today_savings), today_loan: r2(col.today_loan),
      today_fees: r2(fee.today), today_vouchers: num(col.today_vouchers),
      month_total: r2(num(col.month_total) + num(fee.month)), month_fees: r2(fee.month),
    },
    trend,
    loans: {
      active: num(ln.loans), outstanding: r2(ln.outstanding), principal_outstanding: r2(ln.principal_outstanding),
      overdue: r2(ln.overdue), overdue_loans: num(ln.overdue_loans),
    },
    overdue_groups: overdueGroups.map((g) => ({ ...g, overdue: r2(g.overdue), overdue_loans: num(g.overdue_loans) })),
    today_groups: todayGroups.map((g) => ({ ...g, collected: !!g.collected })),
    recent, finance, alerts,
  });
});

export default router;