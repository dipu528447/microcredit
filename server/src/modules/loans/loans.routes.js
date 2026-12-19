import { Router } from "express";
import { z } from "zod";
import dayjs from "dayjs";
import { pool } from "../../config/db.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { audit } from "../../services/audit.js";
import { postJournal, CASH } from "../../services/postingService.js";
import {
  calcLoan,
  buildDates,
  isWorkingDay,
  MEETING_INDEX,
} from "../../services/loanCalc.js";
import {
  chargeFees,
  loanFees,
  reverseFees,
} from "../../services/feeService.js";
const router = Router();
router.use(requireAuth, requireRole("admin", "manager"));

const LOANS_RECEIVABLE = "1101";
const fail = (status, message) => Object.assign(new Error(message), { status });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const today = async () => (await pool.query("SELECT CURDATE() AS d"))[0][0].d;

async function nextLoanNo(conn) {
  await conn.query(
    "INSERT INTO counters (name, value) VALUES ('loan', 0) ON DUPLICATE KEY UPDATE name=name",
  );
  const [r] = await conn.query(
    "SELECT value FROM counters WHERE name='loan' FOR UPDATE",
  );
  const n = r[0].value + 1;
  await conn.query("UPDATE counters SET value=? WHERE name='loan'", [n]);
  return "L" + String(n).padStart(7, "0");
}

const planSchema = z.object({
  account_id: z.number().int().positive("Select a member"),
  term_months: z.number().int().positive("Select the loan period"),
  principal: z.number().positive("Enter the loan amount").max(99999999),
  disbursed_on: dateStr,
  first_due_date: dateStr,
});

// Works out everything. The same function serves preview and save, so the browser is never trusted.
async function plan(db, d, lock = false) {
  const [a] = await db.query(
    `SELECT a.*, c.name, c.client_code, c.status AS client_status
     FROM client_accounts a JOIN clients c ON c.id=a.client_id
     WHERE a.id=? ${lock ? "FOR UPDATE" : ""}`,
    [d.account_id],
  );
  const account = a[0];
  if (!account) throw fail(404, "Member account not found");
  if (account.status !== "active" || account.client_status !== "active")
    throw fail(400, "This member is not active");

  const [p] = await db.query("SELECT * FROM products WHERE id=?", [
    account.product_id,
  ]);
  const product = p[0];
  if (
    !product.is_active ||
    !product.allow_loan ||
    product.product_type !== "general"
  )
    throw fail(400, "This product does not allow loans");

  if (product.collection_type !== "weekly")
    throw fail(
      400,
      "Only weekly loans are set up so far. Daily loan rules will be added later.",
    );

  const [g] = await db.query("SELECT * FROM `groups` WHERE id=?", [
    account.group_id,
  ]);
  const group = g[0];
  if (!group || !group.is_active)
    throw fail(400, "The member's group is inactive");

  const [t] = await db.query(
    "SELECT * FROM loan_terms WHERE product_id=? AND term_months=? AND is_active=1",
    [product.id, d.term_months],
  );
  const term = t[0];
  if (!term) throw fail(400, "This loan period is not set up for the product");

  const [ex] = await db.query(
    "SELECT loan_no FROM loans WHERE client_account_id=? AND status='active' LIMIT 1",
    [account.id],
  );
  if (ex[0])
    throw fail(
      400,
      `This member already has an active loan (${ex[0].loan_no})`,
    );

  if (d.disbursed_on > (await today()))
    throw fail(400, "Disbursement date cannot be in the future");
  if (d.disbursed_on < account.opened_on)
    throw fail(400, "Disbursement cannot be before the account opening date");
  if (d.first_due_date <= d.disbursed_on)
    throw fail(
      400,
      "The first installment must be after the disbursement date",
    );

  const calc = calcLoan({
    principal: d.principal,
    ratePerYear: Number(product.interest_rate),
    termMonths: term.term_months,
    count: term.installment_count,
    lastPercent: Number(term.last_percent),
  });

  const first = dayjs(d.first_due_date);
  const [h] = await db.query(
    "SELECT holiday_date FROM holidays WHERE holiday_date BETWEEN ? AND ?",
    [
      d.first_due_date,
      first.add(calc.count * 8 + 30, "day").format("YYYY-MM-DD"),
    ],
  );
  const holidays = new Set(h.map((x) => x.holiday_date));

  if (product.collection_type === "weekly") {
    if (!group.meeting_day || first.day() !== MEETING_INDEX[group.meeting_day])
      throw fail(
        400,
        `The first installment must be on the group's meeting day (${group.meeting_day})`,
      );
  } else if (!isWorkingDay(first, holidays)) {
    throw fail(
      400,
      "The first installment falls on a Friday or a holiday. Choose a working day.",
    );
  }

  const dates = buildDates(
    product.collection_type,
    d.first_due_date,
    calc.count,
    holidays,
  );
  const schedule = dates.map((due, i) => ({
    installment_no: i + 1,
    due_date: due,
    amount_due: calc.amounts[i] / 100,
    principal_due: calc.principals[i] / 100,
    interest_due: (calc.amounts[i] - calc.principals[i]) / 100,
  }));

  const warnings = [];
  const [years] = await db.query(
    "SELECT DISTINCT YEAR(holiday_date) AS y FROM holidays",
  );
  const have = new Set(years.map((r) => r.y));
  for (let y = first.year(); y <= dayjs(dates[dates.length - 1]).year(); y++) {
    if (!have.has(y))
      warnings.push(
        `No holidays are entered for ${y}. Installment dates in ${y} may fall on holidays.`,
      );
  }

  const fees = loanFees(product, calc.principal);
  return { account, product, group, term, calc, schedule, warnings, fees };
}

