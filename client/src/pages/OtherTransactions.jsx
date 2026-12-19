import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Tabs,
  Tag,
  message,
} from "antd";
import { PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import ResponsiveTable from "../components/ResponsiveTable";

const FMT = "YYYY-MM-DD";
const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const errMsg = (e) => e.response?.data?.message || "Something went wrong";
const noFuture = (d) => d && d.isAfter(dayjs(), "day");
const KIND_LABEL = {
  income: "Income",
  expense: "Expense",
  loan_received: "Loan received",
  loan_repaid: "Loan repayment",
};
const KIND_COLOR = {
  income: "green",
  expense: "red",
  loan_received: "blue",
  loan_repaid: "orange",
};
const refreshKeys = ["other-txns", "banks", "bank-ledger", "txn-categories"];

/* ------------------- create / edit an income or expense head ------------------- */

function HeadModal({ open, editing, fixedKind, onClose, onSaved }) {
  const qc = useQueryClient();
  const [form] = Form.useForm();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(
      editing ?? { kind: fixedKind || "income", is_active: true },
    );
  }, [open, editing, fixedKind, form]);

  const save = useMutation({
    mutationFn: (v) =>
      editing
        ? api.put(`/other-txn/categories/${editing.id}`, v)
        : api.post("/other-txn/categories", v),
    onSuccess: ({ data }) => {
      message.success("Saved");
      qc.invalidateQueries({ queryKey: ["txn-categories"] });
      onSaved?.(editing ? editing.id : data.id);
    },
    onError: (e) => message.error(errMsg(e)),
  });

  return (
    <Modal
      open={open}
      forceRender
      title={editing ? `Edit ${editing.name}` : "New head"}
      okText="Save"
      confirmLoading={save.isPending}
      onCancel={onClose}
      onOk={async () => {
        const v = await form.validateFields();
        save.mutate(
          editing
            ? { name: v.name, is_active: v.is_active }
            : { name: v.name, kind: v.kind },
        );
      }}
    >
      <Form form={form} layout="vertical">
        <Form.Item
          name="name"
          label="Head name"
          rules={[{ required: true, min: 2, message: "Enter the head name" }]}
        >
          <Input maxLength={100} placeholder="For example: Electricity bill" />
        </Form.Item>
        {!editing && (
          <Form.Item
            name="kind"
            label="Type"
            rules={[{ required: true }]}
            extra="A ledger account is created automatically, so it appears in the reports."
          >
            <Select
              disabled={!!fixedKind}
              options={[
                { value: "income", label: "Income head" },
                { value: "expense", label: "Expense head" },
              ]}
            />
          </Form.Item>
        )}
        {editing && (
          <Form.Item
            name="is_active"
            label="Active"
            valuePropName="checked"
            extra="An inactive head no longer appears in the entry form. Old entries stay."
          >
            <Switch />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

/* ------------------------------ new entry ------------------------------ */

function EntryForm() {
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [kind, setKind] = useState("income");
  const [headOpen, setHeadOpen] = useState(false);
  const method = Form.useWatch("payment_method", form);
  const isIn = kind === "income" || kind === "loan_received";

  const { data: categories = [] } = useQuery({
    queryKey: ["txn-categories"],
    queryFn: async () => (await api.get("/other-txn/categories")).data,
  });
  const { data: bankData } = useQuery({
    queryKey: ["banks"],
    queryFn: async () => (await api.get("/banks")).data,
  });
  const cats = categories.filter((c) => c.kind === kind && c.is_active);
  const banks = (bankData?.banks ?? []).filter((b) => b.is_active);

  useEffect(() => {
    form.setFieldsValue({ category_id: cats.length === 1 ? cats[0].id : null });
  }, [kind, categories.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: (body) => api.post("/other-txn", body),
    onSuccess: ({ data }) => {
      message.success(`${data.txn_no} saved`);
      form.resetFields(["amount", "party", "reference", "note"]);
      refreshKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const submit = async () => {
    await form.validateFields();
    const v = form.getFieldsValue(true);
    save.mutate({
      category_id: v.category_id,
      txn_date: v.txn_date.format(FMT),
      amount: v.amount,
      payment_method: v.payment_method,
      bank_account_id: v.payment_method === "bank" ? v.bank_account_id : null,
      party: v.party?.trim() || null,
      reference: v.reference?.trim() || null,
      note: v.note?.trim() || null,
    });
  };

  const canAddHead = kind === "income" || kind === "expense";

  return (
    <>
      <Segmented
        block
        style={{ marginBottom: 16 }}
        value={kind}
        onChange={setKind}
        options={Object.entries(KIND_LABEL).map(([value, label]) => ({
          value,
          label,
        }))}
      />
      {bankData && (
        <Space wrap style={{ marginBottom: 12 }}>
          <Tag color="gold">Cash in hand: {fmt(bankData.cash_balance)}</Tag>
        </Space>
      )}
      {kind === "loan_received" && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="Money borrowed by the organization. It is recorded as a liability, not as income."
        />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ txn_date: dayjs(), payment_method: "cash" }}
      >
        <Row gutter={12}>
          <Col xs={24} md={8}>
            <Form.Item
              name="txn_date"
              label="Date"
              rules={[{ required: true }]}
            >
              <DatePicker
                style={{ width: "100%" }}
                format="DD-MM-YYYY"
                allowClear={false}
                disabledDate={noFuture}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="category_id"
              label={canAddHead ? `${KIND_LABEL[kind]} head` : "Category"}
              rules={[{ required: true, message: "Select a head" }]}
              extra={
                canAddHead ? (
                  <a onClick={() => setHeadOpen(true)}>+ New {kind} head</a>
                ) : undefined
              }
            >
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="Select head"
                options={cats.map((c) => ({ value: c.id, label: c.name }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="amount"
              label="Amount"
              rules={[{ required: true, message: "Enter the amount" }]}
            >
              <InputNumber
                style={{ width: "100%" }}
                min={0.01}
                precision={2}
                inputMode="decimal"
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="payment_method"
              label={isIn ? "Received in" : "Paid from"}
            >
              <Radio.Group
                optionType="button"
                buttonStyle="solid"
                options={[
                  { value: "cash", label: "Cash" },
                  { value: "bank", label: "Bank" },
                ]}
              />
            </Form.Item>
          </Col>
          {method === "bank" && (
            <Col xs={24} md={16}>
              <Form.Item
                name="bank_account_id"
                label="Bank account"
                rules={[{ required: true, message: "Select the bank account" }]}
              >
                <Select
                  placeholder="Select bank account"
                  options={banks.map((b) => ({
                    value: b.id,
                    label: `${b.bank_name} - ${b.account_no} (balance ${fmt(b.balance)})`,
                  }))}
                />
              </Form.Item>
            </Col>
          )}
          <Col xs={24} md={12}>
            <Form.Item name="party" label={isIn ? "Received from" : "Paid to"}>
              <Input maxLength={120} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="reference" label="Reference / receipt / cheque no">
              <Input maxLength={60} />
            </Form.Item>
          </Col>
          <Col xs={24}>
            <Form.Item name="note" label="Note">
              <Input maxLength={255} />
            </Form.Item>
          </Col>
        </Row>
        <Button
          type="primary"
          size="large"
          block
          loading={save.isPending}
          onClick={submit}
        >
          Save {KIND_LABEL[kind].toLowerCase()}
        </Button>
      </Form>

      <HeadModal
        open={headOpen}
        editing={null}
        fixedKind={kind}
        onClose={() => setHeadOpen(false)}
        onSaved={(id) => {
          setHeadOpen(false);
          form.setFieldsValue({ category_id: id });
        }}
      />
    </>
  );
}

/* ------------------------------- list ------------------------------- */

function TxnList() {
  const { user } = useAuth();
  const canCancel = ["admin", "manager"].includes(user.role);
  const qc = useQueryClient();
  const [range, setRange] = useState([dayjs().startOf("month"), dayjs()]);
  const [direction, setDirection] = useState();
  const [categoryId, setCategoryId] = useState();
  const [status, setStatus] = useState();
  const [search, setSearch] = useState("");
  const [cancelRow, setCancelRow] = useState(null);
  const [reason, setReason] = useState("");

  const { data: categories = [] } = useQuery({
    queryKey: ["txn-categories"],
    queryFn: async () => (await api.get("/other-txn/categories")).data,
  });

  const params = {
    from: range?.[0]?.format(FMT),
    to: range?.[1]?.format(FMT),
    direction,
    category_id: categoryId,
    status,
    search,
  };
  const { data = [], isFetching } = useQuery({
    queryKey: ["other-txns", params],
    queryFn: async () => (await api.get("/other-txn", { params })).data,
  });

  const cancel = useMutation({
    mutationFn: () => api.post(`/other-txn/${cancelRow.id}/cancel`, { reason }),
    onSuccess: () => {
      message.success("Cancelled");
      setCancelRow(null);
      setReason("");
      refreshKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const posted = data.filter((r) => r.status === "posted");
  const sum = (dir, kinds) =>
    posted
      .filter((r) => r.direction === dir && kinds.includes(r.kind))
      .reduce((s, r) => s + Number(r.amount), 0);

  const columns = [
    { title: "No", dataIndex: "txn_no", key: "no" },
    {
      title: "Date",
      dataIndex: "txn_date",
      key: "d",
      render: (d) => dayjs(d).format("DD MMM YYYY"),
    },
    {
      title: "Head",
      key: "c",
      render: (_, r) => <Tag color={KIND_COLOR[r.kind]}>{r.category_name}</Tag>,
    },
    { title: "Party", dataIndex: "party", key: "p", render: (v) => v || "-" },
    {
      title: "Via",
      key: "via",
      render: (_, r) =>
        r.bank_name ? `${r.bank_name} ${r.account_no}` : "Cash",
    },
    {
      title: "Received",
      key: "in",
      render: (_, r) => (r.direction === "in" ? fmt(r.amount) : ""),
    },
    {
      title: "Paid",
      key: "out",
      render: (_, r) => (r.direction === "out" ? fmt(r.amount) : ""),
    },
    {
      title: "Reference",
      dataIndex: "reference",
      key: "ref",
      render: (v) => v || "-",
    },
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
    ...(canCancel
      ? [
          {
            title: "",
            key: "x",
            render: (_, r) =>
              r.status === "posted" ? (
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
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={8}>
          <DatePicker.RangePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            value={range}
            allowClear={false}
            onChange={setRange}
          />
        </Col>
        <Col xs={12} md={4}>
          <Select
            allowClear
            placeholder="Type"
            style={{ width: "100%" }}
            onChange={setDirection}
            options={[
              { value: "in", label: "Received" },
              { value: "out", label: "Paid" },
            ]}
          />
        </Col>
        <Col xs={12} md={5}>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Head"
            style={{ width: "100%" }}
            onChange={setCategoryId}
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
          />
        </Col>
        <Col xs={12} md={3}>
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
        <Col xs={12} md={4}>
          <Input
            allowClear
            placeholder="Search"
            onChange={(e) => setSearch(e.target.value)}
          />
        </Col>
      </Row>
      <div style={{ marginBottom: 8, color: "#555" }}>
        Income <b>{fmt(sum("in", ["income"]))}</b> | Expense{" "}
        <b>{fmt(sum("out", ["expense"]))}</b> | Surplus{" "}
        <b>{fmt(sum("in", ["income"]) - sum("out", ["expense"]))}</b> | Loan
        received <b>{fmt(sum("in", ["loan_received"]))}</b> | Loan repaid{" "}
        <b>{fmt(sum("out", ["loan_repaid"]))}</b>
      </div>

      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      <Modal
        open={!!cancelRow}
        title={`Cancel ${cancelRow?.txn_no}`}
        okText="Cancel entry"
        cancelText="Keep it"
        okButtonProps={{ danger: true }}
        confirmLoading={cancel.isPending}
        onCancel={() => setCancelRow(null)}
        onOk={() =>
          reason.trim().length >= 3
            ? cancel.mutate()
            : message.warning("Enter the reason")
        }
      >
        <p>
          This posts a reverse accounting entry. The record stays in the list as
          cancelled.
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

/* --------------------------- income / expense heads --------------------------- */

function Heads() {
  const qc = useQueryClient();
  const [modal, setModal] = useState({ open: false, editing: null });
  const [kindFilter, setKindFilter] = useState();

  const { data = [], isFetching } = useQuery({
    queryKey: ["txn-categories"],
    queryFn: async () => (await api.get("/other-txn/categories")).data,
  });
  const rows = data.filter((r) => !kindFilter || r.kind === kindFilter);

  const remove = useMutation({
    mutationFn: (id) => api.delete(`/other-txn/categories/${id}`),
    onSuccess: () => {
      message.success("Deleted");
      qc.invalidateQueries({ queryKey: ["txn-categories"] });
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const columns = [
    { title: "Head", dataIndex: "name" },
    {
      title: "Type",
      dataIndex: "kind",
      render: (k) => <Tag color={KIND_COLOR[k]}>{KIND_LABEL[k]}</Tag>,
    },
    { title: "Ledger code", dataIndex: "account_code" },
    { title: "Entries", dataIndex: "used" },
    {
      title: "Status",
      dataIndex: "is_active",
      render: (a) => (
        <Tag color={a ? "success" : "default"}>{a ? "Active" : "Inactive"}</Tag>
      ),
    },
    {
      title: "",
      key: "a",
      render: (_, r) => (
        <Space wrap>
          <Button
            size="small"
            onClick={() => setModal({ open: true, editing: r })}
          >
            Edit
          </Button>
          {["income", "expense"].includes(r.kind) && r.used === 0 && (
            <Popconfirm
              title="Delete this head?"
              okText="Delete"
              onConfirm={() => remove.mutate(r.id)}
            >
              <Button size="small" danger>
                Delete
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={8}>
          <Button
            type="primary"
            block
            icon={<PlusOutlined />}
            onClick={() => setModal({ open: true, editing: null })}
          >
            New income / expense head
          </Button>
        </Col>
        <Col xs={24} md={8}>
          <Select
            allowClear
            placeholder="All types"
            style={{ width: "100%" }}
            onChange={setKindFilter}
            options={Object.entries(KIND_LABEL).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Col>
      </Row>
      <ResponsiveTable columns={columns} data={rows} loading={isFetching} />
      <HeadModal
        open={modal.open}
        editing={modal.editing}
        onClose={() => setModal({ open: false, editing: null })}
        onSaved={() => setModal({ open: false, editing: null })}
      />
    </>
  );
}

export default function OtherTransactions() {
  return (
    <Card title="External Income and Expense">
      <Tabs
        items={[
          { key: "new", label: "New entry", children: <EntryForm /> },
          { key: "list", label: "Transactions", children: <TxnList /> },
          {
            key: "heads",
            label: "Income / expense heads",
            children: <Heads />,
          },
        ]}
      />
    </Card>
  );
}
