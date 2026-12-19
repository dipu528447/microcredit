import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, DatePicker, Input, Row, Select, Space, Tabs, Tag, message } from 'antd';
import { PlusOutlined, PrinterOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';
import ResponsiveTable from '../components/ResponsiveTable';
import ClientFormModal from '../components/ClientFormModal';
import { printAdmissionRegister } from '../utils/printAdmissionRegister';

const STATUS_LABEL = { active: 'Active', dropped_out: 'Dropped out', closed: 'Closed' };

/* ------------------------------ clients ------------------------------ */

function ClientList() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);

  const { data = [], isFetching } = useQuery({
    queryKey: ['clients', search],
    queryFn: async () => (await api.get('/clients', { params: { search } })).data,
  });

  const columns = [
    { title: 'Client', dataIndex: 'name', render: (n, r) => `${r.client_code} - ${n}` },
    { title: 'Phone', dataIndex: 'phone', render: (v) => v || '-' },
    { title: 'National ID', dataIndex: 'national_id', render: (v) => v || '-' },
    { title: 'Admitted', dataIndex: 'admission_date', render: (d) => dayjs(d).format('DD MMM YYYY') },
    { title: 'Products', dataIndex: 'product_codes',
      render: (c) => c ? c.split(',').map((x) => <Tag key={x}>{x}</Tag>) : <Tag color="warning">No account</Tag> },
    { title: 'Status', dataIndex: 'status',
      render: (s) => <Tag color={s === 'active' ? 'success' : 'default'}>{s === 'active' ? 'Active' : 'Dropped out'}</Tag> },
    { title: '', key: 'open', render: (_, r) => <Button size="small" onClick={() => navigate(`/admission/${r.id}`)}>Open</Button> },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 16 }}>
        <Col xs={24} md={18}>
          <Input allowClear prefix={<SearchOutlined />}
                 placeholder="Search name, client code, phone or National ID"
                 onChange={(e) => setSearch(e.target.value)} />
        </Col>
        <Col xs={24} md={6}>
          <Button block type="primary" icon={<PlusOutlined />} onClick={() => setFormOpen(true)}>New admission</Button>
        </Col>
      </Row>

      <ResponsiveTable columns={columns} data={data} loading={isFetching}
                       onRowClick={(r) => navigate(`/admission/${r.id}`)} />

      <ClientFormModal open={formOpen} client={null} onClose={() => setFormOpen(false)}
                       onSaved={(id) => { setFormOpen(false); navigate(`/admission/${id}`); }} />
    </>
  );
}

/* -------------------------- admission register -------------------------- */

function AdmissionRegister() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [month, setMonth] = useState(dayjs());
  const [productId, setProductId] = useState();

  const { data: products = [] } = useQuery({
    queryKey: ['products', 'all'],
    queryFn: async () => (await api.get('/products')).data,
  });

  const monthStr = month.format('YYYY-MM');
  const { data, isFetching, error } = useQuery({
    queryKey: ['admission-register', monthStr, productId ?? null],
    queryFn: async () => (await api.get('/clients/register', { params: { month: monthStr, product_id: productId } })).data,
  });
  const rows = data?.rows ?? [];

  // count per product
  const counts = new Map();
  rows.forEach((r) => counts.set(r.product_name, (counts.get(r.product_name) || 0) + 1));

  const print = () => {
    const ok = printAdmissionRegister({
      monthLabel: month.format('MMMM YYYY'),
      productName: products.find((p) => p.id === productId)?.name,
      rows,
      printedBy: user.name,
    });
    if (!ok) message.warning('The print window was blocked. Allow pop-ups for this site and try again.');
  };

  const columns = [
    { title: 'Client', dataIndex: 'name', key: 'name', render: (n, r) => (
        <span>{n}<div style={{ color: '#888', fontSize: 12 }}>{r.client_code}</div></span>) },
    { title: 'Product', dataIndex: 'product_name', key: 'prod' },
    { title: 'Group-No', key: 'grp', render: (_, r) => (r.group_code ? `${r.group_code}-${r.member_no}` : '-') },
    { title: 'Father / husband', dataIndex: 'father_or_husband', key: 'f', render: (v) => v || '-' },
    { title: 'Phone', dataIndex: 'phone', key: 'ph', render: (v) => v || '-' },
    { title: 'National ID', dataIndex: 'national_id', key: 'nid', render: (v) => v || '-' },
    { title: 'Admission date', dataIndex: 'admission_date', key: 'ad', render: (v) => dayjs(v).format('DD MMM YYYY') },
    { title: 'Account opened', dataIndex: 'opened_on', key: 'op', render: (v) => dayjs(v).format('DD MMM YYYY') },
    { title: 'Installment / deposit', dataIndex: 'deposit_amount', key: 'dep',
      render: (v, r) => (r.product_type === 'general' ? '-' : Number(v).toLocaleString()) },
    { title: 'Status', dataIndex: 'status', key: 'st',
      render: (s) => <Tag color={s === 'active' ? 'success' : 'default'}>{STATUS_LABEL[s] || s}</Tag> },
    { title: '', key: 'o', render: (_, r) => (
        <Button size="small" onClick={() => navigate(`/admission/${r.client_id}`)}>Open</Button>) },
  ];

  return (
    <>
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={6}>
          <DatePicker picker="month" style={{ width: '100%' }} format="MMMM YYYY" allowClear={false}
                      value={month} onChange={setMonth} disabledDate={(d) => d.isAfter(dayjs(), 'month')} />
        </Col>
        <Col xs={24} md={10}>
          <Select allowClear placeholder="All products" style={{ width: '100%' }} onChange={setProductId}
                  options={products.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))} />
        </Col>
        <Col xs={24} md={8}>
          <Button block type="primary" icon={<PrinterOutlined />} onClick={print}
                  disabled={isFetching || rows.length === 0}>Print</Button>
        </Col>
      </Row>

      {error && <Alert type="error" showIcon style={{ marginBottom: 12 }}
                       message={error.response?.data?.message || 'Could not load the register'} />}

      <Space wrap style={{ marginBottom: 12 }}>
        <span>Total admissions in {month.format('MMMM YYYY')}: <b>{rows.length}</b></span>
        {[...counts].map(([name, n]) => <Tag key={name} color="blue">{name}: {n}</Tag>)}
      </Space>

      <ResponsiveTable columns={columns} data={rows} rowKey="account_id" loading={isFetching} />
    </>
  );
}

export default function Admission() {
  return (
    <Card title="Admission">
      <Tabs items={[
        { key: 'clients', label: 'Clients', children: <ClientList /> },
        { key: 'register', label: 'Admission register', children: <AdmissionRegister /> },
      ]} />
    </Card>
  );
}