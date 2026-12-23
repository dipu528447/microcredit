import { memo, useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Grid,
  Input,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from "antd";
import { SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import ResponsiveTable from "../components/ResponsiveTable";
import CollectionSheetTab from "../components/CollectionSheetTab";
import CollectionSummaryTab from "../components/CollectionSummaryTab";
import FeeList from "../components/FeeList";

const FMT = "YYYY-MM-DD";
const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const num = (x) => Number(x) || 0;
const errMsg = (e) => e.response?.data?.message || "Something went wrong";
const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const DAY_NAME = {
  sun: "Sunday",
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
};
const noFuture = (d) => d && d.isAfter(dayjs(), "day");
const redText = (v) =>
  v > 0 ? (
    <span style={{ color: "#cf1322" }}>{fmt(v)}</span>
  ) : (
    <span style={{ color: "#bbb" }}>-</span>
  );

/* ------------------------- entry widgets ------------------------- */

// Moves to the same box in another row (Enter or arrow keys)
const move = (field, from, dir, total) => {
  for (let j = from + dir; j >= 0 && j < total; j += dir) {
    const el = document.querySelector(`[data-nav="${field}-${j}"]`);
    if (el) {
      el.focus();
      return;
    }
  }
};

function AmountInput({ field, index, total, value, onChange, over }) {
  return (
    <input
      data-nav={`${field}-${index}`}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value ?? ""}
      placeholder="0"
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const v = e.target.value;
        if (/^\d*\.?\d{0,2}$/.test(v)) onChange(v);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === "ArrowDown") {
          e.preventDefault();
          move(field, index, 1, total);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          move(field, index, -1, total);
        }
      }}
      style={{
        width: "100%",
        minWidth: 0,
        height: 30,
        textAlign: "right",
        padding: "0 6px",
        borderRadius: 6,
        border: `1px solid ${over ? "#ff4d4f" : "#d9d9d9"}`,
        background: over ? "#fff2f0" : "#fff",
        outline: "none",
      }}
    />
  );
}

const FullBtn = ({ onClick }) => (
  <button
    type="button"
    tabIndex={-1}
    onClick={onClick}
    style={{
      height: 30,
      padding: "0 8px",
      border: "1px solid #d9d9d9",
      background: "#fafafa",
      borderRadius: 6,
      cursor: "pointer",
      fontSize: 12,
      flex: "none",
    }}
  >
    Full
  </button>
);

const mandCell = (r, i, v, ctx) => {
  if (r.collected_today > 0)
    return (
      <Tag color="success" style={{ margin: 0 }}>
        Collected {fmt(r.collected_today)}
      </Tag>
    );
  const over = r.remaining != null && num(v?.s) > r.remaining + 0.001;
  return (
    <div style={{ display: "flex", gap: 4 }}>
      <AmountInput
        field="s"
        index={i}
        total={ctx.total}
        value={v?.s}
        over={over}
        onChange={(x) => ctx.setAmt(r.account_id, "s", x)}
      />
      {ctx.fullMandatory && r.payable > 0 && (
        <FullBtn
          onClick={() => ctx.setAmt(r.account_id, "s", String(r.payable))}
        />
      )}
    </div>
  );
};

const addCell = (r, i, v, ctx) => (
  <AmountInput
    field="a"
    index={i}
    total={ctx.total}
    value={v?.a}
    onChange={(x) => ctx.setAmt(r.account_id, "a", x)}
  />
);

const loanCell = (r, i, v, ctx) => {
  if (!r.loan) return <span style={{ color: "#bbb" }}>-</span>;
  if (r.loan.paid_today > 0)
    return (
      <Tag color="success" style={{ margin: 0 }}>
        Collected {fmt(r.loan.paid_today)}
      </Tag>
    );
  const over = num(v?.l) > r.loan.outstanding + 0.001;
  return (
    <div style={{ display: "flex", gap: 4 }}>
      <AmountInput
        field="l"
        index={i}
        total={ctx.total}
        value={v?.l}
        over={over}
        onChange={(x) => ctx.setAmt(r.account_id, "l", x)}
      />
      {r.loan.payable > 0 && (
        <FullBtn
          onClick={() => ctx.setAmt(r.account_id, "l", String(r.loan.payable))}
        />
      )}
    </div>
  );
};

