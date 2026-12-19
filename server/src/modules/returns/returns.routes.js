import { Router } from "express";
import { z } from "zod";
import dayjs from "dayjs";
import { pool } from "../../config/db.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { audit } from "../../services/audit.js";
import {
  postJournal,
  CASH,
  SAVINGS_ACCOUNT,
  INTEREST_EXPENSE,
} from "../../services/postingService.js";

import {
  FEE_ACCOUNT,
  dropoutFees,
  recordFees,
} from "../../services/feeService.js";
const router = Router();
router.use(requireAuth, requireRole("admin", "manager", "supervisor"));

// Set to true to also block partial withdrawals while a member has an active loan
const BLOCK_WITHDRAWAL_WITH_LOAN = false;
// true: mandatory savings are paid only on drop-out; a partial withdrawal comes from additional savings only
const MANDATORY_ONLY_AT_DROPOUT = false;

const fail = (status, message) => Object.assign(new Error(message), { status });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const cents = (n) => Math.round(Number(n) * 100);
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const today = async (db) => (await db.query("SELECT CURDATE() AS d"))[0][0].d;
const fmtN = (n) => Number(n).toLocaleString();

const SCOPE =
  "(g.field_officer_id=? OR (a.group_id IS NULL AND c.created_by=?))";

async function nextReturnNo(conn) {
  await conn.query(
    "INSERT INTO counters (name, value) VALUES ('return', 0) ON DUPLICATE KEY UPDATE name=name",
  );
  const [r] = await conn.query(
    "SELECT value FROM counters WHERE name='return' FOR UPDATE",
  );
  const n = r[0].value + 1;
  await conn.query("UPDATE counters SET value=? WHERE name='return'", [n]);
  return "R" + String(n).padStart(7, "0");
}

const requestSchema = z.object({
  account_id: z.number().int().positive("Select a member"),
  kind: z.enum(["withdrawal", "dropout", "close"]),
  savings_type: z.enum(["mandatory", "additional"]).nullish(),
  amount: z.number().positive("Enter the amount").max(99999999).nullish(),
  return_date: dateStr,
  reason: z.string().trim().max(255).nullish(),
});

