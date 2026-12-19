import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Col, DatePicker, Row, Select, Space, Table, Tag, message } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';
import { printCollectionSheet } from '../utils/printCollectionSheet';

const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const noFuture = (d) => d && d.isAfter(dayjs(), 'day');

export default function CollectionSheetTab() {
  const { user } = useAuth();
  const [date, setDate] = useState(dayjs());
  const [productId, setProductId] = useState();
  const [groupId, setGroupId] = useState('all');
  const [sections, setSections] = useState(null);
  const [loading, setLoading] = useState(false);

  const { data: products = [] } = useQuery({
    queryKey: ['products', 'active'],
    queryFn: async () => (await api.get('/products', { params: { status: 'active' } })).data,
  });
  const product = products.find((p) => p.id === productId);
  const needsGroup = !!product?.requires_group;

  const { data: groups = [] } = useQuery({
    queryKey: ['groups', 'sheet', productId],
    queryFn: async () => (await api.get('/groups', { params: { product_id: productId, status: 'active' } })).data,
    enabled: needsGroup,
  });

  const load = async () => {
    setLoading(true);
    try {
      const targets = needsGroup
        ? (groupId === 'all' ? groups : groups.filter((g) => g.id === groupId))
        : [null];
      if (targets.length === 0) { message.warning('No group to load'); setSections([]); return; }
      const results = await Promise.all(targets.map((g) =>
        api.get('/vouchers/sheet', {
          params: { product_id: productId, group_id: g?.id, date: date.format('YYYY-MM-DD') },
        }).then((r) => ({ group: g, rows: r.data.rows }))));
      setSections(results.filter((s) => s.rows.length > 0));
    } catch (e) {
      message.error(e.response?.data?.message || 'Could not load the sheet');
      setSections(null);
    } finally {
      setLoading(false);
    }
  };

  const print = () => {
    if (!printCollectionSheet({ date: date.format('YYYY-MM-DD'), product, sections, printedBy: user.name }))
      message.warning('The print window was blocked. Allow pop-ups for this site and try again.');
  };

  const general = product?.product_type === 'general';
  const columns = [
    { title: 'No', dataIndex: 'member_no', render: (v) => v || '-' },
    { title: 'Member', dataIndex: 'name', render: (n, r) => (
        <span>{n}{r.loan && <Tag color="blue" style={{ marginLeft: 6 }}>Loan</Tag>}
          <div style={{ color: '#888', fontSize: 12 }}>{r.client_code}</div></span>) },
    { title: general ? 'Mandatory payable' : 'Payable', dataIndex: 'payable', align: 'right',
      render: (v, r) => fmt(r.collected_today ? 0 : v) },
    ...(general ? [
      { title: 'Loan overdue', key: 'lo', align: 'right', render: (_, r) => (r.loan ? fmt(r.loan.arrears) : '') },
      { title: 'Loan payable', key: 'lp', align: 'right',
        render: (_, r) => (r.loan ? fmt(r.loan.paid_today ? 0 : r.loan.payable) : '') },
    ] : []),
  ];

  const total = (rows, f) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={5}>
          <DatePicker style={{ width: '100%' }} format="DD-MM-YYYY" allowClear={false} value={date}
                      disabledDate={noFuture} onChange={(d) => { setDate(d); setSections(null); }} />
        </Col>
        <Col xs={24} md={8}>
          <Select style={{ width: '100%' }} placeholder="Product" value={productId}
                  options={products.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))}
                  onChange={(v) => { setProductId(v); setGroupId('all'); setSections(null); }} />
        </Col>
        {needsGroup && (
          <Col xs={24} md={6}>
            <Select style={{ width: '100%' }} value={groupId} showSearch optionFilterProp="label"
                    options={[{ value: 'all', label: 'All groups' },
                      ...groups.map((g) => ({ value: g.id, label: `${g.code} - ${g.name}` }))]}
                    onChange={(v) => { setGroupId(v); setSections(null); }} />
          </Col>
        )}
        <Col xs={24} md={5}>
          <Button block type="primary" disabled={!productId} loading={loading} onClick={load}>Load sheet</Button>
        </Col>
      </Row>

      {!sections && <Alert type="info" showIcon message="Select the date, product and group, then load the sheet." />}

      {sections && (
        <>
          <Space wrap style={{ marginBottom: 12 }}>
            <Tag color="blue">{sections.length} group(s)</Tag>
            <Tag color="blue">{sections.reduce((s, x) => s + x.rows.length, 0)} members</Tag>
            <Button type="primary" icon={<PrinterOutlined />} onClick={print} disabled={sections.length === 0}>
              Print / Save as PDF
            </Button>
          </Space>
          {sections.length === 0 && <Alert type="warning" showIcon message="No members to collect from." />}
          {sections.map((s) => (
            <Table key={s.group?.id ?? 'all'} size="small" rowKey="account_id" pagination={false}
                   style={{ marginBottom: 16 }} scroll={{ x: 'max-content' }} dataSource={s.rows} columns={columns}
                   title={() => <b>{s.group ? `${s.group.code} - ${s.group.name}` : product.name}</b>}
                   footer={() => (
                     <span>{s.rows.length} members | payable{' '}
                       <b>{fmt(total(s.rows, (r) => (r.collected_today ? 0 : r.payable)))}</b>
                       {general && <> | loan payable{' '}
                         <b>{fmt(total(s.rows, (r) => (r.loan && !r.loan.paid_today ? r.loan.payable : 0)))}</b></>}</span>)} />
          ))}
        </>
      )}
    </>
  );
}