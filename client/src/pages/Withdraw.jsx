import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Tabs,
  Tag,
  message,
} from "antd";
import { PrinterOutlined, SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import ResponsiveTable from "../components/ResponsiveTable";
import { printRegister } from "../utils/printRegister";

const FMT = "YYYY-MM-DD";
const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const errMsg = (e) => e.response?.data?.message || "Something went wrong";
const noFuture = (d) => d && d.isAfter(dayjs(), "day");
const KIND_LABEL = {
  withdrawal: "Withdrawal",
  dropout: "Drop-out",
  maturity: "Maturity",
  premature_close: "Premature closing",
};
const KIND_COLOR = {
  withdrawal: "blue",
  dropout: "red",
  maturity: "green",
  premature_close: "orange",
};
const TITLE = {
  withdrawal: "Withdraw savings",
  dropout: "Drop out member",
  close: "Close and pay out",
};

/* ----------------------- payout window ----------------------- */

function ActionModal({ target, onClose, onDone }) {
  const [form] = Form.useForm();
  const open = !!target;
  const kind = target?.kind;
  const date = Form.useWatch("date", form);
  const amount = Form.useWatch("amount", form);
  const type = Form.useWatch("savings_type", form);

  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue({ date: dayjs(), savings_type: "additional" });
    }
  }, [open, form]);

  const body =
    open && date && (kind !== "withdrawal" || (amount > 0 && type))
      ? {
          account_id: target.row.account_id,
          kind,
          savings_type: kind === "withdrawal" ? type : null,
          amount: kind === "withdrawal" ? amount : null,
          return_date: date.format(FMT),
        }
      : null;

  const {
    data: preview,
    error,
    isFetching,
  } = useQuery({
    queryKey: ["return-preview", body],
    queryFn: async () => (await api.post("/returns/preview", body)).data,
    enabled: !!body,
    retry: false,
  });

  const save = useMutation({
    mutationFn: (b) => api.post("/returns", b),
    onSuccess: ({ data }) => {
      message.success(`${data.return_no} saved. Pay ${fmt(data.total_paid)}`);
      onDone();
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const needReason = kind === "dropout" || preview?.needs_reason;
  const submit = async () => {
    const v = await form.validateFields();
    if (!preview) return;
    save.mutate({ ...body, reason: v.reason?.trim() || null });
  };

  const row = target?.row;
  const typeBalance = row
    ? type === "mandatory"
      ? row.mandatory_balance
      : row.additional_balance
    : 0;

  return (
    <Modal
      open={open}
      forceRender
      title={target ? `${TITLE[kind]}: ${row.name}` : ""}
      okText="Save and pay out"
      confirmLoading={save.isPending}
      onCancel={onClose}
      onOk={submit}
      okButtonProps={{ disabled: !preview || !!error || isFetching }}
    >
      <Form form={form} layout="vertical">
        <Form.Item name="date" label="Date" rules={[{ required: true }]}>
          <DatePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            allowClear={false}
            disabledDate={noFuture}
          />
        </Form.Item>
        {kind === "withdrawal" && (
          <>
            <Form.Item
              name="savings_type"
              label="Savings type"
              rules={[{ required: true }]}
              extra={
                row
                  ? `Mandatory ${fmt(row.mandatory_balance)} | Additional ${fmt(row.additional_balance)} | Total ${fmt(row.savings_balance)}`
                  : undefined
              }
            >
              <Select
                options={[
                  { value: "additional", label: "Additional savings" },
                  { value: "mandatory", label: "Mandatory savings" },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="amount"
              label="Amount to withdraw"
              rules={[{ required: true, message: "Enter the amount" }]}
              extra={`Balance of this type: ${fmt(typeBalance)}`}
            >
              <InputNumber
                style={{ width: "100%" }}
                min={1}
                precision={2}
                inputMode="decimal"
              />
            </Form.Item>
          </>
        )}
        <Form.Item
          name="reason"
          label="Reason"
          rules={[
            { required: !!needReason, min: 3, message: "Enter the reason" },
          ]}
        >
          <Input.TextArea rows={2} maxLength={255} />
        </Form.Item>
      </Form>

      {error && <Alert type="error" showIcon message={errMsg(error)} />}
      {preview && (
        <>
          <Descriptions
            bordered
            size="small"
            column={1}
            items={[
              {
                key: "m",
                label: "Mandatory balance",
                children: fmt(preview.mandatory_balance),
              },
              {
                key: "a",
                label: "Additional balance",
                children: fmt(preview.additional_balance),
              },
              {
                key: "b",
                label: "Total savings",
                children: fmt(preview.balance),
              },
              {
                key: "rm",
                label: "Mandatory returned",
                children: fmt(preview.mandatory_amount),
              },
              {
                key: "ra",
                label: "Additional returned",
                children: fmt(preview.additional_amount),
              },
              {
                key: "i",
                label: "Interest paid",
                children: fmt(preview.interest_amount),
              },
              {
                key: "fee",
                label: "Drop-out fee (deducted)",
                children: fmt(preview.fee_amount),
              },
              {
                key: "t",
                label: <b>Total to pay</b>,
                children: <b>{fmt(preview.total_paid)}</b>,
              },
              {
                key: "af",
                label: "Total savings after",
                children: fmt(preview.balance_after),
              },
            ]}
          />
          {preview.info && (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 12 }}
              message={preview.info}
            />
          )}
        </>
      )}
    </Modal>
  );
}

/* ----------------------- members (group wise) ----------------------- */

function MemberList() {
  const qc = useQueryClient();
  const [productId, setProductId] = useState();
  const [groupId, setGroupId] = useState();
  const [search, setSearch] = useState("");
  const [view, setView] = useState("all");
  const [target, setTarget] = useState(null);

  const { data: products = [] } = useQuery({
    queryKey: ["products", "all"],
    queryFn: async () => (await api.get("/products")).data,
  });
  const product = products.find((p) => p.id === productId);
  const needsGroup = !!product?.requires_group;
  const isGeneral = product?.product_type === "general";

  const { data: groups = [] } = useQuery({
    queryKey: ["groups", "withdraw", productId],
    queryFn: async () =>
      (await api.get("/groups", { params: { product_id: productId } })).data,
    enabled: needsGroup,
  });

  const ready = !!product && (!needsGroup || !!groupId);
  const { data = [], isFetching } = useQuery({
    queryKey: ["return-members", productId, groupId ?? null],
    queryFn: async () =>
      (
        await api.get("/returns/members", {
          params: { product_id: productId, group_id: groupId },
        })
      ).data,
    enabled: ready,
  });

  const q = search.trim().toLowerCase();
  const loanCount = data.filter((r) => r.loan_no).length;
  const rows = data
    .filter(
      (r) => view === "all" || (view === "loan" ? !!r.loan_no : !r.loan_no),
    )
    .filter(
      (r) =>
        !q ||
        `${r.name} ${r.client_code} ${r.member_no ?? ""}`
          .toLowerCase()
          .includes(q),
    );

  const columns = [
    {
      title: "Member",
      dataIndex: "name",
      key: "name",
      render: (n, r) => (
        <span>
          {r.member_no ? `${r.member_no} - ` : ""}
          {n}
          <div style={{ color: "#888", fontSize: 12 }}>{r.client_code}</div>
        </span>
      ),
    },
    ...(isGeneral
      ? [
          {
            title: "Mandatory",
            dataIndex: "mandatory_balance",
            key: "mb",
            render: fmt,
          },
          {
            title: "Additional",
            dataIndex: "additional_balance",
            key: "ab",
            render: fmt,
          },
        ]
      : []),
    {
      title: "Total savings",
      dataIndex: "savings_balance",
      key: "bal",
      render: (v) => <b>{fmt(v)}</b>,
    },
    ...(isGeneral
      ? [
          {
            title: "Loan",
            key: "loan",
            render: (_, r) =>
              r.loan_no ? (
                <Tag color="red">
                  {r.loan_no}: {fmt(r.loan_outstanding)} due
                </Tag>
              ) : (
                <Tag color="green">No loan</Tag>
              ),
          },
        ]
      : [
          {
            title: "Matures",
            key: "mat",
            render: (_, r) =>
              `${dayjs(r.maturity_date).format("DD MMM YYYY")} (${fmt(r.maturity_amount)})`,
          },
        ]),
    {
      title: "",
      key: "act",
      render: (_, r) =>
        isGeneral ? (
          <Space wrap>
            <Button
              size="small"
              onClick={() => setTarget({ row: r, kind: "withdrawal" })}
            >
              Withdraw
            </Button>
            <Button
              size="small"
              danger
              disabled={!!r.loan_no}
              onClick={() => setTarget({ row: r, kind: "dropout" })}
            >
              Drop out
            </Button>
          </Space>
        ) : (
          <Button
            size="small"
            danger
            onClick={() => setTarget({ row: r, kind: "close" })}
          >
            Close / pay out
          </Button>
        ),
    },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={needsGroup ? 8 : 12}>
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
              setView("all");
            }}
          />
        </Col>
        {needsGroup && (
          <Col xs={24} md={8}>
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
                setView("all");
              }}
            />
          </Col>
        )}
        <Col xs={24} md={needsGroup ? 8 : 12}>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Search name, code or member no"
            onChange={(e) => setSearch(e.target.value)}
          />
        </Col>
      </Row>

      {ready && isGeneral && (
        <Segmented
          block
          style={{ marginBottom: 12 }}
          value={view}
          onChange={setView}
          options={[
            { value: "all", label: `All (${data.length})` },
            { value: "savings", label: `No loan (${data.length - loanCount})` },
            { value: "loan", label: `With loan (${loanCount})` },
          ]}
        />
      )}

      {!ready && (
        <Alert
          type="info"
          showIcon
          message="Select the product and group to see the members."
        />
      )}
      {ready && isGeneral && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="You can withdraw part of the mandatory or the additional savings. Drop-out pays back both and needs the loan to be fully paid."
        />
      )}
      {ready && (
        <ResponsiveTable
          columns={columns}
          data={rows}
          rowKey="account_id"
          loading={isFetching}
        />
      )}

      <ActionModal
        target={target}
        onClose={() => setTarget(null)}
        onDone={() => {
          setTarget(null);
          [
            "return-members",
            "returns",
            "groups",
            "client",
            "clients",
            "sheet",
          ].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
        }}
      />
    </>
  );
}