async function buildPayout(db, user, d, lock = false) {
  const [rows] = await db.query(
    `SELECT a.*, p.product_type, p.min_interest_years, p.dropout_fee,
            c.name, c.client_code, c.status AS client_status, c.created_by AS client_created_by,
            g.field_officer_id
     FROM client_accounts a
     JOIN products p ON p.id=a.product_id
     JOIN clients c ON c.id=a.client_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE a.id=? ${lock ? "FOR UPDATE OF a" : ""}`,
    [d.account_id],
  );
  const a = rows[0];
  if (!a) throw fail(404, "Member account not found");

  if (user.role === "supervisor") {
    const mine = a.group_id
      ? a.field_officer_id === user.id
      : a.client_created_by === user.id;
    if (!mine) throw fail(403, "This member is not in your groups");
  }
  if (a.status !== "active")
    throw fail(400, "This account is already closed or dropped out");

  if (d.return_date > (await today(db)))
    throw fail(400, "Date cannot be in the future");
  if (d.return_date < a.opened_on)
    throw fail(400, "The date cannot be before the account opening date");
  const [last] = await db.query(
    "SELECT MAX(tx_date) AS d FROM savings_transactions WHERE client_account_id=? AND is_void=0",
    [a.id],
  );
  if (last[0].d && d.return_date < last[0].d)
    throw fail(
      400,
      "The date cannot be before the last savings transaction of this member",
    );

  const [ln] = await db.query(
    `SELECT l.loan_no, SUM(s.amount_due - s.principal_paid - s.interest_paid) AS outstanding
     FROM loans l JOIN loan_schedule s ON s.loan_id=l.id
     WHERE l.client_account_id=? AND l.status='active' GROUP BY l.id LIMIT 1`,
    [a.id],
  );
  const loan = ln[0] || null;

  const mandBalC = cents(a.mandatory_balance);
  const addBalC = cents(a.additional_balance);
  let kind,
    mandC = 0,
    addC = 0,
    interestC = 0,
    info = "";

  if (a.product_type === "general") {
    if (d.kind === "close")
      throw fail(400, "Use Withdraw or Drop out for this product");
    if (d.kind === "withdrawal") {
      if (!d.amount) throw fail(400, "Enter the amount");
      if (!d.savings_type) throw fail(400, "Select the savings type");
      if (d.savings_type === "mandatory" && MANDATORY_ONLY_AT_DROPOUT)
        throw fail(
          400,
          "Mandatory savings are paid only when the member drops out. Withdraw from additional savings.",
        );
      const balC = d.savings_type === "mandatory" ? mandBalC : addBalC;
      if (cents(d.amount) > balC)
        throw fail(
          400,
          `The ${d.savings_type} savings balance is only ${fmtN(balC / 100)}`,
        );
      if (BLOCK_WITHDRAWAL_WITH_LOAN && loan)
        throw fail(
          400,
          `This member has an active loan (${loan.loan_no}). Savings stay until it is paid.`,
        );
      if (d.savings_type === "mandatory") mandC = cents(d.amount);
      else addC = cents(d.amount);
      kind = "withdrawal";
    } else {
      if (loan)
        throw fail(
          400,
          `Loan ${loan.loan_no} still has ${fmtN(round2(loan.outstanding))} outstanding. ` +
            "The loan must be fully paid before the member can drop out.",
        );
      mandC = mandBalC;
      addC = addBalC;
      kind = "dropout";
      info =
        "The member leaves this product and both mandatory and additional savings are paid back.";
    }
  } else {
    if (d.kind !== "close")
      throw fail(400, "DPS and FDR accounts are closed, not withdrawn");
    const balanceC = mandBalC + addBalC;
    const plannedC = cents(a.deposit_amount) * (a.total_installments || 1);

    if (d.return_date >= a.maturity_date) {
      if (balanceC < plannedC)
        throw fail(
          400,
          `The maturity date has passed, but ${fmtN((plannedC - balanceC) / 100)} of the deposits is still unpaid. ` +
            "Collect it in the Credit Voucher first.",
        );
      mandC = mandBalC;
      addC = addBalC;
      interestC = Math.max(0, cents(a.maturity_amount) - balanceC);
      kind = "maturity";
      info = "Full term completed. The agreed maturity amount is paid.";
    } else {
      mandC = mandBalC;
      addC = addBalC;
      kind = "premature_close";
      if (a.product_type === "fdr") {
        info =
          "Closed before maturity: the deposit is returned without interest.";
      } else {
        const years = dayjs(d.return_date).diff(dayjs(a.opened_on), "year");
        const minYears = a.min_interest_years || 1;
        if (years < minYears) {
          info = `Closed after ${years} completed year(s), before ${minYears} years: savings only, no interest.`;
        } else {
          const [yr] = await db.query(
            `SELECT completed_years, interest_amount FROM maturity_rule_years
             WHERE rule_id=? AND completed_years<=? ORDER BY completed_years DESC LIMIT 1`,
            [a.rule_id, years],
          );
          if (yr[0]) {
            interestC = cents(yr[0].interest_amount);
            info = `Closed after ${years} completed year(s): interest for ${yr[0].completed_years} years is paid.`;
          } else {
            info = `Closed after ${years} completed year(s), but the maturity table has no interest for it.`;
          }
        }
      }
    }
  }

  const savingsC = mandC + addC;

  // drop-out fee: deducted from the payout (drop-outs and early closings only)
  let feeC = 0;
  if (kind === "dropout" || kind === "premature_close") {
    feeC = dropoutFees(a).reduce((s, f) => s + cents(f.amount), 0);
    if (feeC > savingsC + interestC)
      throw fail(
        400,
        `The savings are less than the drop-out fee of ${fmtN(feeC / 100)}.`,
      );
    if (feeC > 0) info += ` A drop-out fee of ${fmtN(feeC / 100)} is deducted.`;
  }

  return {
    a,
    kind,
    loan,
    mandC,
    addC,
    savingsC,
    interestC,
    feeC,
    totalC: savingsC + interestC - feeC,
    info,
    needsReason: kind === "dropout" || kind === "premature_close",
  };
}