const summary = ({ calc, schedule, warnings, product, account, fees }) => ({
  member: `${account.client_code} ${account.name}`,
  collection_type: product.collection_type,
  rate: Number(product.interest_rate),
  calc: {
    principal: calc.principal,
    interest: calc.interest,
    total: calc.total,
    count: calc.count,
    regular: calc.regular,
    last: calc.last,
  },
  fees,
  fee_total: fees.reduce((s, f) => s + f.amount, 0),
  schedule,
  warnings,
});
/* ----------------------------- lookups ----------------------------- */

router.get("/terms", async (req, res) => {
  const [rows] = await pool.query(
    "SELECT id, term_months, installment_count, last_percent FROM loan_terms WHERE product_id=? AND is_active=1 ORDER BY term_months",
    [Number(req.query.product_id)],
  );
  res.json(rows);
});

router.get("/members", async (req, res) => {
  const [rows] = await pool.query(
    `SELECT a.id AS account_id, a.member_no, c.client_code, c.name,
            (SELECT l.loan_no FROM loans l WHERE l.client_account_id=a.id AND l.status='active' LIMIT 1) AS active_loan
     FROM client_accounts a JOIN clients c ON c.id=a.client_id
     WHERE a.group_id=? AND a.status='active' AND c.status='active'
     ORDER BY CAST(a.member_no AS UNSIGNED)`,
    [Number(req.query.group_id)],
  );
  res.json(rows);
});

/* ------------------------ preview and disburse ------------------------ */

router.post("/preview", async (req, res) => {
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ message: parsed.error.issues[0].message });
  try {
    res.json(summary(await plan(pool, parsed.data)));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    res.status(400).json({ message: e.message });
  }
});

