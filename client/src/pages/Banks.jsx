import { useState } from "react";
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
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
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
const TYPE_OPTIONS = [
  { value: "current", label: "Current" },
  { value: "savings", label: "Savings" },
  { value: "fdr", label: "FDR" },
  { value: "other", label: "Other" },
];
const KIND_LABEL = {
  deposit: "Deposit",
  withdraw: "Withdraw",
  transfer: "Transfer",
};
const KIND_COLOR = { deposit: "green", withdraw: "orange", transfer: "blue" };
const refreshKeys = ["banks", "bank-txns", "bank-ledger", "other-txns"];

/* ------------------------------- accounts ------------------------------- */

function Accounts() {
  const { user } = useAuth();
  const canEdit = ["admin", "manager"].includes(user.role);
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [bookFor, setBookFor] = useState(null);
  const [range, setRange] = useState([dayjs().subtract(29, "day"), dayjs()]);

  const { data, isFetching } = useQuery({
    queryKey: ["banks"],
    queryFn: async () => (await api.get("/banks")).data,
  });
  const banks = data?.banks ?? [];
  const bankTotal = banks
    .filter((b) => b.is_active)
    .reduce((s, b) => s + b.balance, 0);

  const save = useMutation({
    mutationFn: (v) =>
      editing ? api.put(`/banks/${editing.id}`, v) : api.post("/banks", v),
    onSuccess: () => {
      message.success("Saved");
      setOpen(false);
      refreshKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const openForm = (row) => {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue(
      row ?? {
        account_type: "current",
        opening_balance: 0,
        opening_date: dayjs(),
        is_active: true,
      },
    );
    setOpen(true);
  };

  const submit = async () => {
    const v = await form.validateFields();
    const base = {
      bank_name: v.bank_name,
      branch: v.branch?.trim() || null,
      account_name: v.account_name?.trim() || null,
      account_type: v.account_type,
    };
    save.mutate(
      editing
        ? { ...base, is_active: v.is_active }
        : {
            ...base,
            account_no: v.account_no,
            opening_balance: v.opening_balance ?? 0,
            opening_date: v.opening_date.format(FMT),
          },
    );
  };

  const ledgerParams = bookFor
    ? { from: range[0].format(FMT), to: range[1].format(FMT) }
    : null;
  const { data: ledger, isFetching: ledgerLoading } = useQuery({
    queryKey: ["bank-ledger", bookFor?.id, ledgerParams],
    queryFn: async () =>
      (await api.get(`/banks/${bookFor.id}/ledger`, { params: ledgerParams }))
        .data,
    enabled: !!bookFor,
  });

  const columns = [
    {
      title: "Bank",
      key: "b",
      render: (_, r) => (
        <span>
          {r.bank_name}
          {r.branch ? `, ${r.branch}` : ""}
          <div style={{ color: "#888", fontSize: 12 }}>
            {r.account_name || ""}
          </div>
        </span>
      ),
    },
    { title: "Account no", dataIndex: "account_no" },
    { title: "Type", dataIndex: "account_type", render: (t) => <Tag>{t}</Tag> },
    { title: "Balance", dataIndex: "balance", render: (v) => <b>{fmt(v)}</b> },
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
          <Button size="small" onClick={() => setBookFor(r)}>
            Bank book
          </Button>
          {canEdit && (
            <Button size="small" onClick={() => openForm(r)}>
              Edit
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }} align="middle">
        <Col flex="auto">
          <Space wrap>
            <Tag color="gold">Cash in hand: {fmt(data?.cash_balance)}</Tag>
            <Tag color="blue">Total in banks: {fmt(bankTotal)}</Tag>
          </Space>
        </Col>
        {canEdit && (
          <Col>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => openForm(null)}
            >
              New bank account
            </Button>
          </Col>
        )}
      </Row>
      <ResponsiveTable columns={columns} data={banks} loading={isFetching} />

      <Modal
        open={open}
        forceRender
        title={editing ? `Edit ${editing.account_no}` : "New bank account"}
        okText="Save"
        confirmLoading={save.isPending}
        onCancel={() => setOpen(false)}
        onOk={submit}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Form.Item
                name="bank_name"
                label="Bank name"
                rules={[
                  { required: true, min: 2, message: "Enter the bank name" },
                ]}
              >
                <Input maxLength={100} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="branch" label="Branch">
                <Input maxLength={100} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="account_name" label="Account name">
                <Input maxLength={100} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="account_no"
                label="Account number"
                rules={[
                  {
                    required: true,
                    min: 3,
                    message: "Enter the account number",
                  },
                ]}
              >
                <Input maxLength={40} disabled={!!editing} />
              </Form.Item>
            </Col>
            <Col xs={24} md={editing ? 24 : 8}>
              <Form.Item
                name="account_type"
                label="Account type"
                rules={[{ required: true }]}
              >
                <Select options={TYPE_OPTIONS} />
              </Form.Item>
            </Col>
            {!editing && (
              <>
                <Col xs={24} md={8}>
                  <Form.Item name="opening_balance" label="Opening balance">
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      precision={2}
                      inputMode="decimal"
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item
                    name="opening_date"
                    label="Opening date"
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
              </>
            )}
            {editing && (
              <Col xs={24}>
                <Form.Item
                  name="is_active"
                  label="Active"
                  valuePropName="checked"
                  extra="The balance must be zero before an account can be deactivated."
                >
                  <Switch />
                </Form.Item>
              </Col>
            )}
          </Row>
          {!editing && (
            <Alert
              type="info"
              showIcon
              message="The account number and opening balance cannot be changed later."
            />
          )}
        </Form>
      </Modal>

      <Modal
        open={!!bookFor}
        footer={null}
        width={860}
        onCancel={() => setBookFor(null)}
        title={
          bookFor ? `Bank book: ${bookFor.bank_name} ${bookFor.account_no}` : ""
        }
      >
        <DatePicker.RangePicker
          format="DD-MM-YYYY"
          allowClear={false}
          value={range}
          onChange={setRange}
          style={{ marginBottom: 12 }}
          disabledDate={noFuture}
        />
        {ledger && (
          <Table
            size="small"
            loading={ledgerLoading}
            pagination={false}
            scroll={{ x: "max-content" }}
            rowKey={(r, i) => i}
            dataSource={ledger.rows}
            locale={{ emptyText: "No transactions in this period" }}
            title={() => (
              <>
                Opening balance: <b>{fmt(ledger.opening)}</b>
              </>
            )}
            footer={() => (
              <>
                Closing balance: <b>{fmt(ledger.closing)}</b>
              </>
            )}
            columns={[
              {
                title: "Date",
                dataIndex: "date",
                render: (d) => dayjs(d).format("DD MMM YYYY"),
              },
              { title: "Description", dataIndex: "description" },
              {
                title: "In",
                dataIndex: "debit",
                align: "right",
                render: (v) => (v > 0 ? fmt(v) : ""),
              },
              {
                title: "Out",
                dataIndex: "credit",
                align: "right",
                render: (v) => (v > 0 ? fmt(v) : ""),
              },
              {
                title: "Balance",
                dataIndex: "balance",
                align: "right",
                render: (v) => <b>{fmt(v)}</b>,
              },
            ]}
          />
        )}
      </Modal>
    </>
  );
}

/* ----------------------------- new transaction ----------------------------- */

function NewTransaction() {
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [kind, setKind] = useState("deposit");

  const { data } = useQuery({
    queryKey: ["banks"],
    queryFn: async () => (await api.get("/banks")).data,
  });
  const banks = (data?.banks ?? []).filter((b) => b.is_active);
  const opts = banks.map((b) => ({
    value: b.id,
    label: `${b.bank_name} - ${b.account_no} (balance ${fmt(b.balance)})`,
  }));

  const save = useMutation({
    mutationFn: (body) => api.post("/banks/transactions", body),
    onSuccess: ({ data: d }) => {
      message.success(`${d.txn_no} saved`);
      form.resetFields(["amount", "reference", "note"]);
      refreshKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const submit = async () => {
    await form.validateFields();
    const v = form.getFieldsValue(true);
    save.mutate({
      kind,
      bank_account_id: v.bank_account_id,
      to_bank_account_id: kind === "transfer" ? v.to_bank_account_id : null,
      amount: v.amount,
      txn_date: v.txn_date.format(FMT),
      reference: v.reference?.trim() || null,
      note: v.note?.trim() || null,
    });
  };

  return (
    <>
      <Segmented
        block
        style={{ marginBottom: 12 }}
        value={kind}
        onChange={setKind}
        options={[
          { value: "deposit", label: "Deposit (cash to bank)" },
          { value: "withdraw", label: "Withdraw (bank to cash)" },
          { value: "transfer", label: "Transfer (bank to bank)" },
        ]}
      />
      <Form form={form} layout="vertical" initialValues={{ txn_date: dayjs() }}>
        <Row gutter={12}>
          <Col xs={24} md={kind === "transfer" ? 12 : 24}>
            <Form.Item
              name="bank_account_id"
              label={kind === "transfer" ? "From bank account" : "Bank account"}
              rules={[{ required: true, message: "Select the bank account" }]}
            >
              <Select placeholder="Select bank account" options={opts} />
            </Form.Item>
          </Col>
          {kind === "transfer" && (
            <Col xs={24} md={12}>
              <Form.Item
                name="to_bank_account_id"
                label="To bank account"
                rules={[
                  { required: true, message: "Select the receiving account" },
                ]}
              >
                <Select placeholder="Select bank account" options={opts} />
              </Form.Item>
            </Col>
          )}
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
            <Form.Item name="reference" label="Slip / cheque no">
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
    </>
  );
}

/* ---------------------------- transactions list ---------------------------- */

function BankTxnList() {
  const { user } = useAuth();
  const canCancel = ["admin", "manager"].includes(user.role);
  const qc = useQueryClient();
  const [range, setRange] = useState([dayjs().startOf("month"), dayjs()]);
  const [bankId, setBankId] = useState();
  const [kind, setKind] = useState();
  const [cancelRow, setCancelRow] = useState(null);
  const [reason, setReason] = useState("");

  const { data: bankData } = useQuery({
    queryKey: ["banks"],
    queryFn: async () => (await api.get("/banks")).data,
  });
  const params = {
    from: range?.[0]?.format(FMT),
    to: range?.[1]?.format(FMT),
    bank_id: bankId,
    kind,
  };
  const { data = [], isFetching } = useQuery({
    queryKey: ["bank-txns", params],
    queryFn: async () =>
      (await api.get("/banks/transactions", { params })).data,
  });

  const cancel = useMutation({
    mutationFn: () =>
      api.post(`/banks/transactions/${cancelRow.id}/cancel`, { reason }),
    onSuccess: () => {
      message.success("Cancelled");
      setCancelRow(null);
      setReason("");
      refreshKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const columns = [
    { title: "No", dataIndex: "txn_no", key: "no" },
    {
      title: "Date",
      dataIndex: "txn_date",
      key: "d",
      render: (d) => dayjs(d).format("DD MMM YYYY"),
    },
    {
      title: "Type",
      dataIndex: "kind",
      key: "k",
      render: (k) => <Tag color={KIND_COLOR[k]}>{KIND_LABEL[k]}</Tag>,
    },
    {
      title: "Bank account",
      key: "b",
      render: (_, r) =>
        r.kind === "transfer"
          ? `${r.bank_name} ${r.account_no} to ${r.to_bank_name} ${r.to_account_no}`
          : `${r.bank_name} ${r.account_no}`,
    },
    {
      title: "Amount",
      dataIndex: "amount",
      key: "a",
      render: (v) => <b>{fmt(v)}</b>,
    },
    {
      title: "Reference",
      dataIndex: "reference",
      key: "r",
      render: (v) => v || "-",
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "s",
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
        <Col xs={24} md={9}>
          <DatePicker.RangePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            value={range}
            allowClear={false}
            onChange={setRange}
          />
        </Col>
        <Col xs={12} md={9}>
          <Select
            allowClear
            placeholder="Bank account"
            style={{ width: "100%" }}
            onChange={setBankId}
            options={(bankData?.banks ?? []).map((b) => ({
              value: b.id,
              label: `${b.bank_name} - ${b.account_no}`,
            }))}
          />
        </Col>
        <Col xs={12} md={6}>
          <Select
            allowClear
            placeholder="Type"
            style={{ width: "100%" }}
            onChange={setKind}
            options={Object.entries(KIND_LABEL).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Col>
      </Row>
      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      <Modal
        open={!!cancelRow}
        title={`Cancel ${cancelRow?.txn_no}`}
        okText="Cancel transaction"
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
          This posts a reverse accounting entry. It is refused if a bank balance
          would become negative.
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
/* ---------------------------- opening cash balance ---------------------------- */

function OpeningCash() {
  const { user } = useAuth();
  const canEdit = ["admin", "manager"].includes(user.role);
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");

  const { data, isFetching } = useQuery({
    queryKey: ["opening-cash"],
    queryFn: async () => (await api.get("/banks/opening-cash")).data,
  });
  const current = data?.current;
  const refresh = () =>
    ["opening-cash", "banks", "bank-ledger"].forEach((k) =>
      qc.invalidateQueries({ queryKey: [k] }),
    );

  const save = useMutation({
    mutationFn: (b) => api.post("/banks/opening-cash", b),
    onSuccess: () => {
      message.success("Opening cash balance saved");
      form.resetFields(["amount", "note"]);
      refresh();
    },
    onError: (e) => message.error(errMsg(e)),
  });
  const cancel = useMutation({
    mutationFn: () =>
      api.post(`/banks/opening-cash/${current.id}/cancel`, { reason }),
    onSuccess: () => {
      message.success("Cancelled");
      setCancelOpen(false);
      setReason("");
      refresh();
    },
    onError: (e) => message.error(errMsg(e)),
  });

  return (
    <>
      <Tag color="gold" style={{ marginBottom: 12 }}>
        Cash in hand now: {fmt(data?.cash_balance)}
      </Tag>

      {current ? (
        <Alert
          type="success"
          showIcon
          style={{ marginBottom: 12 }}
          message={`Opening cash balance: ${fmt(current.amount)} on ${dayjs(current.entry_date).format("DD MMM YYYY")}`}
          description={`Entered by ${current.entered_by || "-"}${current.note ? ` | ${current.note}` : ""}`}
          action={
            canEdit && (
              <Button
                size="small"
                danger
                onClick={() => {
                  setReason("");
                  setCancelOpen(true);
                }}
              >
                Cancel
              </Button>
            )
          }
        />
      ) : canEdit ? (
        <Form
          form={form}
          layout="vertical"
          initialValues={{ entry_date: dayjs() }}
        >
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="Enter the cash in hand on the day you start using the system. It can be entered once. The other side goes to Opening Balance Equity."
          />
          <Row gutter={12}>
            <Col xs={24} md={8}>
              <Form.Item
                name="entry_date"
                label="As on date"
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
                name="amount"
                label="Cash in hand"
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
              <Form.Item name="note" label="Note">
                <Input maxLength={255} />
              </Form.Item>
            </Col>
          </Row>
          <Button
            type="primary"
            size="large"
            block
            loading={save.isPending || isFetching}
            onClick={async () => {
              await form.validateFields();
              const v = form.getFieldsValue(true);
              save.mutate({
                entry_date: v.entry_date.format(FMT),
                amount: v.amount,
                note: v.note?.trim() || null,
              });
            }}
          >
            Save opening cash balance
          </Button>
        </Form>
      ) : (
        <Alert
          type="warning"
          showIcon
          message="No opening cash balance has been entered yet. Ask an admin or manager."
        />
      )}

      <Modal
        open={cancelOpen}
        title="Cancel opening cash balance"
        okText="Cancel entry"
        cancelText="Keep it"
        okButtonProps={{ danger: true }}
        confirmLoading={cancel.isPending}
        onCancel={() => setCancelOpen(false)}
        onOk={() =>
          reason.trim().length >= 3
            ? cancel.mutate()
            : message.warning("Enter the reason")
        }
      >
        <p>
          This reverses the entry. It is refused if cash would become negative.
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
export default function Banks() {
  return (
    <Card title="Bank Accounts">
      <Tabs
        items={[
          { key: "acc", label: "Accounts", children: <Accounts /> },
          {
            key: "new",
            label: "Deposit / Withdraw / Transfer",
            children: <NewTransaction />,
          },
          {
            key: "list",
            label: "Bank transactions",
            children: <BankTxnList />,
          },
          { key: "open", label: "Opening cash", children: <OpeningCash /> },
        ]}
      />
    </Card>
  );
}
