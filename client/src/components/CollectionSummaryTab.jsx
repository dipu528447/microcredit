import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Col, DatePicker, Row, Select, Space, Table, Tag } from "antd";
import dayjs from "dayjs";
import api from "../api/axios";

const FMT = "YYYY-MM-DD";
const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const dash = (v) => (Number(v) ? fmt(v) : "-");

export default function CollectionSummaryTab() {
  const [range, setRange] = useState([dayjs().startOf("month"), dayjs()]);
  const [productId, setProductId] = useState();

  const { data: products = [] } = useQuery({
    queryKey: ["products", "all"],
    queryFn: async () => (await api.get("/products")).data,
  });

  const params = {
    from: range[0].format(FMT),
    to: range[1].format(FMT),
    product_id: productId,
  };
  const {
    data = [],
    isFetching,
    error,
  } = useQuery({
    queryKey: ["collection-summary", params],
    queryFn: async () =>
      (await api.get("/vouchers/collection-summary", { params })).data,
    retry: false,
  });

  const sum = (k) => data.reduce((s, r) => s + Number(r[k]), 0);
  const columns = [
    {
      title: "Date",
      dataIndex: "voucher_date",
      render: (d) => dayjs(d).format("DD MMM YYYY, ddd"),
    },
    { title: "Product", dataIndex: "product_name" },
    {
      title: "Group",
      dataIndex: "group_code",
      render: (c, r) => (c ? `${c} - ${r.group_name}` : "-"),
    },
    { title: "Vouchers", dataIndex: "vouchers", align: "right", render: dash },
    {
      title: "Mandatory",
      dataIndex: "mandatory",
      align: "right",
      render: dash,
    },
    {
      title: "Additional",
      dataIndex: "additional",
      align: "right",
      render: dash,
    },
    { title: "Loan", dataIndex: "loan", align: "right", render: dash },
    {
      title: "Voucher total",
      dataIndex: "total",
      align: "right",
      render: dash,
    },
    {
      title: "Admission fee",
      dataIndex: "admission",
      align: "right",
      render: dash,
    },
    {
      title: "Passbook fee",
      dataIndex: "passbook",
      align: "right",
      render: dash,
    },
    { title: "Share", dataIndex: "share", align: "right", render: dash },
    {
      title: "Loan application fee",
      dataIndex: "loan_application",
      align: "right",
      render: dash,
    },
    {
      title: "Risk fund",
      dataIndex: "risk_fund",
      align: "right",
      render: dash,
    },
    {
      title: "Drop-out fee (deducted)",
      dataIndex: "dropout",
      align: "right",
      render: dash,
    },
    {
      title: "Total collected",
      dataIndex: "grand_total",
      align: "right",
      render: (v) => <b>{fmt(v)}</b>,
    },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={10}>
          <DatePicker.RangePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            allowClear={false}
            value={range}
            disabledDate={(d) => d.isAfter(dayjs(), "day")}
            onChange={setRange}
          />
        </Col>
        <Col xs={24} md={8}>
          <Select
            allowClear
            placeholder="All products"
            style={{ width: "100%" }}
            onChange={setProductId}
            options={products.map((p) => ({ value: p.id, label: p.name }))}
          />
        </Col>
      </Row>
      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={
            error.response?.data?.message || "Could not load the summary"
          }
        />
      )}
      <Space wrap style={{ marginBottom: 12 }}>
        <Tag color="green">Mandatory: {fmt(sum("mandatory"))}</Tag>
        <Tag color="green">Additional: {fmt(sum("additional"))}</Tag>
        <Tag color="blue">Loan: {fmt(sum("loan"))}</Tag>
        <Tag color="purple">Fees received: {fmt(sum("fees_cash"))}</Tag>
        <Tag color="orange">Drop-out fee deducted: {fmt(sum("dropout"))}</Tag>
        <Tag color="gold">Total collected: {fmt(sum("grand_total"))}</Tag>
      </Space>
      <Table
        size="small"
        loading={isFetching}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        rowKey={(r) => `${r.voucher_date}-${r.product_name}-${r.group_code}`}
        dataSource={data}
        columns={columns}
        scroll={{ x: "max-content" }}
        locale={{ emptyText: "No collections in this period" }}
        summary={() =>
          data.length ? (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={3}>
                <b>Total</b>
              </Table.Summary.Cell>
              {[
                "vouchers",
                "mandatory",
                "additional",
                "loan",
                "total",
                "admission",
                "passbook",
                "share",
                "loan_application",
                "risk_fund",
                "dropout",
                "grand_total",
              ].map((k, i) => (
                <Table.Summary.Cell key={k} index={i + 3} align="right">
                  <b>{dash(sum(k))}</b>
                </Table.Summary.Cell>
              ))}
            </Table.Summary.Row>
          ) : null
        }
      />
    </>
  );
}
