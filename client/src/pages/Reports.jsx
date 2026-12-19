import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from "antd";
import { PrinterOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { printReceiptPayment } from "../utils/printReceiptPayment";
import { printCashBook } from "../utils/printCashBook";
import LoanOutstandingTab from "../components/LoanOutstandingTab";
import LoansPaidTab from "../components/LoansPaidTab";

const FMT = "YYYY-MM-DD";
const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const amt = (n) => (Number(n) ? fmt(n) : "");
const noFuture = (d) => d && d.isAfter(dayjs(), "day");
const PRESETS = [
  { label: "Today", value: [dayjs(), dayjs()] },
  { label: "This month", value: [dayjs().startOf("month"), dayjs()] },
  {
    label: "Last month",
    value: [
      dayjs().subtract(1, "month").startOf("month"),
      dayjs().subtract(1, "month").endOf("month"),
    ],
  },
  { label: "This year", value: [dayjs().startOf("year"), dayjs()] },
];

/* ------------------------- receipt and payment ------------------------- */

const sideColumns = (title) => [
  {
    title,
    dataIndex: "name",
    key: "n",
    render: (v, r) => (r.bold ? <b>{v}</b> : v),
  },
  {
    title: "Amount",
    dataIndex: "amount",
    key: "a",
    align: "right",
    width: 130,
    render: (v, r) => (r.bold ? <b>{fmt(v)}</b> : fmt(v)),
  },
];

function ReceiptPayment() {
  const { user } = useAuth();
  const [range, setRange] = useState([dayjs().startOf("month"), dayjs()]);

  const params = { from: range[0].format(FMT), to: range[1].format(FMT) };
  const { data, isFetching, error } = useQuery({
    queryKey: ["rp-report", params],
    queryFn: async () =>
      (await api.get("/reports/receipt-payment", { params })).data,
    retry: false,
  });

  const print = () => {
    if (!printReceiptPayment({ data, printedBy: user.name }))
      message.warning(
        "The print window was blocked. Allow pop-ups for this site and try again.",
      );
  };

  const left = data
    ? [
        {
          key: "oc",
          name: "Opening balance: cash in hand",
          amount: data.opening_cash,
          bold: true,
        },
        {
          key: "ob",
          name: "Opening balance: bank",
          amount: data.opening_bank,
          bold: true,
        },
        ...data.receipts.map((r) => ({
          key: `r${r.code}`,
          name: r.name,
          amount: r.amount,
        })),
      ]
    : [];
  const right = data
    ? [
        ...data.payments.map((r) => ({
          key: `p${r.code}`,
          name: r.name,
          amount: r.amount,
        })),
        {
          key: "cc",
          name: "Closing balance: cash in hand",
          amount: data.closing_cash,
          bold: true,
        },
        {
          key: "cb",
          name: "Closing balance: bank",
          amount: data.closing_bank,
          bold: true,
        },
      ]
    : [];

  const dailyColumns = [
    {
      title: "Date",
      dataIndex: "date",
      render: (d) => dayjs(d).format("DD MMM YYYY, ddd"),
    },
    { title: "Opening", dataIndex: "opening", align: "right", render: fmt },
    {
      title: "Receipts",
      dataIndex: "receipts",
      align: "right",
      render: (v) => <span style={{ color: "#389e0d" }}>{fmt(v)}</span>,
    },
    {
      title: "Payments",
      dataIndex: "payments",
      align: "right",
      render: (v) => <span style={{ color: "#cf1322" }}>{fmt(v)}</span>,
    },
    {
      title: "Closing",
      dataIndex: "closing",
      align: "right",
      render: (v) => <b>{fmt(v)}</b>,
    },
  ];
  const itemTable = (rows) => (
    <Table
      size="small"
      pagination={false}
      rowKey="code"
      dataSource={rows}
      locale={{ emptyText: "None" }}
      showHeader={false}
      columns={[
        { dataIndex: "name" },
        { dataIndex: "amount", align: "right", width: 110, render: fmt },
      ]}
    />
  );

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={10}>
          <DatePicker.RangePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            allowClear={false}
            value={range}
            presets={PRESETS}
            disabledDate={noFuture}
            onChange={setRange}
          />
        </Col>
        <Col xs={24} md={6}>
          <Button
            block
            type="primary"
            icon={<PrinterOutlined />}
            onClick={print}
            disabled={!data || isFetching}
          >
            Print / Save as PDF
          </Button>
        </Col>
      </Row>

      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={error.response?.data?.message || "Could not load the report"}
        />
      )}
      {data && !data.check_ok && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="The report does not agree with the ledger balances. Please contact the administrator."
        />
      )}

      {data && (
        <Space wrap style={{ marginBottom: 12 }}>
          <Tag color="blue">Opening: {fmt(data.opening)}</Tag>
          <Tag color="green">Receipts: {fmt(data.total_receipts)}</Tag>
          <Tag color="red">Payments: {fmt(data.total_payments)}</Tag>
          <Tag color="gold">Closing: {fmt(data.closing)}</Tag>
        </Space>
      )}

      <Tabs
        items={[
          {
            key: "paid",
            label: "Loans fully paid (monthly)",
            children: <LoansPaidTab />,
          },
          {
            key: "summary",
            label: "Summary",
            children: data && (
              <Row gutter={[12, 12]}>
                <Col xs={24} md={12}>
                  <Table
                    size="small"
                    loading={isFetching}
                    pagination={false}
                    dataSource={left}
                    columns={sideColumns("Receipts")}
                    summary={() => (
                      <Table.Summary.Row>
                        <Table.Summary.Cell index={0}>
                          <b>Total</b>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={1} align="right">
                          <b>{fmt(data.opening + data.total_receipts)}</b>
                        </Table.Summary.Cell>
                      </Table.Summary.Row>
                    )}
                  />
                </Col>
                <Col xs={24} md={12}>
                  <Table
                    size="small"
                    loading={isFetching}
                    pagination={false}
                    dataSource={right}
                    columns={sideColumns("Payments")}
                    summary={() => (
                      <Table.Summary.Row>
                        <Table.Summary.Cell index={0}>
                          <b>Total</b>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={1} align="right">
                          <b>{fmt(data.total_payments + data.closing)}</b>
                        </Table.Summary.Cell>
                      </Table.Summary.Row>
                    )}
                  />
                </Col>
              </Row>
            ),
          },
          {
            key: "daily",
            label: "Date wise",
            children: data && (
              <Table
                size="small"
                loading={isFetching}
                rowKey="date"
                pagination={{ pageSize: 31, hideOnSinglePage: true }}
                dataSource={data.daily}
                columns={dailyColumns}
                scroll={{ x: "max-content" }}
                locale={{ emptyText: "No transactions in this period" }}
                expandable={{
                  expandedRowRender: (r) => (
                    <Row gutter={[16, 8]}>
                      <Col xs={24} md={12}>
                        <b>Receipts</b>
                        {itemTable(r.items.receipts)}
                      </Col>
                      <Col xs={24} md={12}>
                        <b>Payments</b>
                        {itemTable(r.items.payments)}
                      </Col>
                    </Row>
                  ),
                }}
              />
            ),
          },
          
        ]}
      />
    </>
  );
}