const memberCell = (r) => (
  <div style={{ wordBreak: "break-word" }}>
    <b>
      {r.member_no ? `${r.member_no} - ` : ""}
      {r.name}
    </b>
    {r.loan && (
      <Tag color="blue" style={{ marginLeft: 6, marginRight: 0 }}>
        Loan
      </Tag>
    )}
    <div style={{ color: "#888", fontSize: 11 }}>{r.client_code}</div>
  </div>
);

const isEntered = (v) => num(v?.s) > 0 || num(v?.a) > 0 || num(v?.l) > 0;

const EntryRow = memo(function EntryRow({ cols, r, i, v, ctx }) {
  return (
    <tr style={{ background: isEntered(v) ? "#f6ffed" : undefined }}>
      {cols.map((c) => (
        <td
          key={c.key}
          style={{
            padding: "4px 6px",
            textAlign: c.align || "left",
            verticalAlign: "middle",
            borderBottom: "1px solid #f0f0f0",
          }}
        >
          {c.render(r, i, v, ctx)}
        </td>
      ))}
    </tr>
  );
});

const MemberCard = memo(function MemberCard({ kind, r, i, v, ctx }) {
  const lab = { fontSize: 11, color: "#888", marginBottom: 2 };
  return (
    <div
      style={{
        border: "1px solid #f0f0f0",
        borderRadius: 8,
        padding: 10,
        background: isEntered(v) ? "#f6ffed" : "#fff",
      }}
    >
      {memberCell(r)}
      <div style={{ fontSize: 12, color: "#555", margin: "4px 0 8px" }}>
        {kind === "fdr"
          ? `Deposit ${fmt(r.demand)}`
          : `Total savings ${fmt(r.savings_balance)}`}
        {kind === "dps" &&
          ` | Installment ${fmt(r.demand)} | Arrears ${fmt(r.arrears)} | Payable ${fmt(r.payable)}`}
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: kind === "general" ? "1fr 1fr" : "1fr",
          gap: 8,
        }}
      >
        <div>
          <div style={lab}>{kind === "general" ? "Mandatory" : "Received"}</div>
          {mandCell(r, i, v, ctx)}
        </div>
        {kind === "general" && (
          <div>
            <div style={lab}>Additional</div>
            {addCell(r, i, v, ctx)}
          </div>
        )}
      </div>
      {r.loan && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 12, color: "#555", marginBottom: 4 }}>
            Loan: installment {fmt(r.loan.installment)} | overdue{" "}
            {redText(r.loan.arrears)} | payable <b>{fmt(r.loan.payable)}</b>
          </div>
          {loanCell(r, i, v, ctx)}
        </div>
      )}
    </div>
  );
});

/* ------------------------- Collection entry ------------------------- */

