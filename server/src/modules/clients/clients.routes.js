import { Router } from "express";
import path from "path";
import fs from "fs/promises";
import sharp from "sharp";
import dayjs from "dayjs";
import { z } from "zod";
import { pool } from "../../config/db.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { upload } from "../../middleware/upload.js";
import { audit } from "../../services/audit.js";
import { admissionFees, chargeFees } from '../../services/feeService.js';

const router = Router();
router.use(requireAuth, requireRole("admin", "manager", "supervisor"));

// Only numeric ids reach the /:id routes. Words like "register" fall through to their own routes.
router.param("id", (req, res, next, value) => {
  if (!/^\d+$/.test(value)) return next("route");
  next();
});

const BASE_DIR = path.resolve("uploads/clients");
const DOC_TYPES = ["photo", "nid_front", "nid_back", "admission_form"];

// Daily DPS: 26 installments a month
const DAILY_PER_MONTH = 26;

/* ----------------------------- helpers ----------------------------- */

const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = (res, parsed) =>
  res
    .status(400)
    .json({ message: parsed.error.issues[0]?.message || "Invalid data" });

// '' or missing becomes null, otherwise validate
const optional = (schema) =>
  z.preprocess(
    (v) => (v === "" || v === undefined ? null : v),
    schema.nullable(),
  );
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");

const today = async () => (await pool.query("SELECT CURDATE() AS d"))[0][0].d;

async function nextClientCode(conn) {
  await conn.query(
    "INSERT INTO counters (name, value) VALUES ('client', 0) ON DUPLICATE KEY UPDATE name=name",
  );
  const [r] = await conn.query(
    "SELECT value FROM counters WHERE name='client' FOR UPDATE",
  );
  const n = r[0].value + 1;
  await conn.query("UPDATE counters SET value=? WHERE name='client'", [n]);
  return "C" + String(n).padStart(6, "0");
}

// Loads a client and checks the user may see it
async function loadClient(req, res) {
  const id = Number(req.params.id);
  const [rows] = await pool.query("SELECT * FROM clients WHERE id=?", [id]);
  const client = rows[0];
  if (!client) {
    res.status(404).json({ message: "Client not found" });
    return null;
  }

  if (req.user.role === "supervisor" && client.created_by !== req.user.id) {
    const [a] = await pool.query(
      `SELECT 1 FROM client_accounts a JOIN \`groups\` g ON g.id=a.group_id
       WHERE a.client_id=? AND g.field_officer_id=? LIMIT 1`,
      [id, req.user.id],
    );
    if (!a[0]) {
      res.status(403).json({ message: "You cannot access this client" });
      return null;
    }
  }
  return client;
}

function installmentCount(collection, termMonths) {
  if (collection === "daily") return termMonths * DAILY_PER_MONTH;
  if (collection === "weekly") return Math.round((termMonths * 52) / 12);
  if (collection === "monthly") return termMonths;
  return 1;
}

/* ------------------------------ clients ------------------------------ */

const clientSchema = z.object({
  name: z.string().trim().min(2, "Enter the client name").max(120),
  father_or_husband: optional(z.string().trim().max(120)),
  date_of_birth: optional(dateStr),
  phone: optional(
    z
      .string()
      .trim()
      .regex(/^[0-9+\-\s]{6,20}$/, "Enter a valid phone number"),
  ),
  national_id: optional(
    z.string().trim().min(5, "National ID is too short").max(30),
  ),
  address: optional(z.string().trim().max(500)),
  admission_date: dateStr,
  nominee_name: optional(z.string().trim().max(120)),
  nominee_relation: optional(z.string().trim().max(50)),
});

async function checkDates(d) {
  if (d.admission_date > (await today()))
    return "Admission date cannot be in the future";
  if (d.date_of_birth && d.date_of_birth >= d.admission_date)
    return "Date of birth must be before the admission date";
  return null;
}