const view = (p) => ({
  member: `${p.a.client_code} ${p.a.name}`,
  kind: p.kind,
  mandatory_balance: Number(p.a.mandatory_balance),
  additional_balance: Number(p.a.additional_balance),
  balance: Number(p.a.savings_balance),
  mandatory_amount: p.mandC / 100,
  additional_amount: p.addC / 100,
  savings_amount: p.savingsC / 100,
  interest_amount: p.interestC / 100,
  fee_amount: p.feeC / 100,
  total_paid: p.totalC / 100,
  balance_after: (cents(p.a.savings_balance) - p.savingsC) / 100,
  info: p.info,
  needs_reason: p.needsReason,
});

/* ------------------------------ members ------------------------------ */

router.get("/members", async (req, res) => {
  const productId = Number(req.query.product_id);
  const groupId = req.query.group_id ? Number(req.query.group_id) : null;
  const [p] = await pool.query("SELECT * FROM products WHERE id=?", [
    productId,
  ]);
  if (!p[0]) return res.status(400).json({ message: "Select a product" });
  if (p[0].requires_group && !groupId)
    return res.status(400).json({ message: "Select a group" });

  const where = ["a.product_id=?", "a.status='active'"],
    params = [productId];
  if (groupId) {
    where.push("a.group_id=?");
    params.push(groupId);
  }
  if (req.user.role === "supervisor") {
    where.push(SCOPE);
    params.push(req.user.id, req.user.id);
  }

  const [rows] = await pool.query(
    `SELECT a.id AS account_id, a.member_no, a.savings_balance, a.mandatory_balance, a.additional_balance,
            a.opened_on, a.maturity_date, a.maturity_amount, a.deposit_amount, a.total_installments,
            c.client_code, c.name,
            (SELECT l.loan_no FROM loans l WHERE l.client_account_id=a.id AND l.status='active' LIMIT 1) AS loan_no,
            (SELECT COALESCE(SUM(s.amount_due - s.principal_paid - s.interest_paid),0)
               FROM loans l JOIN loan_schedule s ON s.loan_id=l.id
              WHERE l.client_account_id=a.id AND l.status='active') AS loan_outstanding
     FROM client_accounts a
     JOIN clients c ON c.id=a.client_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE ${where.join(" AND ")}
     ORDER BY CAST(a.member_no AS UNSIGNED), c.client_code`,
    params,
  );
  res.json(
    rows.map((r) => ({ ...r, loan_outstanding: round2(r.loan_outstanding) })),
  );
});

/* --------------------------- preview and save --------------------------- */

router.post("/preview", async (req, res) => {
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ message: parsed.error.issues[0].message });
  try {
    res.json(view(await buildPayout(pool, req.user, parsed.data)));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  }
});

