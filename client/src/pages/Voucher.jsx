import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Input,
  InputNumber,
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
import FeeList from "../components/FeeList";
import { SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import ResponsiveTable from "../components/ResponsiveTable";
import CollectionSheetTab from "../components/CollectionSheetTab";
import CollectionSummaryTab from "../components/CollectionSummaryTab";

const FMT = "YYYY-MM-DD";
const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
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
const red = (v) =>
  v > 0 ? <span style={{ color: "#cf1322" }}>{fmt(v)}</span> : "-";

/* ------------------------- Collection entry ------------------------- */

function CollectionEntry() {
  const qc = useQueryClient();
  const [date, setDate] = useState(dayjs());
  const [productId, setProductId] = useState();
  const [groupId, setGroupId] = useState();
  const [amounts, setAmounts] = useState({}); // { accountId: { s: mandatory, a: additional, l: loan } }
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

  const val = (id, k) => Number(amounts[id]?.[k]) || 0;
  const setAmt = (id, k, v) =>
    setAmounts((a) => ({ ...a, [id]: { ...a[id], [k]: v } }));

  const entered = all.filter(
    (r) =>
      val(r.account_id, "s") > 0 ||
      val(r.account_id, "a") > 0 ||
      val(r.account_id, "l") > 0,
  );
  const mTotal = entered.reduce((s, r) => s + val(r.account_id, "s"), 0);
  const aTotal = entered.reduce((s, r) => s + val(r.account_id, "a"), 0);
  const lTotal = entered.reduce((s, r) => s + val(r.account_id, "l"), 0);
  const payS = all
    .filter((r) => !r.collected_today)
    .reduce((s, r) => s + r.payable, 0);
  const payL = all
    .filter((r) => r.loan && !r.loan.paid_today)
    .reduce((s, r) => s + r.loan.payable, 0);

  const fillAll = () => {
    const next = {};
    all.forEach((r) => {
      next[r.account_id] = {
        s: !r.collected_today && r.payable > 0 ? r.payable : null,
        a: null,
        l:
          r.loan && !r.loan.paid_today && r.loan.payable > 0
            ? r.loan.payable
            : null,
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
      ["sheet", "vouchers", "client", "loans"].forEach((k) =>
        qc.invalidateQueries({ queryKey: [k] }),
      );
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

  const columns = [
    {
      title: "Member",
      dataIndex: "name",
      key: "name",
      render: (n, r) => (
        <span>
          {r.member_no ? `${r.member_no} - ` : ""}
          {n}
          {r.loan && (
            <Tag color="blue" style={{ marginLeft: 6 }}>
              Loan
            </Tag>
          )}
          <div style={{ color: "#888", fontSize: 12 }}>{r.client_code}</div>
        </span>
      ),
    },
    {
      title: "Total savings",
      key: "bal",
      render: (_, r) => (
        <span>
          <b>{fmt(r.savings_balance)}</b>
          {isGeneral && (
            <div style={{ color: "#888", fontSize: 12 }}>
              Mandatory {fmt(r.mandatory_balance)} | Additional{" "}
              {fmt(r.additional_balance)}
            </div>
          )}
        </span>
      ),
    },
    {
      title: isDps ? "Installment" : isFdr ? "Deposit" : "Mandatory demand",
      dataIndex: "demand",
      key: "demand",
      render: fmt,
    },
    ...(isDps
      ? [{ title: "Arrears", dataIndex: "arrears", key: "arr", render: red }]
      : []),
    {
      title: isGeneral ? "Mandatory payable" : "Payable",
      dataIndex: "payable",
      key: "payable",
      render: (p) => <b>{fmt(p)}</b>,
    },
    {
      title: isGeneral ? "Mandatory received" : "Received",
      key: "sin",
      render: (_, r) =>
        r.collected_today > 0 ? (
          <Tag color="success">Collected {fmt(r.collected_today)}</Tag>
        ) : (
          <Space.Compact>
            <InputNumber
              style={{ width: 110 }}
              min={0}
              max={r.remaining ?? undefined}
              precision={2}
              inputMode="decimal"
              value={amounts[r.account_id]?.s}
              onChange={(v) => setAmt(r.account_id, "s", v)}
            />
            <Button
              disabled={r.payable <= 0}
              onClick={() => setAmt(r.account_id, "s", r.payable)}
            >
              Full
            </Button>
          </Space.Compact>
        ),
    },
    ...(isGeneral
      ? [
          {
            title: "Additional received",
            key: "ain",
            render: (_, r) => (
              <InputNumber
                style={{ width: 120 }}
                min={0}
                precision={2}
                inputMode="decimal"
                value={amounts[r.account_id]?.a}
                onChange={(v) => setAmt(r.account_id, "a", v)}
              />
            ),
          },
          {
            title: "Loan installment",
            key: "li",
            render: (_, r) => (r.loan ? fmt(r.loan.installment) : "-"),
          },
          {
            title: "Loan overdue",
            key: "lo",
            render: (_, r) => (r.loan ? red(r.loan.arrears) : "-"),
          },
          {
            title: "Loan payable",
            key: "lp",
            render: (_, r) => (r.loan ? <b>{fmt(r.loan.payable)}</b> : "-"),
          },
          {
            title: "Loan received",
            key: "lin",
            render: (_, r) => {
              if (!r.loan) return "-";
              if (r.loan.paid_today > 0)
                return (
                  <Tag color="success">Collected {fmt(r.loan.paid_today)}</Tag>
                );
              return (
                <Space.Compact>
                  <InputNumber
                    style={{ width: 110 }}
                    min={0}
                    max={r.loan.outstanding}
                    precision={2}
                    inputMode="decimal"
                    value={amounts[r.account_id]?.l}
                    onChange={(v) => setAmt(r.account_id, "l", v)}
                  />
                  <Button
                    disabled={r.loan.payable <= 0}
                    onClick={() => setAmt(r.account_id, "l", r.loan.payable)}
                  >
                    Full
                  </Button>
                </Space.Compact>
              );
            },
          },
        ]
      : []),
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
          <Row gutter={[8, 8]} style={{ marginBottom: 12 }} align="middle">
            <Col xs={24} md={8}>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="Search name, code or member no"
                onChange={(e) => setSearch(e.target.value)}
              />
            </Col>
            {isGeneral && (
              <Col xs={24} md={8}>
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
            <Col xs={24} md={8}>
              <Space wrap>
                <Button onClick={fillAll}>Fill all payable</Button>
                <Button onClick={() => setAmounts({})}>Clear</Button>
              </Space>
            </Col>
          </Row>
          <div style={{ marginBottom: 8, color: "#555" }}>
            {all.length} members | {isGeneral ? "mandatory" : "savings"} payable{" "}
            <b>{fmt(payS)}</b>
            {isGeneral && (
              <>
                {" "}
                | loan payable <b>{fmt(payL)}</b>
              </>
            )}
          </div>

          <ResponsiveTable
            columns={columns}
            data={rows}
            rowKey="account_id"
            loading={isFetching}
          />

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
                disabled={entered.length === 0}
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

       {view === 'vouchers'
        ? <ResponsiveTable columns={columns} data={data} loading={isFetching} />
        : <FeeList range={range} productId={productId} />}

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
              scroll={{ x: "max-content" }}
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