router.get("/", async (req, res) => {
  const { search = "" } = req.query;
  const where = [],
    params = [];

  if (req.user.role === "supervisor") {
    where.push(`(c.created_by=? OR EXISTS (
      SELECT 1 FROM client_accounts a JOIN \`groups\` g ON g.id=a.group_id
      WHERE a.client_id=c.id AND g.field_officer_id=?))`);
    params.push(req.user.id, req.user.id);
  }
  if (search) {
    where.push(
      "(c.name LIKE ? OR c.client_code LIKE ? OR c.phone LIKE ? OR c.national_id LIKE ?)",
    );
    const s = `%${search}%`;
    params.push(s, s, s, s);
  }

  const [rows] = await pool.query(
    `SELECT c.id, c.client_code, c.name, c.phone, c.national_id, c.admission_date, c.status,
            (SELECT GROUP_CONCAT(p.code ORDER BY p.code SEPARATOR ',')
               FROM client_accounts a JOIN products p ON p.id=a.product_id
              WHERE a.client_id=c.id) AS product_codes
     FROM clients c
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY c.id DESC LIMIT 200`,
    params,
  );
  res.json(rows);
});

/* ------------------------- admission register ------------------------- */

router.get("/register", async (req, res) => {
  const month = String(req.query.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    return res.status(400).json({ message: "Select a month" });

  const from = `${month}-01`;
  const to = dayjs(from).endOf("month").format("YYYY-MM-DD");
  const where = ["a.opened_on BETWEEN ? AND ?"],
    params = [from, to];

  if (req.query.product_id) {
    where.push("a.product_id=?");
    params.push(Number(req.query.product_id));
  }
  if (req.user.role === "supervisor") {
    where.push(
      "(g.field_officer_id=? OR (a.group_id IS NULL AND c.created_by=?))",
    );
    params.push(req.user.id, req.user.id);
  }

  const [rows] = await pool.query(
    `SELECT a.id AS account_id, a.member_no, a.opened_on, a.status, a.deposit_amount, a.maturity_date,
            c.id AS client_id, c.client_code, c.name, c.father_or_husband, c.phone, c.national_id,
            c.address, c.admission_date,
            p.id AS product_id, p.name AS product_name, p.code AS product_code, p.product_type,
            g.code AS group_code, g.name AS group_name
     FROM client_accounts a
     JOIN clients c ON c.id=a.client_id
     JOIN products p ON p.id=a.product_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE ${where.join(" AND ")}
     ORDER BY p.name, a.opened_on, g.code, CAST(a.member_no AS UNSIGNED), c.client_code`,
    params,
  );

  res.json({ from, to, rows });
});

/* --------------------------- create / read / update --------------------------- */

router.post("/", async (req, res) => {
  const parsed = clientSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  const problem = await checkDates(d);
  if (problem) return res.status(400).json({ message: problem });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const code = await nextClientCode(conn);
    const [r] = await conn.query(
      `INSERT INTO clients (client_code, name, father_or_husband, date_of_birth, phone, national_id,
                            address, admission_date, nominee_name, nominee_relation, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        code,
        d.name,
        d.father_or_husband,
        d.date_of_birth,
        d.phone,
        d.national_id,
        d.address,
        d.admission_date,
        d.nominee_name,
        d.nominee_relation,
        req.user.id,
      ],
    );
    await conn.commit();
    await audit(req.user.id, "client.create", "client", r.insertId, {
      client_code: code,
    });
    res.status(201).json({ id: r.insertId, client_code: code });
  } catch (e) {
    await conn.rollback();
    if (e.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({ message: "A client with this National ID already exists" });
    throw e;
  } finally {
    conn.release();
  }
});

router.get("/:id", async (req, res) => {
  const client = await loadClient(req, res);
  if (!client) return;

  const [accounts] = await pool.query(
    `SELECT a.*, p.name AS product_name, p.code AS product_code, p.product_type, p.collection_type,
            g.code AS group_code, g.name AS group_name
     FROM client_accounts a
     JOIN products p ON p.id=a.product_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE a.client_id=? ORDER BY a.id`,
    [client.id],
  );
  const [docs] = await pool.query(
    "SELECT doc_type FROM client_documents WHERE client_id=?",
    [client.id],
  );

  res.json({ client, accounts, documents: docs.map((x) => x.doc_type) });
});

router.put("/:id", async (req, res) => {
  const client = await loadClient(req, res);
  if (!client) return;
  const parsed = clientSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  const problem = await checkDates(d);
  if (problem) return res.status(400).json({ message: problem });

  try {
    await pool.query(
      `UPDATE clients SET name=?, father_or_husband=?, date_of_birth=?, phone=?, national_id=?,
              address=?, admission_date=?, nominee_name=?, nominee_relation=? WHERE id=?`,
      [
        d.name,
        d.father_or_husband,
        d.date_of_birth,
        d.phone,
        d.national_id,
        d.address,
        d.admission_date,
        d.nominee_name,
        d.nominee_relation,
        client.id,
      ],
    );
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({ message: "A client with this National ID already exists" });
    throw e;
  }
  await audit(req.user.id, "client.update", "client", client.id);
  res.json({ message: "Saved" });
});

/* --------------------------- open an account --------------------------- */

const accountSchema = z.object({
  product_id: z.number().int().positive('Select a product'),
  group_id: z.number().int().positive().nullish(),
  member_no: optional(z.string().trim().regex(/^[A-Za-z0-9-]{1,20}$/, 'Member no: letters, numbers or - (max 20)')),
  rule_id: z.number().int().positive().nullish(),
  opened_on: dateStr,
});

router.post("/:id/accounts", async (req, res) => {
  const client = await loadClient(req, res);
  if (!client) return;
  const parsed = accountSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;

  if (client.status !== "active")
    return res.status(400).json({ message: "This client has dropped out" });
  if (d.opened_on > (await today()))
    return res.status(400).json({ message: "Date cannot be in the future" });
  if (d.opened_on < client.admission_date)
    return res
      .status(400)
      .json({ message: "The account cannot open before the admission date" });

  const [p] = await pool.query("SELECT * FROM products WHERE id=?", [
    d.product_id,
  ]);
  const product = p[0];
  if (!product || !product.is_active)
    return res.status(400).json({ message: "Select an active product" });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Group and member number
    let groupId = null,
      memberNo = null;
    if (product.requires_group) {
      if (!d.group_id) throw fail(400, "Select a group");
      const [g] = await conn.query(
        "SELECT * FROM `groups` WHERE id=? FOR UPDATE",
        [d.group_id],
      );
      const group = g[0];
      if (!group || group.product_id !== product.id || !group.is_active)
        throw fail(400, "Select an active group of this product");
      if (
        req.user.role === "supervisor" &&
        group.field_officer_id !== req.user.id
      )
        throw fail(403, "This group is not assigned to you");
      const [m] = await conn.query(
        "SELECT COALESCE(MAX(CAST(member_no AS UNSIGNED)),0)+1 AS n FROM client_accounts WHERE group_id=?",
        [group.id],
      );
      groupId = group.id;
      if (d.member_no) {
        memberNo = /^\d+$/.test(d.member_no) ? d.member_no.padStart(3, '0') : d.member_no;
        const [used] = await conn.query(
          "SELECT 1 FROM client_accounts WHERE group_id=? AND member_no=? AND status='active' LIMIT 1",
          [group.id, memberNo]);
        if (used[0]) throw fail(409, `Member no ${memberNo} is already used by an active member of this group`);
      } else {
        const [m] = await conn.query(
          'SELECT COALESCE(MAX(CAST(member_no AS UNSIGNED)),0)+1 AS n FROM client_accounts WHERE group_id=?',
          [group.id]);
        memberNo = String(m[0].n).padStart(3, '0');
      }
    }

    // DPS / FDR: everything comes from the maturity table, never from the browser
    let deposit = null,
      term = null,
      maturityDate = null,
      maturityAmount = null,
      total = null,
      ruleId = null;
    if (product.product_type !== "general") {
      if (!d.rule_id) throw fail(400, "Select the installment and term");
      const [rr] = await conn.query(
        "SELECT * FROM maturity_rules WHERE id=? AND product_id=? AND is_active=1",
        [d.rule_id, product.id],
      );
      const rule = rr[0];
      if (!rule) throw fail(400, "This maturity rule is not available");
      const [md] = await conn.query(
        "SELECT DATE_FORMAT(DATE_ADD(?, INTERVAL ? MONTH), '%Y-%m-%d') AS d",
        [d.opened_on, rule.term_months],
      );
      ruleId = rule.id;
      deposit = rule.deposit_amount;
      term = rule.term_months;
      maturityAmount = rule.maturity_amount;
      maturityDate = md[0].d;
      total =
        product.product_type === "fdr"
          ? 1
          : installmentCount(product.collection_type, rule.term_months);
    }

    const [r] = await conn.query(
      `INSERT INTO client_accounts (client_id, product_id, group_id, member_no, opened_on, deposit_amount,
                                    term_months, maturity_date, maturity_amount, total_installments, rule_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        client.id,
        product.id,
        groupId,
        memberNo,
        d.opened_on,
        deposit,
        term,
        maturityDate,
        maturityAmount,
        total,
        ruleId,
      ],
    );
    const fees = admissionFees(product);
    await chargeFees(conn, {
      accountId: r.insertId, date: d.opened_on, fees, source: 'account', sourceId: r.insertId,
      userId: req.user.id, description: `Admission fees ${client.client_code} (${product.code})`,
    });
    const feesTotal = fees.reduce((s, f) => s + f.amount, 0);
    await conn.commit();
    await audit(req.user.id, "account.open", "client_account", r.insertId, {
      client_id: client.id,
      product: product.code,
      group_id: groupId,
      member_no: memberNo,
    });
    res.status(201).json({ id: r.insertId, member_no: memberNo, fees_total: feesTotal });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    if (e.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({
          message: "This client already has an account in this product",
        });
    throw e;
  } finally {
    conn.release();
  }
});

/* ------------------------------ documents ------------------------------ */

router.post(
  "/:id/documents/:docType",
  upload.single("file"),
  async (req, res) => {
    const client = await loadClient(req, res);
    if (!client) return;
    const { docType } = req.params;
    if (!DOC_TYPES.includes(docType))
      return res.status(400).json({ message: "Invalid document type" });
    if (!req.file) return res.status(400).json({ message: "No file received" });

    const dir = path.join(BASE_DIR, String(client.id));
    await fs.mkdir(dir, { recursive: true });
    const maxSide = docType === "photo" ? 800 : 1600;
    const fileName = `${docType}-${Date.now()}.jpg`;

    let info;
    try {
      info = await sharp(req.file.buffer)
        .rotate()
        .resize({
          width: maxSide,
          height: maxSide,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 80 })
        .toFile(path.join(dir, fileName));
    } catch {
      return res
        .status(400)
        .json({ message: "Could not read this image. Try another file." });
    }

    const [old] = await pool.query(
      "SELECT file_path FROM client_documents WHERE client_id=? AND doc_type=?",
      [client.id, docType],
    );

    await pool.query(
      `INSERT INTO client_documents (client_id, doc_type, file_path, original_name, mime_type, size_bytes, uploaded_by)
     VALUES (?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE file_path=VALUES(file_path), original_name=VALUES(original_name),
       mime_type=VALUES(mime_type), size_bytes=VALUES(size_bytes), uploaded_by=VALUES(uploaded_by), uploaded_at=NOW()`,
      [
        client.id,
        docType,
        `${client.id}/${fileName}`,
        req.file.originalname,
        "image/jpeg",
        info.size,
        req.user.id,
      ],
    );

    if (old[0])
      await fs.rm(path.join(BASE_DIR, old[0].file_path), { force: true });
    await audit(req.user.id, "client.document", "client", client.id, {
      docType,
    });
    res.json({ docType });
  },
);

router.get("/:id/documents/:docType", async (req, res) => {
  const client = await loadClient(req, res);
  if (!client) return;
  const [rows] = await pool.query(
    "SELECT file_path FROM client_documents WHERE client_id=? AND doc_type=?",
    [client.id, req.params.docType],
  );
  if (!rows[0]) return res.status(404).json({ message: "Not found" });

  res.set("Cache-Control", "private, max-age=0, must-revalidate");
  res.sendFile(path.join(BASE_DIR, rows[0].file_path), (err) => {
    if (err && !res.headersSent)
      res.status(404).json({ message: "File is missing on the server" });
  });
});

/* ------------------------------ statement ------------------------------ */

router.get("/:id/statement", async (req, res) => {
  const client = await loadClient(req, res);
  if (!client) return;

  const c = (n) => Math.round(Number(n || 0) * 100);
  const accountId = Number(req.query.account_id);

  const [a] = await pool.query(
    `SELECT a.*, p.name AS product_name, p.code AS product_code, p.product_type, p.collection_type,
            g.code AS group_code, g.name AS group_name
     FROM client_accounts a
     JOIN products p ON p.id=a.product_id
     LEFT JOIN \`groups\` g ON g.id=a.group_id
     WHERE a.id=? AND a.client_id=?`,
    [accountId, client.id],
  );
  const acc = a[0];
  if (!acc) return res.status(404).json({ message: "Account not found" });

  const from = req.query.from ? String(req.query.from) : acc.opened_on;
  const to = req.query.to ? String(req.query.to) : await today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    return res.status(400).json({ message: "Enter valid dates" });
  if (from > to)
    return res
      .status(400)
      .json({ message: "The start date is after the end date" });

  /* savings: mandatory and additional */
  const [[ob]] = await pool.query(
    `SELECT
       COALESCE(SUM(CASE WHEN savings_type='mandatory' THEN IF(type='deposit',amount,-amount) ELSE 0 END),0) AS m,
       COALESCE(SUM(CASE WHEN savings_type='additional' THEN IF(type='deposit',amount,-amount) ELSE 0 END),0) AS ad
     FROM savings_transactions WHERE client_account_id=? AND is_void=0 AND tx_date<?`,
    [acc.id, from],
  );
  const [tx] = await pool.query(
    `SELECT t.id, t.tx_date, t.type, t.savings_type, t.amount, t.voucher_id, t.return_id,
            v.voucher_no, r.return_no, r.kind
     FROM savings_transactions t
     LEFT JOIN vouchers v ON v.id=t.voucher_id
     LEFT JOIN savings_returns r ON r.id=t.return_id
     WHERE t.client_account_id=? AND t.is_void=0 AND t.tx_date BETWEEN ? AND ?
     ORDER BY t.tx_date, t.id`,
    [acc.id, from, to],
  );

  // one statement line per voucher or return, with both savings types side by side
  const grouped = new Map();
  for (const t of tx) {
    const key = t.voucher_id ? `v${t.voucher_id}` : `r${t.return_id}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        date: t.tx_date,
        ref: t.voucher_no || t.return_no || "-",
        description: t.type === "deposit" ? "Savings deposit" : t.kind,
        m: 0,
        ad: 0,
      });
    }
    const g = grouped.get(key);
    const signed = t.type === "deposit" ? c(t.amount) : -c(t.amount);
    if (t.savings_type === "mandatory") g.m += signed;
    else g.ad += signed;
  }

  let mBal = c(ob.m),
    aBal = c(ob.ad);
  let depM = 0,
    depA = 0,
    wdM = 0,
    wdA = 0;
  const savingsRows = [...grouped.values()].map((g) => {
    mBal += g.m;
    aBal += g.ad;
    if (g.m >= 0) depM += g.m;
    else wdM -= g.m;
    if (g.ad >= 0) depA += g.ad;
    else wdA -= g.ad;
    return {
      date: g.date,
      ref: g.ref,
      description: g.description,
      mandatory: g.m ? g.m / 100 : null,
      additional: g.ad ? g.ad / 100 : null,
      mandatory_balance: mBal / 100,
      additional_balance: aBal / 100,
      balance: (mBal + aBal) / 100,
    };
  });

  /* loans (General products only) */
  const loans = [];
  if (acc.product_type === "general") {
    const [ls] = await pool.query(
      `SELECT l.*,
              (SELECT COALESCE(SUM(s.principal_paid + s.interest_paid),0) FROM loan_schedule s WHERE s.loan_id=l.id) AS paid_total,
              (SELECT COALESCE(SUM(s.amount_due - s.principal_paid - s.interest_paid),0)
                 FROM loan_schedule s WHERE s.loan_id=l.id AND s.due_date<=CURDATE()) AS due_now
       FROM loans l WHERE l.client_account_id=? AND l.status<>'cancelled' ORDER BY l.id`,
      [acc.id],
    );

    for (const l of ls) {
      if (l.disbursed_on > to) continue;
      const [pays] = await pool.query(
        `SELECT p.pay_date, p.amount, p.principal, p.interest, v.voucher_no
         FROM loan_payments p JOIN vouchers v ON v.id=p.voucher_id
         WHERE p.loan_id=? AND p.is_void=0 ORDER BY p.pay_date, p.id`,
        [l.id],
      );

      const totalC = c(l.total_payable);
      let cum = 0,
        paidBefore = 0,
        pRange = 0,
        iRange = 0,
        aRange = 0;
      const rows = [];
      if (l.disbursed_on >= from) {
        rows.push({
          date: l.disbursed_on,
          ref: l.loan_no,
          description: "Loan disbursed",
          amount: null,
          principal: null,
          interest: null,
          outstanding: totalC / 100,
        });
      }
      for (const p of pays) {
        if (p.pay_date > to) break;
        cum += c(p.amount);
        if (p.pay_date < from) {
          paidBefore += c(p.amount);
          continue;
        }
        aRange += c(p.amount);
        pRange += c(p.principal);
        iRange += c(p.interest);
        rows.push({
          date: p.pay_date,
          ref: p.voucher_no,
          description: "Installment received",
          amount: Number(p.amount),
          principal: Number(p.principal),
          interest: Number(p.interest),
          outstanding: (totalC - cum) / 100,
        });
      }
      loans.push({
        loan_no: l.loan_no,
        status: l.status,
        disbursed_on: l.disbursed_on,
        principal: Number(l.principal),
        interest_amount: Number(l.interest_amount),
        total_payable: Number(l.total_payable),
        installment_count: l.installment_count,
        regular_installment: Number(l.regular_installment),
        last_installment: Number(l.last_installment),
        paid_total: Number(l.paid_total),
        outstanding: (totalC - c(l.paid_total)) / 100,
        due_now: Math.max(0, Number(l.due_now)),
        opening_outstanding:
          l.disbursed_on < from ? (totalC - paidBefore) / 100 : null,
        range_paid: aRange / 100,
        range_principal: pRange / 100,
        range_interest: iRange / 100,
        rows,
      });
    }
  }

  res.json({
    client: {
      client_code: client.client_code,
      name: client.name,
      father_or_husband: client.father_or_husband,
      phone: client.phone,
    },
    account: {
      id: acc.id,
      product_name: acc.product_name,
      product_code: acc.product_code,
      product_type: acc.product_type,
      collection_type: acc.collection_type,
      group_code: acc.group_code,
      group_name: acc.group_name,
      member_no: acc.member_no,
      opened_on: acc.opened_on,
      status: acc.status,
      deposit_amount: acc.deposit_amount,
      maturity_date: acc.maturity_date,
      maturity_amount: acc.maturity_amount,
    },
    from,
    to,
    savings: {
      opening_mandatory: c(ob.m) / 100,
      opening_additional: c(ob.ad) / 100,
      opening: (c(ob.m) + c(ob.ad)) / 100,
      rows: savingsRows,
      deposit_mandatory: depM / 100,
      deposit_additional: depA / 100,
      withdrawn_mandatory: wdM / 100,
      withdrawn_additional: wdA / 100,
      closing_mandatory: mBal / 100,
      closing_additional: aBal / 100,
      closing: (mBal + aBal) / 100,
      current_balance: Number(acc.savings_balance),
    },
    loans,
  });
});

export default router;