/* ----------------------------- registers ----------------------------- */

function Register({ register }) {
  const { user } = useAuth();
  const canCancel = ["admin", "manager"].includes(user.role);
  const qc = useQueryClient();
  const [range, setRange] = useState([dayjs().subtract(29, "day"), dayjs()]);
  const [productId, setProductId] = useState();
  const [status, setStatus] = useState();
  const [cancelRow, setCancelRow] = useState(null);
  const [reason, setReason] = useState("");

  const { data: products = [] } = useQuery({
    queryKey: ["products", "all"],
    queryFn: async () => (await api.get("/products")).data,
  });

  const params = {
    register,
    from: range?.[0]?.format(FMT),
    to: range?.[1]?.format(FMT),
    product_id: productId,
    status,
  };
  const { data = [], isFetching } = useQuery({
    queryKey: ["returns", params],
    queryFn: async () => (await api.get("/returns", { params })).data,
  });

  const cancel = useMutation({
    mutationFn: () => api.post(`/returns/${cancelRow.id}/cancel`, { reason }),
    onSuccess: () => {
      message.success("Cancelled");
      setCancelRow(null);
      setReason("");
      ["returns", "return-members", "groups", "client", "clients"].forEach(
        (k) => qc.invalidateQueries({ queryKey: [k] }),
      );
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const posted = data.filter((r) => r.status === "posted");
  const sum = (k) => posted.reduce((s, r) => s + Number(r[k]), 0);

  const print = () => {
    const ok = printRegister({
      title:
        register === "dropout"
          ? "Drop-out Register"
          : "Savings Return Register",
      period: `${range[0].format("DD-MM-YYYY")} to ${range[1].format("DD-MM-YYYY")}`,
      productName: products.find((p) => p.id === productId)?.name,
      rows: data,
      printedBy: user.name,
    });
    if (!ok)
      message.warning(
        "The print window was blocked. Allow pop-ups for this site and try again.",
      );
  };

  const columns = [
    { title: "No", dataIndex: "return_no", key: "no" },
    {
      title: "Date",
      dataIndex: "return_date",
      key: "date",
      render: (d) => dayjs(d).format("DD MMM YYYY"),
    },
    {
      title: "Member",
      key: "m",
      render: (_, r) =>
        `${r.group_code ? `${r.group_code}-${r.member_no} ` : ""}${r.name} (${r.client_code})`,
    },
    { title: "Product", dataIndex: "product_name", key: "p" },
    {
      title: "Type",
      dataIndex: "kind",
      key: "k",
      render: (k) => <Tag color={KIND_COLOR[k]}>{KIND_LABEL[k]}</Tag>,
    },
    {
      title: "Mandatory",
      dataIndex: "mandatory_amount",
      key: "ma",
      render: fmt,
    },
    {
      title: "Additional",
      dataIndex: "additional_amount",
      key: "aa",
      render: fmt,
    },
    {
      title: "Total savings",
      dataIndex: "savings_amount",
      key: "s",
      render: fmt,
    },
    { title: "Interest", dataIndex: "interest_amount", key: "i", render: fmt },
    {
      title: "Paid",
      dataIndex: "total_paid",
      key: "t",
      render: (t) => <b>{fmt(t)}</b>,
    },
    { title: "Reason", dataIndex: "reason", key: "r", render: (v) => v || "-" },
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
        <Col xs={24} md={9}>
          <DatePicker.RangePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            value={range}
            allowClear={false}
            onChange={setRange}
          />
        </Col>
        <Col xs={12} md={6}>
          <Select
            allowClear
            placeholder="Product"
            style={{ width: "100%" }}
            onChange={setProductId}
            options={products.map((p) => ({ value: p.id, label: p.name }))}
          />
        </Col>
        <Col xs={12} md={5}>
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
        <Col xs={24} md={4}>
          <Button
            block
            type="primary"
            icon={<PrinterOutlined />}
            onClick={print}
            disabled={isFetching || data.length === 0}
          >
            Print
          </Button>
        </Col>
      </Row>
      <div style={{ marginBottom: 8, color: "#555" }}>
        {posted.length} records | mandatory{" "}
        <b>{fmt(sum("mandatory_amount"))}</b> | additional{" "}
        <b>{fmt(sum("additional_amount"))}</b> | interest{" "}
        <b>{fmt(sum("interest_amount"))}</b> | total paid{" "}
        <b>{fmt(sum("total_paid"))}</b>
      </div>

      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      <Modal
        open={!!cancelRow}
        title={`Cancel ${cancelRow?.return_no}`}
        okText="Cancel record"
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
          This puts the savings back, reopens the account if it was closed, and
          reverses the accounting entry.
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

export default function Withdraw() {
  return (
    <Card title="Savings Withdrawal and Drop-out">
      <Tabs
        items={[
          {
            key: "members",
            label: "Withdraw / Drop-out",
            children: <MemberList />,
          },
          {
            key: "dropout",
            label: "Drop-out register",
            children: <Register register="dropout" />,
          },
          {
            key: "returns",
            label: "Savings return register",
            children: <Register register="returns" />,
          },
        ]}
      />
    </Card>
  );
}