/* ------------------------------ cash book ------------------------------ */

function CashBook() {
  const { user } = useAuth();
  const [range, setRange] = useState([dayjs().startOf("month"), dayjs()]);
  const [account, setAccount] = useState("cash");

  const { data: accounts = [] } = useQuery({
    queryKey: ["cash-accounts"],
    queryFn: async () => (await api.get("/reports/cash-accounts")).data,
  });

  const params = {
    account,
    from: range[0].format(FMT),
    to: range[1].format(FMT),
  };
  const { data, isFetching, error } = useQuery({
    queryKey: ["cash-book", params],
    queryFn: async () => (await api.get("/reports/cash-book", { params })).data,
    retry: false,
  });

  // entries with a day total after each date
  const tableRows = [];
  if (data) {
    let i = 0;
    while (i < data.rows.length) {
      const date = data.rows[i].date;
      let r = 0,
        p = 0,
        last = 0;
      while (i < data.rows.length && data.rows[i].date === date) {
        const x = data.rows[i];
        tableRows.push({ ...x, kind: "entry", key: `e${i}` });
        r += x.receipt;
        p += x.payment;
        last = x.balance;
        i++;
      }
      tableRows.push({
        kind: "day",
        key: `d${date}`,
        date,
        receipt: r,
        payment: p,
        balance: last,
      });
    }
  }

  const print = () => {
    if (!printCashBook({ data, tableRows, printedBy: user.name }))
      message.warning(
        "The print window was blocked. Allow pop-ups for this site and try again.",
      );
  };

  const columns = [
    {
      title: "Date",
      dataIndex: "date",
      key: "d",
      render: (d, r) =>
        r.kind === "day" ? <b>Day total</b> : dayjs(d).format("DD MMM YYYY"),
    },
    {
      title: "Particulars",
      dataIndex: "description",
      key: "p",
      render: (v, r) =>
        r.kind === "day" ? (
          ""
        ) : (
          <span>
            {v}
            {r.heads && (
              <div style={{ color: "#888", fontSize: 12 }}>{r.heads}</div>
            )}
          </span>
        ),
    },
    {
      title: "Receipt",
      dataIndex: "receipt",
      key: "r",
      align: "right",
      render: (v, r) => (r.kind === "day" ? <b>{amt(v)}</b> : amt(v)),
    },
    {
      title: "Payment",
      dataIndex: "payment",
      key: "pm",
      align: "right",
      render: (v, r) => (r.kind === "day" ? <b>{amt(v)}</b> : amt(v)),
    },
    {
      title: "Balance",
      dataIndex: "balance",
      key: "b",
      align: "right",
      render: (v) => <b>{fmt(v)}</b>,
    },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={8}>
          <Select
            style={{ width: "100%" }}
            value={account}
            onChange={setAccount}
            options={accounts.map((a) => ({ value: a.key, label: a.label }))}
          />
        </Col>
        <Col xs={24} md={10}>
          <DatePicker.RangePicker
            style={{ width: "100%" }}
            format="DD-MM-YYYY"
            allowClear={false}
            value={range}
            presets={PRESETS}
            disabledDate={noFuture}
            onChange={setRange}
          />
        </Col>
        <Col xs={24} md={6}>
          <Button
            block
            type="primary"
            icon={<PrinterOutlined />}
            onClick={print}
            disabled={!data || isFetching}
          >
            Print / Save as PDF
          </Button>
        </Col>
      </Row>

      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={error.response?.data?.message || "Could not load the book"}
        />
      )}
      {data && !data.check_ok && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="The book does not agree with the ledger balance. Please contact the administrator."
        />
      )}

      {data && (
        <>
          <Space wrap style={{ marginBottom: 12 }}>
            <Tag color="blue">Opening: {fmt(data.opening)}</Tag>
            <Tag color="green">Receipts: {fmt(data.total_receipts)}</Tag>
            <Tag color="red">Payments: {fmt(data.total_payments)}</Tag>
            <Tag color="gold">Closing: {fmt(data.closing)}</Tag>
          </Space>
          <Table
            size="small"
            loading={isFetching}
            pagination={false}
            scroll={{ x: "max-content" }}
            rowKey="key"
            dataSource={tableRows}
            columns={columns}
            rowClassName={(r) =>
              r.kind === "day" ? "ant-table-row-selected" : ""
            }
            locale={{ emptyText: "No transactions in this period" }}
            title={() => (
              <>
                {data.title}. Opening balance: <b>{fmt(data.opening)}</b>
              </>
            )}
            footer={() => (
              <>
                Closing balance: <b>{fmt(data.closing)}</b>
              </>
            )}
          />
        </>
      )}
    </>
  );
}

export default function Reports() {
  return (
    <Card title="Reports">
      <Tabs
        items={[
          {
            key: "rp",
            label: "Receipt and payment",
            children: <ReceiptPayment />,
          },
          { key: "cb", label: "Cash book / bank book", children: <CashBook /> },
          {
            key: "loans",
            label: "Loan outstanding / overdue",
            children: <LoanOutstandingTab />,
          },
        ]}
      />
    </Card>
  );
}
