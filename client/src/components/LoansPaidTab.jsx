import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Col, DatePicker, Row, Select, Space, Table, Tag, message } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';
import { printLoansPaid } from '../utils/printLoansPaid';

const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

export default function LoansPaidTab() {
  const { user } = useAuth();
  const [month, setMonth] = useState(dayjs());
  const [productId, setProductId] = useState();

  const { data: products = [] } = useQuery({
    queryKey: ['products', 'loan'],
    queryFn: async () => (await api.get('/products', { params: { loan: 1 } })).data,
  });

  const params = { month: month.format('YYYY-MM'), product_id: productId };
  const { data, isFetching, error } = useQuery({
    queryKey: ['loans-paid', params],
    queryFn: async () => (await api.get('/reports/loans-paid', { params })).data,
    retry: false,
  });

  const print = () => {
    const ok = printLoansPaid({
      data, monthLabel: month.format('MMMM YYYY'),
      productName: products.find((p) => p.id === productId)?.name, printedBy: user.name,
    });
    if (!ok) message.warning('The print window was blocked. Allow pop-ups for this site and try again.');
  };

  const columns = [
    { title: 'Group no', dataIndex: 'group_code' },
    { title: 'Member no', dataIndex: 'member_no', render: (v) => v || '-' },
    { title: 'Name', dataIndex: 'name', render: (n, r) => (
        <span>{n}<div style={{ color: '#888', fontSize: 12 }}>{r.client_code} | {r.loan_no}</div></span>) },
    { title: 'Loan amount', dataIndex: 'principal', align: 'right', render: fmt },
    { title: 'Last installment', dataIndex: 'last_installment', align: 'right', render: fmt },
    { title: 'Date', dataIndex: 'paid_on', render: (d) => dayjs(d).format('DD MMM YYYY') },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={6}>
          <DatePicker picker="month" style={{ width: '100%' }} format="MMMM YYYY" allowClear={false}
                      value={month} onChange={setMonth} disabledDate={(d) => d.isAfter(dayjs(), 'month')} />
        </Col>
        <Col xs={24} md={9}>
          <Select allowClear placeholder="All products" style={{ width: '100%' }} onChange={setProductId}
                  options={products.map((p) => ({ value: p.id, label: p.name }))} />
        </Col>
        <Col xs={24} md={6}>
          <Button block type="primary" icon={<PrinterOutlined />} onClick={print}
                  disabled={!data || isFetching || data.rows.length === 0}>Print / Save as PDF</Button>
        </Col>
      </Row>

      {error && <Alert type="error" showIcon style={{ marginBottom: 12 }}
                       message={error.response?.data?.message || 'Could not load the report'} />}
      {data && (
        <Space wrap style={{ marginBottom: 12 }}>
          <Tag color="green">Loans fully paid in {month.format('MMMM YYYY')}: {data.total_loans}</Tag>
          <Tag color="blue">Total loan amount: {fmt(data.total_amount)}</Tag>
        </Space>
      )}
      <Table size="small" loading={isFetching} rowKey="id" dataSource={data?.rows ?? []} columns={columns}
             scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
             locale={{ emptyText: 'No loans were fully paid in this month' }} />
    </>
  );
}