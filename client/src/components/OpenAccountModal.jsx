import { useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert, DatePicker, Form, Input, Modal, Select, message } from "antd";
import dayjs from "dayjs";
import api from "../api/axios";

const fmt = (n) => Number(n).toLocaleString();
const termText = (m) => (m % 12 === 0 ? `${m / 12} yr` : `${m} mo`);

export default function OpenAccountModal({
  open,
  client,
  takenProductIds,
  onClose,
  onDone,
}) {
  const [form] = Form.useForm();
  const productId = Form.useWatch("product_id", form);
  const ruleId = Form.useWatch("rule_id", form);
  const openedOn = Form.useWatch("opened_on", form);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ opened_on: dayjs() });
  }, [open, form]);

  const { data: products = [] } = useQuery({
    queryKey: ["products", "active"],
    queryFn: async () =>
      (await api.get("/products", { params: { status: "active" } })).data,
    enabled: open,
  });
  const available = products.filter((p) => !takenProductIds.includes(p.id));
  const product = available.find((p) => p.id === productId);
  const savingsOnly = !!product && product.product_type !== "general";
  const feeParts = product
    ? [
        ["Admission fee", product.admission_fee],
        ["Passbook fee", product.passbook_fee],
        ["Share", product.share_amount],
      ].filter(([, v]) => Number(v) > 0)
    : [];
  const feeTotal = feeParts.reduce((s, [, v]) => s + Number(v), 0);
  const { data: groups = [] } = useQuery({
    queryKey: ["groups", "open", productId],
    queryFn: async () =>
      (
        await api.get("/groups", {
          params: { product_id: productId, status: "active" },
        })
      ).data,
    enabled: open && !!product?.requires_group,
  });

  const { data: allRules = [] } = useQuery({
    queryKey: ["maturity-rules", productId],
    queryFn: async () =>
      (await api.get(`/products/${productId}/maturity-rules`)).data,
    enabled: open && savingsOnly,
  });
  const rules = allRules.filter((r) => r.is_active);
  const rule = rules.find((r) => r.id === ruleId);

  const save = useMutation({
    mutationFn: (body) => api.post(`/clients/${client.id}/accounts`, body),
    onSuccess: ({ data }) => {
      const fee =
        data.fees_total > 0 ? ` Fees collected: ${fmt(data.fees_total)}.` : "";
      message.success(
        `Account opened${data.member_no ? `. Member no: ${data.member_no}` : ""}.${fee}`,
      );
      onDone();
    },
    onError: (e) =>
      message.error(e.response?.data?.message || "Something went wrong"),
  });

  const submit = async () => {
    await form.validateFields();
    const v = form.getFieldsValue(true);
    save.mutate({
      product_id: v.product_id,
      group_id: product.requires_group ? v.group_id : null,
      member_no: product.requires_group ? v.member_no?.trim() || null : null,
      rule_id: savingsOnly ? v.rule_id : null,
      opened_on: v.opened_on.format("YYYY-MM-DD"),
    });
  };

  const ruleLabel = (r) =>
    product.product_type === "dps"
      ? `${termText(r.term_months)} | ${fmt(r.deposit_amount)} per installment | maturity ${fmt(r.maturity_amount)}`
      : `${termText(r.term_months)} | deposit ${fmt(r.deposit_amount)} | maturity ${fmt(r.maturity_amount)}`;

  return (
    <Modal
      open={open}
      forceRender
      title="Open account"
      okText="Open account"
      confirmLoading={save.isPending}
      onCancel={onClose}
      onOk={submit}
    >
      <Form
        form={form}
        layout="vertical"
        onValuesChange={(c) => {
          if (c.product_id)
            form.setFieldsValue({
              group_id: null,
              member_no: null,
              rule_id: null,
            });
        }}
      >
        <Form.Item
          name="product_id"
          label="Product"
          rules={[{ required: true, message: "Select a product" }]}
        >
          <Select
            placeholder="Select product"
            notFoundContent="No more products available"
            options={available.map((p) => ({
              value: p.id,
              label: `${p.name} (${p.code})`,
            }))}
          />
        </Form.Item>

        {product?.requires_group && (
          <>
            <Form.Item
              name="group_id"
              label="Group"
              rules={[{ required: true, message: "Select a group" }]}
              extra={
                groups.length === 0
                  ? "No active group for this product. Create one in Groups first."
                  : undefined
              }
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
            <Form.Item
              name="member_no"
              label="Member no"
              extra="Leave empty for the next number. A number is free again once its member has dropped out."
              rules={[
                {
                  pattern: /^[A-Za-z0-9-]{1,20}$/,
                  message: "Letters, numbers or - only (max 20)",
                },
              ]}
            >
              <Input
                maxLength={20}
                inputMode="numeric"
                placeholder="Automatic"
              />
            </Form.Item>
          </>
        )}

        {savingsOnly && (
          <Form.Item
            name="rule_id"
            label={
              product.product_type === "dps"
                ? "Installment and term"
                : "Deposit and term"
            }
            rules={[
              { required: true, message: "Select from the maturity table" },
            ]}
            extra={
              rules.length === 0
                ? "The maturity table is empty. Add rules in Products first."
                : undefined
            }
          >
            <Select
              placeholder="Select"
              options={rules.map((r) => ({ value: r.id, label: ruleLabel(r) }))}
            />
          </Form.Item>
        )}

        <Form.Item
          name="opened_on"
          label="Opening date"
          rules={[{ required: true }]}
        >
          <DatePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            allowClear={false}
            disabledDate={(d) =>
              d.isAfter(dayjs(), "day") ||
              d.isBefore(dayjs(client?.admission_date), "day")
            }
          />
        </Form.Item>

        {rule && openedOn && (
          <Alert
            type="info"
            showIcon
            message={`Maturity: ${fmt(rule.maturity_amount)} on ${openedOn.add(rule.term_months, "month").format("DD MMM YYYY")}`}
          />
        )}
        {feeTotal > 0 && (
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 12 }}
            message={`Collect from the member: ${feeParts.map(([n, v]) => `${n} ${fmt(v)}`).join(" + ")} = ${fmt(feeTotal)}`}
          />
        )}
      </Form>
    </Modal>
  );
}