router.post("/", async (req, res) => {
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ message: parsed.error.issues[0].message });
  const d = parsed.data;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const p = await buildPayout(conn, req.user, d, true);
    if (p.needsReason && (d.reason || "").length < 3)
      throw fail(400, "Enter the reason");

    const a = p.a;
    const no = await nextReturnNo(conn);
    const [r] = await conn.query(
      `INSERT INTO savings_returns (return_no, client_account_id, product_id, group_id, return_date, kind,
                                    savings_amount, mandatory_amount, additional_amount, interest_amount,
                                    fee_amount, total_paid, reason, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        no,
        a.id,
        a.product_id,
        a.group_id,
        d.return_date,
        p.kind,
        p.savingsC / 100,
        p.mandC / 100,
        p.addC / 100,
        p.interestC / 100,
        p.feeC / 100,
        p.totalC / 100,
        d.reason || null,
        req.user.id,
      ],
    );
    await recordFees(conn, {
      accountId: a.id,
      date: d.return_date,
      source: "return",
      sourceId: r.insertId,
      userId: req.user.id,
      fees: p.feeC ? [{ type: "dropout", amount: p.feeC / 100 }] : [],
    });
    const tx = [];
    if (p.mandC > 0)
      tx.push([
        a.id,
        d.return_date,
        "return",
        "mandatory",
        p.mandC / 100,
        req.user.id,
        r.insertId,
      ]);
    if (p.addC > 0)
      tx.push([
        a.id,
        d.return_date,
        "return",
        "additional",
        p.addC / 100,
        req.user.id,
        r.insertId,
      ]);
    if (tx.length) {
      await conn.query(
        `INSERT INTO savings_transactions (client_account_id, tx_date, type, savings_type, amount, created_by, return_id)
         VALUES ?`,
        [tx],
      );
      await conn.query(
        `UPDATE client_accounts SET savings_balance = savings_balance - ?,
                mandatory_balance = mandatory_balance - ?, additional_balance = additional_balance - ? WHERE id=?`,
        [p.savingsC / 100, p.mandC / 100, p.addC / 100, a.id],
      );
    }

    if (p.kind !== "withdrawal") {
      const newStatus = p.kind === "dropout" ? "dropped_out" : "closed";
      await conn.query("UPDATE client_accounts SET status=? WHERE id=?", [
        newStatus,
        a.id,
      ]);
    }
    if (p.kind === "dropout") {
      const [rest] = await conn.query(
        "SELECT COUNT(*) AS n FROM client_accounts WHERE client_id=? AND status='active'",
        [a.client_id],
      );
      if (rest[0].n === 0)
        await conn.query("UPDATE clients SET status='dropped_out' WHERE id=?", [
          a.client_id,
        ]);
    }

    if (p.savingsC + p.interestC > 0) {
      const lines = [];
      if (p.totalC > 0) lines.push({ code: CASH, credit: p.totalC / 100 });
      if (p.savingsC)
        lines.push({
          code: SAVINGS_ACCOUNT[a.product_type],
          debit: p.savingsC / 100,
        });
      if (p.interestC)
        lines.push({ code: INTEREST_EXPENSE, debit: p.interestC / 100 });
      if (p.feeC)
        lines.push({ code: FEE_ACCOUNT.dropout, credit: p.feeC / 100 });
      const journalId = await postJournal(conn, {
        date: d.return_date,
        description: `Savings return ${no} (${a.client_code})`,
        source: "savings_return",
        sourceId: r.insertId,
        userId: req.user.id,
        lines,
      });
      await conn.query("UPDATE savings_returns SET journal_id=? WHERE id=?", [
        journalId,
        r.insertId,
      ]);
    }

    await conn.commit();
    await audit(
      req.user.id,
      "savings_return.create",
      "savings_return",
      r.insertId,
      { return_no: no, kind: p.kind, total: p.totalC / 100, account_id: a.id },
    );
    res.status(201).json({
      id: r.insertId,
      return_no: no,
      total_paid: p.totalC / 100,
      kind: p.kind,
    });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

/* ------------------------------- registers ------------------------------- */

router.get("/", async (req, res) => {
  const { from, to, product_id, group_id, status, register } = req.query;
  const where = [],
    params = [];
  if (register === "dropout")
    where.push("r.kind IN ('dropout','premature_close')");
  if (from) {
    where.push("r.return_date>=?");
    params.push(from);
  }
  if (to) {
    where.push("r.return_date<=?");
    params.push(to);
  }
  if (product_id) {
    where.push("r.product_id=?");
    params.push(Number(product_id));
  }
  if (group_id) {
    where.push("r.group_id=?");
    params.push(Number(group_id));
  }
  if (["posted", "cancelled"].includes(status)) {
    where.push("r.status=?");
    params.push(status);
  }
  if (req.user.role === "supervisor") {
    where.push(SCOPE);
    params.push(req.user.id, req.user.id);
  }

  const [rows] = await pool.query(
    `SELECT r.*, a.member_no, c.client_code, c.name, p.name AS product_name,
            g.code AS group_code, g.name AS group_name, u.name AS entered_by
     FROM savings_returns r
     JOIN client_accounts a ON a.id=r.client_account_id
     JOIN clients c ON c.id=a.client_id
     JOIN products p ON p.id=r.product_id
     LEFT JOIN \`groups\` g ON g.id=r.group_id
     LEFT JOIN users u ON u.id=r.created_by
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY r.return_date DESC, r.id DESC LIMIT 500`,
    params,
  );
  res.json(rows);
});