function CollectionEntry() {
  const qc = useQueryClient();
  const screens = Grid.useBreakpoint();
  const wide = !!screens.md;
  const [date, setDate] = useState(dayjs());
  const [productId, setProductId] = useState();
  const [groupId, setGroupId] = useState();
  const [amounts, setAmounts] = useState({}); // { accountId: { s, a, l } as text }
  const [search, setSearch] = useState("");
  const [view, setView] = useState("all");
  const [note, setNote] = useState("");

  const { data: products = [] } = useQuery({
    queryKey: ["products", "active"],
    queryFn: async () =>
      (await api.get("/products", { params: { status: "active" } })).data,
  });
  const product = products.find((p) => p.id === productId);
  const needsGroup = !!product?.requires_group;

  const { data: groups = [] } = useQuery({
    queryKey: ["groups", "voucher", productId],
    queryFn: async () =>
      (
        await api.get("/groups", {
          params: { product_id: productId, status: "active" },
        })
      ).data,
    enabled: needsGroup,
  });
  const group = groups.find((g) => g.id === groupId);

  const ready = !!product && (!needsGroup || !!groupId);
  const dateStr = date.format(FMT);

  const {
    data: sheet,
    isFetching,
    error,
  } = useQuery({
    queryKey: ["sheet", productId, groupId ?? null, dateStr],
    queryFn: async () =>
      (
        await api.get("/vouchers/sheet", {
          params: { product_id: productId, group_id: groupId, date: dateStr },
        })
      ).data,
    enabled: ready,
  });
  const all = sheet?.rows ?? [];
  const isDps = product?.product_type === "dps";
  const isFdr = product?.product_type === "fdr";
  const isGeneral = product?.product_type === "general";
  const kind = isGeneral ? "general" : isDps ? "dps" : "fdr";
  const loanMembers = all.filter((r) => r.loan).length;

  const q = search.trim().toLowerCase();
  const rows = all
    .filter((r) => view === "all" || (view === "loan" ? !!r.loan : !r.loan))
    .filter(
      (r) =>
        !q ||
        `${r.name} ${r.client_code} ${r.member_no ?? ""}`
          .toLowerCase()
          .includes(q),
    );

  const setAmt = useCallback(
    (id, k, val) => setAmounts((a) => ({ ...a, [id]: { ...a[id], [k]: val } })),
    [],
  );
  const ctx = useMemo(
    () => ({ setAmt, total: rows.length, fullMandatory: !isGeneral }),
    [setAmt, rows.length, isGeneral],
  );

  const val = (id, k) => num(amounts[id]?.[k]);
  const entered = all.filter((r) => isEntered(amounts[r.account_id]));
  const mTotal = entered.reduce((s, r) => s + val(r.account_id, "s"), 0);
  const aTotal = entered.reduce((s, r) => s + val(r.account_id, "a"), 0);
  const lTotal = entered.reduce((s, r) => s + val(r.account_id, "l"), 0);
  const payS = all
    .filter((r) => !r.collected_today)
    .reduce((s, r) => s + r.payable, 0);
  const payL = all
    .filter((r) => r.loan && !r.loan.paid_today)
    .reduce((s, r) => s + r.loan.payable, 0);

  const hasInvalid = entered.some(
    (r) =>
      (r.remaining != null && val(r.account_id, "s") > r.remaining + 0.001) ||
      (r.loan && val(r.account_id, "l") > r.loan.outstanding + 0.001),
  );

  const fillAll = () => {
    const next = {};
    all.forEach((r) => {
      next[r.account_id] = {
        s: !r.collected_today && r.payable > 0 ? String(r.payable) : "",
        a: "",
        l:
          r.loan && !r.loan.paid_today && r.loan.payable > 0
            ? String(r.loan.payable)
            : "",
      };
    });
    setAmounts(next);
  };

  const save = useMutation({
    mutationFn: (body) => api.post("/vouchers", body),
    onSuccess: ({ data }) => {
      message.success(
        `Voucher ${data.voucher_no} saved. Mandatory ${fmt(data.mandatory)}, additional ${fmt(data.additional)}, loan ${fmt(data.loan)}`,
      );
      setAmounts({});
      setNote("");
      [
        "sheet",
        "vouchers",
        "client",
        "loans",
        "voucher-fees",
        "collection-summary",
      ].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const submit = () =>
    Modal.confirm({
      title: "Save this voucher?",
      content: `${entered.length} members. Mandatory ${fmt(mTotal)} + additional ${fmt(aTotal)} + loan ${fmt(lTotal)} = ${fmt(mTotal + aTotal + lTotal)}. It cannot be edited, only cancelled by a manager.`,
      okText: "Save voucher",
      onOk: () =>
        save
          .mutateAsync({
            product_id: productId,
            group_id: needsGroup ? groupId : null,
            voucher_date: dateStr,
            note: note || null,
            lines: entered.map((r) => ({
              account_id: r.account_id,
              savings: val(r.account_id, "s"),
              additional: val(r.account_id, "a"),
              loan: val(r.account_id, "l"),
            })),
          })
          .catch(() => {}),
    });

  const meetingWarning =
    product?.collection_type === "weekly" &&
    group?.meeting_day &&
    date.day() !== DAY_INDEX[group.meeting_day];

  // columns of the desktop table: widths add up to 100%, so nothing scrolls sideways
  const cols = useMemo(() => {
    const n = { key: "n", title: "#", width: "4%", render: (r, i) => i + 1 };
    if (kind === "general")
      return [
        n,
        {
          key: "m",
          title: "Member",
          width: "25%",
          render: (r) => memberCell(r),
        },
        {
          key: "sv",
          title: "Total savings",
          width: "11%",
          align: "right",
          render: (r) => (
            <span>
              <b>{fmt(r.savings_balance)}</b>
              <div style={{ color: "#888", fontSize: 11 }}>
                M {fmt(r.mandatory_balance)} | A {fmt(r.additional_balance)}
              </div>
            </span>
          ),
        },
        {
          key: "s",
          title: "Mandatory received",
          width: "12%",
          render: mandCell,
        },
        {
          key: "a",
          title: "Additional received",
          width: "12%",
          render: addCell,
        },
        {
          key: "li",
          title: "Loan installment",
          width: "8%",
          align: "right",
          render: (r) => (r.loan ? fmt(r.loan.installment) : "-"),
        },
        {
          key: "lo",
          title: "Loan overdue",
          width: "8%",
          align: "right",
          render: (r) => (r.loan ? redText(r.loan.arrears) : "-"),
        },
        {
          key: "lp",
          title: "Loan payable",
          width: "8%",
          align: "right",
          render: (r) => (r.loan ? <b>{fmt(r.loan.payable)}</b> : "-"),
        },
        { key: "l", title: "Loan received", width: "12%", render: loanCell },
      ];
    if (kind === "dps")
      return [
        n,
        {
          key: "m",
          title: "Member",
          width: "30%",
          render: (r) => memberCell(r),
        },
        {
          key: "sv",
          title: "Savings balance",
          width: "14%",
          align: "right",
          render: (r) => <b>{fmt(r.savings_balance)}</b>,
        },
        {
          key: "d",
          title: "Installment",
          width: "12%",
          align: "right",
          render: (r) => fmt(r.demand),
        },
        {
          key: "ar",
          title: "Arrears",
          width: "12%",
          align: "right",
          render: (r) => redText(r.arrears),
        },
        {
          key: "p",
          title: "Payable",
          width: "12%",
          align: "right",
          render: (r) => <b>{fmt(r.payable)}</b>,
        },
        { key: "s", title: "Received", width: "16%", render: mandCell },
      ];
    return [
      n,
      { key: "m", title: "Member", width: "40%", render: (r) => memberCell(r) },
      {
        key: "d",
        title: "Deposit",
        width: "20%",
        align: "right",
        render: (r) => fmt(r.demand),
      },
      { key: "s", title: "Received", width: "36%", render: mandCell },
    ];
  }, [kind]);

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={6}>
          <DatePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            allowClear={false}
            value={date}
            disabledDate={noFuture}
            onChange={(d) => {
              setDate(d);
              setAmounts({});
            }}
          />
        </Col>
        <Col xs={24} md={9}>
          <Select
            style={{ width: "100%" }}
            placeholder="Product"
            value={productId}
            options={products.map((p) => ({
              value: p.id,
              label: `${p.name} (${p.code})`,
            }))}
            onChange={(v) => {
              setProductId(v);
              setGroupId(undefined);
              setAmounts({});
              setView("all");
            }}
          />
        </Col>
        {needsGroup && (
          <Col xs={24} md={9}>
            <Select
              style={{ width: "100%" }}
              placeholder="Group"
              value={groupId}
              showSearch
              optionFilterProp="label"
              options={groups.map((g) => ({
                value: g.id,
                label: `${g.code} - ${g.name}`,
              }))}
              onChange={(v) => {
                setGroupId(v);
                setAmounts({});
              }}
            />
          </Col>
        )}
      </Row>

      {meetingWarning && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={`This group meets on ${DAY_NAME[group.meeting_day]}, but the selected date is ${date.format("dddd")}.`}
        />
      )}
      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={errMsg(error)}
        />
      )}
      {!ready && (
        <Alert
          type="info"
          showIcon
          message="Select the date, product and group to load the collection sheet."
        />
      )}

      {ready && sheet && (
        <>
          <Row gutter={[8, 8]} style={{ marginBottom: 8 }} align="middle">
            <Col xs={24} md={8}>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="Search name, code or member no"
                onChange={(e) => setSearch(e.target.value)}
              />
            </Col>
            {isGeneral && (
              <Col xs={24} md={9}>
                <Segmented
                  block
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "all", label: `All (${all.length})` },
                    { value: "loan", label: `With loan (${loanMembers})` },
                    {
                      value: "savings",
                      label: `Savings only (${all.length - loanMembers})`,
                    },
                  ]}
                />
              </Col>
            )}
            <Col xs={24} md={7}>
              <Space wrap>
                <Button onClick={fillAll}>Fill all</Button>
                <Button onClick={() => setAmounts({})}>Clear</Button>
              </Space>
            </Col>
          </Row>
          <div style={{ marginBottom: 8, color: "#555", fontSize: 13 }}>
            {all.length} members
            {!isGeneral && (
              <>
                {" "}
                | payable <b>{fmt(payS)}</b>
              </>
            )}
            {isGeneral && (
              <>
                {" "}
                | loan payable <b>{fmt(payL)}</b>
              </>
            )}
            <span style={{ color: "#aaa" }}>
              {" "}
              | Enter or the arrow keys move to the next member
            </span>
          </div>

          {rows.length === 0 && (
            <Alert type="warning" showIcon message="No members match." />
          )}

          {wide ? (
            rows.length > 0 && (
              <table
                style={{
                  width: "100%",
                  tableLayout: "fixed",
                  borderCollapse: "collapse",
                  fontSize: 13,
                  opacity: isFetching ? 0.6 : 1,
                }}
              >
                <colgroup>
                  {cols.map((c) => (
                    <col key={c.key} style={{ width: c.width }} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    {cols.map((c) => (
                      <th
                        key={c.key}
                        style={{
                          position: "sticky",
                          top: 64,
                          zIndex: 3,
                          background: "#fafafa",
                          padding: "6px",
                          textAlign: c.align || "left",
                          fontWeight: 600,
                          borderBottom: "2px solid #e8e8e8",
                        }}
                      >
                        {c.title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <EntryRow
                      key={r.account_id}
                      cols={cols}
                      r={r}
                      i={i}
                      v={amounts[r.account_id]}
                      ctx={ctx}
                    />
                  ))}
                </tbody>
              </table>
            )
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {rows.map((r, i) => (
                <MemberCard
                  key={r.account_id}
                  kind={kind}
                  r={r}
                  i={i}
                  v={amounts[r.account_id]}
                  ctx={ctx}
                />
              ))}
            </div>
          )}

          <div
            style={{
              position: "sticky",
              bottom: 0,
              zIndex: 5,
              background: "#fff",
              padding: 12,
              marginTop: 12,
              borderTop: "1px solid #eee",
              display: "flex",
              gap: 8,
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
            }}
          >
            <div>
              <b>Total: {fmt(mTotal + aTotal + lTotal)}</b>
              <span style={{ color: "#888" }}>
                {" "}
                (mandatory {fmt(mTotal)}
                {isGeneral
                  ? `, additional ${fmt(aTotal)}, loan ${fmt(lTotal)}`
                  : ""}{" "}
                | {entered.length} members)
              </span>
              {hasInvalid && (
                <div style={{ color: "#cf1322", fontSize: 12 }}>
                  Some amounts are more than allowed (shown in red).
                </div>
              )}
            </div>
            <Space wrap>
              <Input
                style={{ width: 180 }}
                maxLength={255}
                placeholder="Note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button
                type="primary"
                size="large"
                disabled={entered.length === 0 || hasInvalid}
                loading={save.isPending}
                onClick={submit}
              >
                Save voucher
              </Button>
            </Space>
          </div>
        </>
      )}
    </>
  );
}

