import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  message,
} from "antd";
import { PlusOutlined, SearchOutlined } from "@ant-design/icons";
import api from "../api/axios";
import ResponsiveTable from "../components/ResponsiveTable";
import MaturityRulesDrawer from "../components/MaturityRulesDrawer";

const TYPE_OPTIONS = [
  { value: "general", label: "General (savings + loan)" },
  { value: "dps", label: "DPS (savings only)" },
  { value: "fdr", label: "FDR (savings only)" },
];
const TYPE_COLOR = { general: "blue", dps: "purple", fdr: "orange" };
const COLLECTION_LABEL = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  one_time: "One time",
};
const COLLECTIONS_BY_TYPE = {
  general: ["daily", "weekly"],
  dps: ["daily", "weekly", "monthly"],
  fdr: ["one_time"],
};
const DEFAULTS = {
  general: {
    collection_type: "weekly",
    allow_loan: true,
    requires_group: true,
    min_interest_years: null,
  },
  dps: {
    collection_type: "daily",
    allow_loan: false,
    requires_group: false,
    min_interest_years: 3,
  },
  fdr: {
    collection_type: "one_time",
    allow_loan: false,
    requires_group: false,
    min_interest_years: null,
  },
};
const errMsg = (e) => e.response?.data?.message || "Something went wrong";