router.post("/", async (req, res) => {
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ message: parsed.error.issues[0].message });
  const d = parsed.data;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const p = await plan(conn, d, true);
    const loanNo = await nextLoanNo(conn);

    const [r] = await conn.query(
      `INSERT INTO loans (loan_no, client_account_id, product_id, group_id, principal, interest_rate, term_months,
                          interest_amount, total_payable, installment_count, regular_installment, last_installment,
                          disbursed_on, first_due_date, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        loanNo,
        p.account.id,
        p.product.id,
        p.group.id,
        p.calc.principal,
        p.product.interest_rate,
        p.term.term_months,
        p.calc.interest,
        p.calc.total,
        p.calc.count,
        p.calc.regular,
        p.calc.last,
        d.disbursed_on,
        p.schedule[0].due_date,
        req.user.id,
      ],
    );

    await conn.query(
      `INSERT INTO loan_schedule (loan_id, installment_no, due_date, amount_due, principal_due, interest_due) VALUES ?`,
      [
        p.schedule.map((s) => [
          r.insertId,
          s.installment_no,
          s.due_date,
          s.amount_due,
          s.principal_due,
          s.interest_due,
        ]),
      ],
    );

    const journalId = await postJournal(conn, {
      date: d.disbursed_on,
      description: `Loan disbursement ${loanNo}`,
      source: "loan",
      sourceId: r.insertId,
      userId: req.user.id,
      lines: [
        { code: LOANS_RECEIVABLE, debit: p.calc.principal },
        { code: CASH, credit: p.calc.principal },
      ],
    });
    await conn.query("UPDATE loans SET journal_id=? WHERE id=?", [
      journalId,
      r.insertId,
    ]);
    await chargeFees(conn, {
      accountId: p.account.id,
      loanId: r.insertId,
      date: d.disbursed_on,
      fees: p.fees,
      source: "loan",
      sourceId: r.insertId,
      userId: req.user.id,
      description: `Loan fees ${loanNo}`,
    });
    await conn.commit();
    await audit(req.user.id, "loan.disburse", "loan", r.insertId, {
      loan_no: loanNo,
      principal: p.calc.principal,
      account_id: p.account.id,
    });
    res.status(201).json({ id: r.insertId, loan_no: loanNo });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

/* ------------------------------ list, detail ------------------------------ */

router.get("/", async (req, res) => {
  const { search = "", status, product_id } = req.query;
  const where = [],
    params = [];
  if (["active", "closed", "cancelled"].includes(status)) {
    where.push("l.status=?");
    params.push(status);
  }
  if (product_id) {
    where.push("l.product_id=?");
    params.push(Number(product_id));
  }
  if (search) {
    where.push("(l.loan_no LIKE ? OR c.name LIKE ? OR c.client_code LIKE ?)");
    const s = `%${search}%`;
    params.push(s, s, s);
  }
  const [rows] = await pool.query(
    `SELECT l.*, c.name, c.client_code, a.member_no, p.name AS product_name, g.code AS group_code,
            (SELECT COALESCE(SUM(s.principal_paid + s.interest_paid),0) FROM loan_schedule s WHERE s.loan_id=l.id) AS paid
     FROM loans l
     JOIN client_accounts a ON a.id=l.client_account_id
     JOIN clients c ON c.id=a.client_id
     JOIN products p ON p.id=l.product_id
     JOIN \`groups\` g ON g.id=l.group_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY l.id DESC LIMIT 200`,
    params,
  );
  res.json(rows);
});

router.get("/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [l] = await pool.query(
    `SELECT l.*, c.name, c.client_code, a.member_no, p.name AS product_name, g.code AS group_code
     FROM loans l JOIN client_accounts a ON a.id=l.client_account_id JOIN clients c ON c.id=a.client_id
     JOIN products p ON p.id=l.product_id JOIN \`groups\` g ON g.id=l.group_id WHERE l.id=?`,
    [id],
  );
  if (!l[0]) return res.status(404).json({ message: "Loan not found" });
  const [schedule] = await pool.query(
    "SELECT * FROM loan_schedule WHERE loan_id=? ORDER BY installment_no",
    [id],
  );
  res.json({ loan: l[0], schedule });
});

/* ------------------------------ cancel ------------------------------ */

router.post("/:id/cancel", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z
    .object({ reason: z.string().trim().min(3, "Enter the reason").max(255) })
    .safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ message: parsed.error.issues[0].message });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [l] = await conn.query("SELECT * FROM loans WHERE id=? FOR UPDATE", [
      id,
    ]);
    const loan = l[0];
    if (!loan) throw fail(404, "Loan not found");
    if (loan.status !== "active")
      throw fail(400, "Only an active loan can be cancelled");
    const [paid] = await conn.query(
      "SELECT COALESCE(SUM(principal_paid + interest_paid),0) AS p FROM loan_schedule WHERE loan_id=?",
      [id],
    );
    if (Number(paid[0].p) > 0)
      throw fail(400, "Payments were already received on this loan");

    await conn.query(
      "UPDATE loans SET status='cancelled', cancelled_by=?, cancelled_at=NOW(), cancel_reason=? WHERE id=?",
      [req.user.id, parsed.data.reason, id],
    );
    await postJournal(conn, {
      date: loan.disbursed_on,
      description: `Cancel loan ${loan.loan_no}: ${parsed.data.reason}`,
      source: "loan_cancel",
      sourceId: id,
      userId: req.user.id,
      lines: [
        { code: CASH, debit: loan.principal },
        { code: LOANS_RECEIVABLE, credit: loan.principal },
      ],
    });
    await reverseFees(conn, {
      source: "loan",
      sourceId: id,
      date: loan.disbursed_on,
      userId: req.user.id,
      description: `Cancel loan fees ${loan.loan_no}`,
    });
    await conn.commit();
    await audit(req.user.id, "loan.cancel", "loan", id, {
      reason: parsed.data.reason,
    });
    res.json({ message: "Loan cancelled" });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

export default router;
