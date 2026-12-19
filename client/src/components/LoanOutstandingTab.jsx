import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Col, Row, Segmented, Select, Space, Switch, Table, Tag, message } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';
import { printLoanOutstanding } from '../utils/printLoanOutstanding';

const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const dayColor = (d) => (d <= 0 ? 'green' : d <= 7 ? 'gold' : d <= 30 ? 'orange' : 'red');

export default function LoanOutstandingTab() {
  const { user } = useAuth();
  const [productId, setProductId] = useState();
  const [groupId, setGroupId] = useState();
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [view, setView] = useState('detail');

  const { data: products = [] } = useQuery({
    queryKey: ['products', 'loan'],
    queryFn: async () => (await api.get('/products', { params: { loan: 1 } })).data,
  });
  const { data: groups = [] } = useQuery({
    queryKey: ['groups', 'loan-report', productId],
    queryFn: async () => (await api.get('/groups', { params: { product_id: productId } })).data,
    enabled: !!productId,
  });

  const params = { product_id: productId, group_id: groupId, only_overdue: onlyOverdue ? 1 : 0 };
  const { data, isFetching, error } = useQuery({
    queryKey: ['loan-outstanding', params],
    queryFn: async () => (await api.get('/reports/loan-outstanding', { params })).data,
    retry: false,
  });

  const filterText = [
    products.find((p) => p.id === productId)?.name,
    groups.find((g) => g.id === groupId) && `Group ${groups.find((g) => g.id === groupId).code}`,
    onlyOverdue && 'Overdue loans only',
  ].filter(Boolean).join(' | ');

  const print = () => {
    if (!printLoanOutstanding({ data, filterText, printedBy: user.name }))
      message.warning('The print window was blocked. Allow pop-ups for this site and try again.');
  };

  // summary per group
  const byGroup = [];
  if (data) {
    const map = new Map();
    data.rows.forEach((r) => {
      if (!map.has(r.group_id)) {
        const x = { key: r.group_id, group: `${r.group_code} - ${r.group_name}`, supervisor: r.supervisor_name,
          loans: 0, overdue_loans: 0, outstanding: 0, due_now: 0, overdue: 0 };
        map.set(r.group_id, x); byGroup.push(x);
      }
      const x = map.get(r.group_id);
      x.loans += 1; x.outstanding += r.outstanding; x.due_now += r.due_now; x.overdue += r.overdue;
      if (r.overdue > 0.001) x.overdue_loans += 1;
    });
  }

  const detailCols = [
    { title: 'Member', key: 'm', render: (_, r) => (
        <span>{r.group_code}-{r.member_no} {r.name}
          <div style={{ color: '#888', fontSize: 12 }}>{r.client_code} | {r.loan_no}</div></span>) },
    { title: 'Disbursed', dataIndex: 'disbursed_on', render: (d) => dayjs(d).format('DD MMM YYYY') },
    { title: 'Total payable', dataIndex: 'total_payable', align: 'right', render: fmt },
    { title: 'Paid', dataIndex: 'paid', align: 'right', render: fmt },
    { title: 'Outstanding', dataIndex: 'outstanding', align: 'right', render: (v) => <b>{fmt(v)}</b> },
    { title: 'Due now', dataIndex: 'due_now', align: 'right', render: fmt },
    { title: 'Overdue', dataIndex: 'overdue', align: 'right',
      render: (v) => (v > 0.001 ? <b style={{ color: '#cf1322' }}>{fmt(v)}</b> : '-') },
    { title: 'Overdue inst.', dataIndex: 'overdue_count', align: 'right', render: (v) => v || '-' },
    { title: 'Days', dataIndex: 'days_overdue', align: 'right',
      render: (d) => <Tag color={dayColor(d)}>{d > 0 ? d : 'Current'}</Tag> },
  ];
  const groupCols = [
    { title: 'Group', dataIndex: 'group' },
    { title: 'Supervisor', dataIndex: 'supervisor', render: (v) => v || '-' },
    { title: 'Loans', dataIndex: 'loans', align: 'right' },
    { title: 'Overdue loans', dataIndex: 'overdue_loans', align: 'right' },
    { title: 'Outstanding', dataIndex: 'outstanding', align: 'right', render: (v) => <b>{fmt(v)}</b> },
    { title: 'Due now', dataIndex: 'due_now', align: 'right', render: fmt },
    { title: 'Overdue', dataIndex: 'overdue', align: 'right',
      render: (v) => (v > 0.001 ? <b style={{ color: '#cf1322' }}>{fmt(v)}</b> : '-') },
  ];

  const t = data?.totals;
  const a = data?.aging;
  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }} align="middle">
        <Col xs={24} md={6}>
          <Select allowClear placeholder="All products" style={{ width: '100%' }}
                  options={products.map((p) => ({ value: p.id, label: p.name }))}
                  onChange={(v) => { setProductId(v); setGroupId(undefined); }} />
        </Col>
        <Col xs={24} md={6}>
          <Select allowClear showSearch optionFilterProp="label" placeholder="All groups" style={{ width: '100%' }}
                  disabled={!productId} value={groupId} onChange={setGroupId}
                  options={groups.map((g) => ({ value: g.id, label: `${g.code} - ${g.name}` }))} />
        </Col>
        <Col xs={12} md={4}>
          <Space><Switch checked={onlyOverdue} onChange={setOnlyOverdue} /> Overdue only</Space>
        </Col>
        <Col xs={12} md={5}>
          <Button block type="primary" icon={<PrinterOutlined />} onClick={print} disabled={!data || isFetching}>
            Print / Save as PDF
          </Button>
        </Col>
      </Row>

      {error && <Alert type="error" showIcon style={{ marginBottom: 12 }}
                       message={error.response?.data?.message || 'Could not load the report'} />}

      {data && (
        <>
          <Alert type="info" showIcon style={{ marginBottom: 12 }}
                 message={`As on ${dayjs(data.as_of).format('DD MMM YYYY')}. Overdue means installments due before today that are still unpaid.`} />
          <Space wrap style={{ marginBottom: 8 }}>
            <Tag color="blue">Loans: {t.loans} (overdue {t.overdue_loans})</Tag>
            <Tag color="blue">Outstanding: {fmt(t.outstanding)}</Tag>
            <Tag color="geekblue">Principal outstanding: {fmt(t.principal_outstanding)}</Tag>
            <Tag color="gold">Due now: {fmt(t.due_now)}</Tag>
            <Tag color="red">Overdue: {fmt(t.overdue)}</Tag>
          </Space>
          <div style={{ marginBottom: 12 }}>
            <Space wrap>
              <Tag color="green">Not overdue: {a.current.loans}</Tag>
              <Tag color="gold">1-7 days: {a.d1_7.loans} ({fmt(a.d1_7.overdue)})</Tag>
              <Tag color="orange">8-30 days: {a.d8_30.loans} ({fmt(a.d8_30.overdue)})</Tag>
              <Tag color="red">31-90 days: {a.d31_90.loans} ({fmt(a.d31_90.overdue)})</Tag>
              <Tag color="volcano">Over 90 days: {a.d90p.loans} ({fmt(a.d90p.overdue)})</Tag>
            </Space>
          </div>

          <Segmented style={{ marginBottom: 12 }} value={view} onChange={setView}
                     options={[{ value: 'detail', label: 'Loan wise' }, { value: 'group', label: 'Group wise' }]} />

          {view === 'detail' ? (
            <Table size="small" loading={isFetching} rowKey="id" dataSource={data.rows} columns={detailCols}
                   scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
                   locale={{ emptyText: 'No loans match the filters' }} />
          ) : (
            <Table size="small" loading={isFetching} pagination={false} dataSource={byGroup} columns={groupCols}
                   scroll={{ x: 'max-content' }} locale={{ emptyText: 'No loans match the filters' }} />
          )}
        </>
      )}
    </>
  );
}