/* --------------------------- Voucher list --------------------------- */

function VoucherList() {
  const { user } = useAuth();
  const canCancel = ["admin", "manager"].includes(user.role);
  const qc = useQueryClient();
  const [range, setRange] = useState([dayjs().subtract(6, "day"), dayjs()]);
  const [productId, setProductId] = useState();
  const [status, setStatus] = useState();
  const [viewId, setViewId] = useState(null);
  const [cancelRow, setCancelRow] = useState(null);
  const [reason, setReason] = useState("");
  const [view, setView] = useState("vouchers");

  const { data: products = [] } = useQuery({
    queryKey: ["products", "active"],
    queryFn: async () =>
      (await api.get("/products", { params: { status: "active" } })).data,
  });

  const params = {
    from: range?.[0]?.format(FMT),
    to: range?.[1]?.format(FMT),
    product_id: productId,
    status,
  };
  const { data = [], isFetching } = useQuery({
    queryKey: ["vouchers", params],
    queryFn: async () => (await api.get("/vouchers", { params })).data,
  });
  const { data: detail } = useQuery({
    queryKey: ["voucher", viewId],
    queryFn: async () => (await api.get(`/vouchers/${viewId}`)).data,
    enabled: !!viewId,
  });

  const cancel = useMutation({
    mutationFn: () => api.post(`/vouchers/${cancelRow.id}/cancel`, { reason }),
    onSuccess: () => {
      message.success("Voucher cancelled");
      setCancelRow(null);
      setReason("");
      ["vouchers", "sheet", "loans", "client"].forEach((k) =>
        qc.invalidateQueries({ queryKey: [k] }),
      );
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const columns = [
    { title: "Voucher", dataIndex: "voucher_no", key: "no" },
    {
      title: "Date",
      dataIndex: "voucher_date",
      key: "date",
      render: (d) => dayjs(d).format("DD MMM YYYY"),
    },
    { title: "Product", dataIndex: "product_name", key: "prod" },
    {
      title: "Group",
      dataIndex: "group_code",
      key: "grp",
      render: (c, r) => (c ? `${c} - ${r.group_name}` : "-"),
    },
    { title: "Members", dataIndex: "member_count", key: "cnt" },
    {
      title: "Mandatory",
      key: "mv",
      render: (_, r) => fmt(r.savings_total - r.additional_total),
    },
    {
      title: "Additional",
      dataIndex: "additional_total",
      key: "ad",
      render: fmt,
    },
    { title: "Loan", dataIndex: "loan_total", key: "ln", render: fmt },
    {
      title: "Total",
      dataIndex: "total",
      key: "total",
      render: (t) => <b>{fmt(t)}</b>,
    },
    { title: "Entered by", dataIndex: "entered_by", key: "by" },
    {
      title: "Status",
      dataIndex: "status",
      key: "st",
      render: (s) => (
        <Tag color={s === "posted" ? "success" : "error"}>
          {s === "posted" ? "Posted" : "Cancelled"}
        </Tag>
      ),
    },
    {
      title: "",
      key: "act",
      render: (_, r) => (
        <Space wrap>
          <Button size="small" onClick={() => setViewId(r.id)}>
            View
          </Button>
          {canCancel && r.status === "posted" && (
            <Button
              size="small"
              danger
              onClick={() => {
                setReason("");
                setCancelRow(r);
              }}
            >
              Cancel
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <>
      <Segmented
        style={{ marginBottom: 12 }}
        value={view}
        onChange={setView}
        options={[
          { value: "vouchers", label: "Vouchers" },
          { value: "fees", label: "Fees" },
        ]}
      />
      <Row gutter={[8, 8]} style={{ marginBottom: 16 }}>
        <Col xs={24} md={9}>
          <DatePicker.RangePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            value={range}
            allowClear={false}
            onChange={setRange}
          />
        </Col>
        <Col xs={12} md={8}>
          <Select
            allowClear
            placeholder="Product"
            style={{ width: "100%" }}
            onChange={setProductId}
            options={products.map((p) => ({ value: p.id, label: p.name }))}
          />
        </Col>
        <Col xs={12} md={7}>
          <Select
            allowClear
            placeholder="Status"
            style={{ width: "100%" }}
            onChange={setStatus}
            options={[
              { value: "posted", label: "Posted" },
              { value: "cancelled", label: "Cancelled" },
            ]}
          />
        </Col>
      </Row>

      {view === "vouchers" ? (
        <ResponsiveTable
          columns={columns}
          data={data}
          loading={isFetching}
          compact
        />
      ) : (
        <FeeList range={range} productId={productId} />
      )}

      <Modal
        open={!!viewId}
        onCancel={() => setViewId(null)}
        footer={null}
        width={760}
        title={
          detail
            ? `${detail.voucher.voucher_no} | ${dayjs(detail.voucher.voucher_date).format("DD MMM YYYY")}`
            : "Voucher"
        }
      >
        {detail && (
          <>
            <p>
              {detail.voucher.product_name}
              {detail.voucher.group_code
                ? ` | ${detail.voucher.group_code} - ${detail.voucher.group_name}`
                : ""}
              {" | "}savings {fmt(detail.voucher.savings_total)} + loan{" "}
              {fmt(detail.voucher.loan_total)} ={" "}
              <b>{fmt(detail.voucher.total)}</b>
            </p>
            {detail.voucher.status === "cancelled" && (
              <Alert
                type="error"
                showIcon
                style={{ marginBottom: 8 }}
                message={`Cancelled: ${detail.voucher.cancel_reason}`}
              />
            )}
            <Table
              size="small"
              rowKey="account_id"
              pagination={false}
              dataSource={detail.lines}
              columns={[
                {
                  title: "No",
                  dataIndex: "member_no",
                  render: (v) => v || "-",
                },
                { title: "Code", dataIndex: "client_code" },
                { title: "Name", dataIndex: "name" },
                {
                  title: "Mandatory",
                  dataIndex: "mandatory",
                  align: "right",
                  render: fmt,
                },
                {
                  title: "Additional",
                  dataIndex: "additional",
                  align: "right",
                  render: fmt,
                },
                {
                  title: "Loan",
                  dataIndex: "loan",
                  align: "right",
                  render: fmt,
                },
              ]}
            />
          </>
        )}
      </Modal>

      <Modal
        open={!!cancelRow}
        title={`Cancel ${cancelRow?.voucher_no}`}
        okText="Cancel voucher"
        okButtonProps={{ danger: true }}
        cancelText="Keep it"
        confirmLoading={cancel.isPending}
        onCancel={() => setCancelRow(null)}
        onOk={() =>
          reason.trim().length >= 3
            ? cancel.mutate()
            : message.warning("Enter the reason")
        }
      >
        <p>
          This reverses the savings, the loan installments and the accounting
          entry. The voucher stays in the list as cancelled.
        </p>
        <Input.TextArea
          rows={3}
          maxLength={255}
          placeholder="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Modal>
    </>
  );
}

export default function Voucher() {
  return (
    <Card title="Credit Voucher">
      <Tabs
        items={[
          {
            key: "entry",
            label: "Collection entry",
            children: <CollectionEntry />,
          },
          {
            key: "sheet",
            label: "Collection sheet (print)",
            children: <CollectionSheetTab />,
          },
          { key: "list", label: "Voucher list", children: <VoucherList /> },
          {
            key: "summary",
            label: "Collection summary",
            children: <CollectionSummaryTab />,
          },
        ]}
      />
    </Card>
  );
}