export default function Products() {
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState({
    search: "",
    type: undefined,
    status: undefined,
  });
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null); // null = creating
  const [rulesFor, setRulesFor] = useState(null); // product whose maturity table is open

  const type = Form.useWatch("product_type", form);
  const allowLoan = Form.useWatch("allow_loan", form);

  const { data = [], isFetching } = useQuery({
    queryKey: ["products", filters],
    queryFn: async () => (await api.get("/products", { params: filters })).data,
  });

  const save = useMutation({
    mutationFn: (v) =>
      editing
        ? api.put(`/products/${editing.id}`, v)
        : api.post("/products", v),
    onSuccess: () => {
      message.success("Saved");
      setFormOpen(false);
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const openForm = (product) => {
    setEditing(product);
    form.resetFields();
    form.setFieldsValue(
      product ?? {
        product_type: "general",
        ...DEFAULTS.general,
        min_savings: 0,
        is_active: true,
        admission_fee: 0,
        passbook_fee: 0,
        share_amount: 0,
        loan_application_fee: 0,
        risk_fund_percent: 0,
        dropout_fee: 0,
      },
    );
    setFormOpen(true);
  };

  const submit = async () => {
    await form.validateFields(); // checks the visible fields
    const v = form.getFieldsValue(true); // true = include hidden fields too

    save.mutate({
      code: v.code,
      name: v.name,
      product_type: v.product_type,
      collection_type: v.collection_type,
      min_savings: v.min_savings ?? 0,
      interest_rate: v.interest_rate ?? 0,
      allow_loan: !!v.allow_loan,
      requires_group: !!v.requires_group,
      min_interest_years: v.min_interest_years ?? null,
      is_active: v.is_active ?? true,
      admission_fee: v.admission_fee ?? 0,
      passbook_fee: v.passbook_fee ?? 0,
      share_amount: v.share_amount ?? 0,
      loan_application_fee: v.loan_application_fee ?? 0,
      risk_fund_percent: v.risk_fund_percent ?? 0,
      dropout_fee: v.dropout_fee ?? 0,
    });
  };

  const columns = [
    { title: "Name", dataIndex: "name" },
    { title: "Code", dataIndex: "code" },
    {
      title: "Type",
      dataIndex: "product_type",
      render: (t) => <Tag color={TYPE_COLOR[t]}>{t.toUpperCase()}</Tag>,
    },
    {
      title: "Collection",
      dataIndex: "collection_type",
      render: (c) => COLLECTION_LABEL[c],
    },
    {
      title: "Loan",
      dataIndex: "allow_loan",
      render: (a, r) => (a ? `Yes, ${r.interest_rate}% flat / year` : "No"),
    },
    {
      title: "Groups",
      dataIndex: "requires_group",
      render: (g) => (g ? "Yes" : "No"),
    },
    { title: "Accounts", dataIndex: "account_count" },
    {
      title: "Status",
      dataIndex: "is_active",
      render: (a) => (
        <Tag color={a ? "success" : "default"}>{a ? "Active" : "Inactive"}</Tag>
      ),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, r) => (
        <Space wrap>
          <Button size="small" onClick={() => openForm(r)}>
            Edit
          </Button>
          {r.product_type !== "general" && (
            <Button size="small" onClick={() => setRulesFor(r)}>
              Maturity table
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Card
      title="Product Management"
      extra={
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => openForm(null)}
        >
          New product
        </Button>
      }
    >
      <Row gutter={[8, 8]} style={{ marginBottom: 16 }}>
        <Col xs={24} md={10}>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Search name or code"
            onChange={(e) =>
              setFilters((f) => ({ ...f, search: e.target.value }))
            }
          />
        </Col>
        <Col xs={12} md={7}>
          <Select
            allowClear
            placeholder="Type"
            style={{ width: "100%" }}
            options={TYPE_OPTIONS}
            onChange={(v) => setFilters((f) => ({ ...f, type: v }))}
          />
        </Col>
        <Col xs={12} md={7}>
          <Select
            allowClear
            placeholder="Status"
            style={{ width: "100%" }}
            options={[
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
            onChange={(v) => setFilters((f) => ({ ...f, status: v }))}
          />
        </Col>
      </Row>

      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      <Modal
        open={formOpen}
        forceRender
        title={editing ? `Edit ${editing.code}` : "New product"}
        okText="Save"
        confirmLoading={save.isPending}
        onCancel={() => setFormOpen(false)}
        onOk={submit}
      >
        <Form
          form={form}
          layout="vertical"
          onValuesChange={(changed) => {
            // when the type changes on a new product, load that type's defaults
            if (changed.product_type) {
              form.setFieldsValue({
                min_savings: 0,
                interest_rate: null,
                ...DEFAULTS[changed.product_type],
              });
            }
          }}
        >
          <Row gutter={12}>
            <Col xs={24} md={8}>
              <Form.Item
                name="code"
                label="Code"
                rules={[
                  { required: true, message: "Enter a code" },
                  {
                    pattern: /^[A-Za-z0-9]{2,10}$/,
                    message: "2 to 10 letters or numbers",
                  },
                ]}
              >
                <Input disabled={!!editing} autoCapitalize="characters" />
              </Form.Item>
            </Col>
            <Col xs={24} md={16}>
              <Form.Item
                name="name"
                label="Product name"
                rules={[{ required: true, min: 2 }]}
              >
                <Input />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="product_type"
            label="Product type"
            rules={[{ required: true }]}
            extra={
              editing ? "The type cannot be changed after creation." : undefined
            }
          >
            <Select options={TYPE_OPTIONS} disabled={!!editing} />
          </Form.Item>

          {type && (
            <Form.Item
              name="collection_type"
              label="Collection"
              rules={[{ required: true }]}
            >
              <Select
                disabled={type === "fdr"}
                options={(COLLECTIONS_BY_TYPE[type] || []).map((c) => ({
                  value: c,
                  label: COLLECTION_LABEL[c],
                }))}
              />
            </Form.Item>
          )}

          {type === "general" && (
            <>
              <Form.Item
                name="min_savings"
                label="Minimum savings per collection"
              >
                <InputNumber
                  style={{ width: "100%" }}
                  min={0}
                  inputMode="decimal"
                />
              </Form.Item>
              <Form.Item
                name="allow_loan"
                label="Loan allowed"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
              {allowLoan && (
                <Form.Item
                  name="interest_rate"
                  label="Loan interest rate (flat, % per year)"
                  rules={[
                    { required: true, message: "Enter the interest rate" },
                  ]}
                >
                  <InputNumber
                    style={{ width: "100%" }}
                    min={0}
                    max={100}
                    step={0.5}
                    inputMode="decimal"
                  />
                </Form.Item>
              )}
            </>
          )}

          {type === "dps" && (
            <Form.Item
              name="min_interest_years"
              label="No interest before (completed years)"
              rules={[{ required: true, message: "Enter the years" }]}
              extra="Closing before this many years returns the savings only. Example: 3."
            >
              <InputNumber style={{ width: "100%" }} min={1} max={30} />
            </Form.Item>
          )}

          {(type === "dps" || type === "fdr") && (
            <Form.Item
              name="requires_group"
              label="Uses groups"
              valuePropName="checked"
              extra="Turn on only if this product is collected group wise."
            >
              <Switch />
            </Form.Item>
          )}
          <div style={{ fontWeight: 500, margin: "8px 0" }}>Fees</div>
          <Row gutter={12}>
            <Col xs={24} md={8}>
              <Form.Item name="admission_fee" label="Admission fee">
                <InputNumber
                  style={{ width: "100%" }}
                  min={0}
                  inputMode="decimal"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="passbook_fee" label="Passbook fee">
                <InputNumber
                  style={{ width: "100%" }}
                  min={0}
                  inputMode="decimal"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="share_amount" label="Share">
                <InputNumber
                  style={{ width: "100%" }}
                  min={0}
                  inputMode="decimal"
                />
              </Form.Item>
            </Col>
            {type === "general" && allowLoan && (
              <>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="loan_application_fee"
                    label="Loan application fee (per loan)"
                  >
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      inputMode="decimal"
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="risk_fund_percent"
                    label="Risk fund (% of loan amount)"
                  >
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      max={100}
                      step={0.5}
                      inputMode="decimal"
                    />
                  </Form.Item>
                </Col>
              </>
            )}
            <Col xs={24}>
              <Form.Item
                name="dropout_fee"
                label="Drop-out fee"
                extra="Deducted from the savings paid back when the member drops out or closes early."
              >
                <InputNumber
                  style={{ width: "100%" }}
                  min={0}
                  inputMode="decimal"
                />
              </Form.Item>
            </Col>
          </Row>
          {editing && (
            <Form.Item
              name="is_active"
              label="Product active"
              valuePropName="checked"
              extra="Inactive products no longer appear in admission or new loans. Existing data stays."
            >
              <Switch />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <MaturityRulesDrawer
        product={rulesFor}
        onClose={() => setRulesFor(null)}
      />
    </Card>
  );
}
