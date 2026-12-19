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
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from "antd";
import dayjs from "dayjs";
import api from "../api/axios";
import ResponsiveTable from "../components/ResponsiveTable";

const FMT = "YYYY-MM-DD";
const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const errMsg = (e) => e.response?.data?.message || "Something went wrong";
const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const termText = (m) =>
  m % 12 === 0 ? `${m / 12} year${m > 12 ? "s" : ""}` : `${m} months`;
const FEE_LABEL = {
  loan_application: "Loan application fee",
  risk_fund: "Risk fund",
};
const noFuture = (d) => d && d.isAfter(dayjs(), "day");

const scheduleColumns = [
  { title: "#", dataIndex: "installment_no", width: 60 },
  {
    title: "Due date",
    dataIndex: "due_date",
    render: (d) => dayjs(d).format("DD MMM YYYY, ddd"),
  },
  { title: "Amount", dataIndex: "amount_due", align: "right", render: fmt },
  {
    title: "Principal",
    dataIndex: "principal_due",
    align: "right",
    render: fmt,
  },
  { title: "Interest", dataIndex: "interest_due", align: "right", render: fmt },
];

/* --------------------------- disbursement --------------------------- */

function Disburse() {
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const productId = Form.useWatch("product_id", form);
  const groupId = Form.useWatch("group_id", form);
  const accountId = Form.useWatch("account_id", form);
  const termMonths = Form.useWatch("term_months", form);
  const principal = Form.useWatch("principal", form);
  const disbursedOn = Form.useWatch("disbursed_on", form);
  const firstDue = Form.useWatch("first_due_date", form);

  const { data: products = [] } = useQuery({
    queryKey: ["products", "loan"],
    queryFn: async () =>
      (await api.get("/products", { params: { loan: 1, status: "active" } }))
        .data,
  });
  const weeklyProducts = products.filter((p) => p.collection_type === "weekly");
  const product = weeklyProducts.find((p) => p.id === productId);

  const { data: groups = [] } = useQuery({
    queryKey: ["groups", "loan", productId],
    queryFn: async () =>
      (
        await api.get("/groups", {
          params: { product_id: productId, status: "active" },
        })
      ).data,
    enabled: !!productId,
  });
  const group = groups.find((g) => g.id === groupId);

  const { data: members = [] } = useQuery({
    queryKey: ["loan-members", groupId],
    queryFn: async () =>
      (await api.get("/loans/members", { params: { group_id: groupId } })).data,
    enabled: !!groupId,
  });
  const { data: terms = [] } = useQuery({
    queryKey: ["loan-terms", productId],
    queryFn: async () =>
      (await api.get("/loans/terms", { params: { product_id: productId } }))
        .data,
    enabled: !!productId,
  });

  const ready =
    accountId && termMonths && principal > 0 && disbursedOn && firstDue;
  const body = ready && {
    account_id: accountId,
    term_months: termMonths,
    principal,
    disbursed_on: disbursedOn.format(FMT),
    first_due_date: firstDue.format(FMT),
  };
  const {
    data: preview,
    error,
    isFetching,
  } = useQuery({
    queryKey: ["loan-preview", body],
    queryFn: async () => (await api.post("/loans/preview", body)).data,
    enabled: !!ready,
    retry: false,
  });

  // Suggest the first installment date
  useEffect(() => {
    if (!disbursedOn || !product) return;
    let d = disbursedOn.add(1, "day");
    if (product.collection_type === "weekly" && group?.meeting_day) {
      while (d.day() !== DAY_INDEX[group.meeting_day]) d = d.add(1, "day");
    } else if (product.collection_type === "daily" && d.day() === 5) {
      d = d.add(1, "day");
    }
    form.setFieldsValue({ first_due_date: d });
  }, [disbursedOn, product, group, form]);

  const save = useMutation({
    mutationFn: () => api.post("/loans", body),
    onSuccess: ({ data }) => {
      message.success(`Loan ${data.loan_no} disbursed`);
      form.resetFields(["account_id", "principal", "term_months"]);
      qc.invalidateQueries({ queryKey: ["loans"] });
      qc.invalidateQueries({ queryKey: ["loan-members"] });
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const submit = () =>
    Modal.confirm({
      title: "Disburse this loan?",
      content: `${preview.member}: ${fmt(preview.calc.principal)} now, ${fmt(preview.calc.total)} to be repaid in ${preview.calc.count} installments.`,
      okText: "Disburse",
      onOk: () => save.mutateAsync().catch(() => {}),
    });

  return (
    <>
      <Form
        form={form}
        layout="vertical"
        initialValues={{ disbursed_on: dayjs() }}
        onValuesChange={(c) => {
          if (c.product_id)
            form.setFieldsValue({
              group_id: null,
              account_id: null,
              term_months: null,
            });
          if (c.group_id) form.setFieldsValue({ account_id: null });
        }}
      >
        <Row gutter={12}>
          <Col xs={24} md={8}>
            <Form.Item
              name="product_id"
              label="Product"
              rules={[{ required: true, message: "Select a product" }]}
            >
              <Select
                placeholder="Select product"
                options={weeklyProducts.map((p) => ({
                  value: p.id,
                  label: `${p.name} (${p.code})`,
                }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="group_id"
              label="Group"
              rules={[{ required: true, message: "Select a group" }]}
            >
              <Select
                placeholder="Select group"
                showSearch
                optionFilterProp="label"
                options={groups.map((g) => ({
                  value: g.id,
                  label: `${g.code} - ${g.name}`,
                }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="account_id"
              label="Member no"
              rules={[{ required: true, message: "Select a member" }]}
            >
              <Select
                placeholder="Select member"
                showSearch
                optionFilterProp="label"
                options={members.map((m) => ({
                  value: m.account_id,
                  disabled: !!m.active_loan,
                  label: `${m.member_no} - ${m.name} (${m.client_code})${m.active_loan ? ` - has loan ${m.active_loan}` : ""}`,
                }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="principal"
              label="Loan amount"
              rules={[{ required: true, message: "Enter the amount" }]}
            >
              <InputNumber
                style={{ width: "100%" }}
                min={1}
                precision={0}
                inputMode="numeric"
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="term_months"
              label="Loan period"
              rules={[{ required: true, message: "Select the period" }]}
            >
              <Select
                placeholder="Select period"
                options={terms.map((t) => ({
                  value: t.term_months,
                  label: `${termText(t.term_months)} (${t.installment_count} installments)`,
                }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item label="Interest rate (flat, per year)">
              <Input
                readOnly
                value={product ? `${product.interest_rate}%` : ""}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="disbursed_on"
              label="Disburse date"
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
              name="first_due_date"
              label="First installment date"
              extra={
                group?.meeting_day && product?.collection_type === "weekly"
                  ? `Must be on the group's meeting day (${group.meeting_day})`
                  : undefined
              }
              rules={[{ required: true, message: "Select the date" }]}
            >
              <DatePicker
                style={{ width: "100%" }}
                format="DD-MM-YYYY"
                allowClear={false}
              />
            </Form.Item>
          </Col>
        </Row>
      </Form>

      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={errMsg(error)}
        />
      )}

      {preview && (
        <>
          <Descriptions
            bordered
            size="small"
            column={{ xs: 1, md: 3 }}
            style={{ marginBottom: 12 }}
            title={preview.member}
            items={[
              {
                key: "a",
                label: "Loan amount",
                children: fmt(preview.calc.principal),
              },
              {
                key: "b",
                label: "Interest",
                children: fmt(preview.calc.interest),
              },
              {
                key: "c",
                label: "Total payable",
                children: <b>{fmt(preview.calc.total)}</b>,
              },
              { key: "d", label: "Installments", children: preview.calc.count },
              {
                key: "e",
                label: "Installment amount",
                children: <b>{fmt(preview.calc.regular)}</b>,
              },
              {
                key: "f",
                label: "Last installment",
                children: fmt(preview.calc.last),
              },
              ...preview.fees.map((f) => ({
                key: f.type,
                label: FEE_LABEL[f.type],
                children: fmt(f.amount),
              })),
              ...(preview.fee_total > 0
                ? [
                    {
                      key: "ft",
                      label: <b>Fees to collect</b>,
                      children: <b>{fmt(preview.fee_total)}</b>,
                    },
                  ]
                : []),
            ]}
          />
          {preview.warnings.map((w) => (
            <Alert
              key={w}
              type="warning"
              showIcon
              style={{ marginBottom: 8 }}
              message={w}
            />
          ))}
          <Table
            size="small"
            rowKey="installment_no"
            dataSource={preview.schedule}
            columns={scheduleColumns}
            pagination={{ pageSize: 10, size: "small" }}
            scroll={{ x: "max-content" }}
          />
          <Button
            type="primary"
            size="large"
            block
            style={{ marginTop: 12 }}
            loading={save.isPending || isFetching}
            onClick={submit}
          >
            Disburse loan
          </Button>
        </>
      )}
    </>
  );
}

/* ------------------------------ loan list ------------------------------ */

function LoanList() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState();
  const [viewId, setViewId] = useState(null);
  const [cancelRow, setCancelRow] = useState(null);
  const [reason, setReason] = useState("");

  const { data = [], isFetching } = useQuery({
    queryKey: ["loans", search, status],
    queryFn: async () =>
      (await api.get("/loans", { params: { search, status } })).data,
  });
  const { data: detail } = useQuery({
    queryKey: ["loan", viewId],
    queryFn: async () => (await api.get(`/loans/${viewId}`)).data,
    enabled: !!viewId,
  });

  const cancel = useMutation({
    mutationFn: () => api.post(`/loans/${cancelRow.id}/cancel`, { reason }),
    onSuccess: () => {
      message.success("Loan cancelled");
      setCancelRow(null);
      setReason("");
      qc.invalidateQueries({ queryKey: ["loans"] });
      qc.invalidateQueries({ queryKey: ["loan-members"] });
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const STATUS = {
    active: "processing",
    closed: "success",
    cancelled: "error",
  };
  const columns = [
    { title: "Loan", dataIndex: "loan_no", key: "no" },
    {
      title: "Member",
      key: "m",
      render: (_, r) => `${r.group_code}-${r.member_no} ${r.name}`,
    },
    {
      title: "Disbursed",
      dataIndex: "disbursed_on",
      key: "d",
      render: (d) => dayjs(d).format("DD MMM YYYY"),
    },
    { title: "Loan", dataIndex: "principal", key: "p", render: fmt },
    {
      title: "Total payable",
      dataIndex: "total_payable",
      key: "t",
      render: fmt,
    },
    {
      title: "Outstanding",
      key: "o",
      render: (_, r) => fmt(r.total_payable - r.paid),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "s",
      render: (s) => <Tag color={STATUS[s]}>{s}</Tag>,
    },
    {
      title: "",
      key: "a",
      render: (_, r) => (
        <Space wrap>
          <Button size="small" onClick={() => setViewId(r.id)}>
            Schedule
          </Button>
          {r.status === "active" && Number(r.paid) === 0 && (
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
        <Col xs={24} md={14}>
          <Input
            allowClear
            placeholder="Search loan no, name or client code"
            onChange={(e) => setSearch(e.target.value)}
          />
        </Col>
        <Col xs={24} md={10}>
          <Select
            allowClear
            placeholder="Status"
            style={{ width: "100%" }}
            onChange={setStatus}
            options={["active", "closed", "cancelled"].map((s) => ({
              value: s,
              label: s,
            }))}
          />
        </Col>
      </Row>
      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      <Modal
        open={!!viewId}
        footer={null}
        width={760}
        onCancel={() => setViewId(null)}
        title={detail ? `${detail.loan.loan_no} | ${detail.loan.name}` : "Loan"}
      >
        {detail && (
          <>
            <p>
              {detail.loan.product_name} | Loan {fmt(detail.loan.principal)} +
              interest {fmt(detail.loan.interest_amount)} ={" "}
              <b>{fmt(detail.loan.total_payable)}</b> |{" "}
              {detail.loan.installment_count} installments of{" "}
              {fmt(detail.loan.regular_installment)}, last{" "}
              {fmt(detail.loan.last_installment)}
            </p>
            <Table
              size="small"
              rowKey="installment_no"
              dataSource={detail.schedule}
              scroll={{ x: "max-content" }}
              pagination={{ pageSize: 15, size: "small" }}
              columns={[
                ...scheduleColumns,
                {
                  title: "Paid",
                  key: "paid",
                  align: "right",
                  render: (_, r) =>
                    fmt(Number(r.principal_paid) + Number(r.interest_paid)),
                },
              ]}
            />
          </>
        )}
      </Modal>

      <Modal
        open={!!cancelRow}
        title={`Cancel ${cancelRow?.loan_no}`}
        okText="Cancel loan"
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
          This reverses the disbursement entry. Only loans with no payments can
          be cancelled.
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

export default function Loans() {
  return (
    <Card title="Loan Disbursement">
      <Tabs
        items={[
          { key: "new", label: "New loan", children: <Disburse /> },
          { key: "list", label: "Loans", children: <LoanList /> },
        ]}
      />
    </Card>
  );
}