/* --------------------------------- cancel --------------------------------- */

router.post(
  "/:id/cancel",
  requireRole("admin", "manager"),
  async (req, res) => {
    const id = Number(req.params.id);
    const parsed = z
      .object({ reason: z.string().trim().min(3, "Enter the reason").max(255) })
      .safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ message: parsed.error.issues[0].message });

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rr] = await conn.query(
        `SELECT r.*, p.product_type FROM savings_returns r JOIN products p ON p.id=r.product_id
       WHERE r.id=? FOR UPDATE`,
        [id],
      );
      const r = rr[0];
      if (!r) throw fail(404, "Record not found");
      if (r.status !== "posted")
        throw fail(400, "This record is already cancelled");

      const [later] = await conn.query(
        "SELECT COUNT(*) AS n FROM savings_returns WHERE client_account_id=? AND status='posted' AND id>?",
        [r.client_account_id, id],
      );
      if (later[0].n > 0)
        throw fail(
          400,
          "A later return exists for this member. Cancel that one first.",
        );

      const [a] = await conn.query(
        "SELECT * FROM client_accounts WHERE id=? FOR UPDATE",
        [r.client_account_id],
      );
      const acc = a[0];

      if (Number(r.savings_amount) > 0)
        await conn.query(
          `UPDATE client_accounts SET savings_balance = savings_balance + ?,
                mandatory_balance = mandatory_balance + ?, additional_balance = additional_balance + ? WHERE id=?`,
          [r.savings_amount, r.mandatory_amount, r.additional_amount, acc.id],
        );
      if (r.kind !== "withdrawal")
        await conn.query(
          "UPDATE client_accounts SET status='active' WHERE id=?",
          [acc.id],
        );
      if (r.kind === "dropout")
        await conn.query(
          "UPDATE clients SET status='active' WHERE id=? AND status='dropped_out'",
          [acc.client_id],
        );
      await conn.query(
        "UPDATE savings_transactions SET is_void=1 WHERE return_id=?",
        [id],
      );

      if (r.journal_id) {
        const lines = [];
        if (Number(r.total_paid) > 0)
          lines.push({ code: CASH, debit: r.total_paid });
        if (Number(r.fee_amount) > 0)
          lines.push({ code: FEE_ACCOUNT.dropout, debit: r.fee_amount });
        if (Number(r.savings_amount) > 0)
          lines.push({
            code: SAVINGS_ACCOUNT[r.product_type],
            credit: r.savings_amount,
          });
        if (Number(r.interest_amount) > 0)
          lines.push({ code: INTEREST_EXPENSE, credit: r.interest_amount });
        await postJournal(conn, {
          date: r.return_date,
          description: `Cancel ${r.return_no}: ${parsed.data.reason}`,
          source: "savings_return_cancel",
          sourceId: id,
          userId: req.user.id,
          lines,
        });
      }
      await conn.query(
        "UPDATE fee_charges SET is_void=1 WHERE source='return' AND source_id=?",
        [id],
      );
      await conn.query(
        "UPDATE savings_returns SET status='cancelled', cancelled_by=?, cancelled_at=NOW(), cancel_reason=? WHERE id=?",
        [req.user.id, parsed.data.reason, id],
      );

      await conn.commit();
      await audit(req.user.id, "savings_return.cancel", "savings_return", id, {
        reason: parsed.data.reason,
      });
      res.json({ message: "Cancelled" });
    } catch (e) {
      await conn.rollback();
      if (e.status) return res.status(e.status).json({ message: e.message });
      throw e;
    } finally {
      if (e.code === "ER_DUP_ENTRY")
        return res.status(400).json({
          message:
            "Cannot reopen this account: its member number is now used by another active member of the group.",
        });
      conn.release();
    }
  },
);

export default router;
