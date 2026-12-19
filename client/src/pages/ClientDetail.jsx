import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Col, Descriptions, Result, Row, Space, Spin, Tag } from 'antd';
import { ArrowLeftOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import ResponsiveTable from '../components/ResponsiveTable';
import DocUpload from '../components/DocUpload';
import ClientFormModal from '../components/ClientFormModal';
import OpenAccountModal from '../components/OpenAccountModal';
import StatementModal from '../components/StatementModal';

const fmt = (n) => Number(n).toLocaleString();
const date = (d) => (d ? dayjs(d).format('DD MMM YYYY') : '-');
const DOCS = [
  ['photo', 'Client photo'], ['nid_front', 'National ID (front)'],
  ['nid_back', 'National ID (back)'], ['admission_form', 'Admission form'],
];

export default function ClientDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [statementFor, setStatementFor] = useState(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['client', id],
    queryFn: async () => (await api.get(`/clients/${id}`)).data,
  });

  if (isLoading) return <Spin style={{ display: 'block', margin: 40 }} />;
  if (isError || !data) {
    return <Result status="404" title="Client not found"
                   extra={<Button onClick={() => navigate('/admission')}>Back</Button>} />;
  }

  const { client, accounts, documents } = data;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['client', id] });
    qc.invalidateQueries({ queryKey: ['clients'] });
    qc.invalidateQueries({ queryKey: ['groups'] });
  };

  const columns = [
    { title: 'Product', dataIndex: 'product_name', render: (n, r) => `${n} (${r.product_code})` },
    { title: 'Group / member', dataIndex: 'group_code',
      render: (g, r) => (g ? `${g}-${r.member_no} (${r.group_name})` : '-') },
    { title: 'Details', dataIndex: 'product_type', render: (t, r) => {
        if (t === 'general') return `Opened ${date(r.opened_on)}`;
        return `${t === 'dps' ? 'Installment' : 'Deposit'} ${fmt(r.deposit_amount)} | matures ${date(r.maturity_date)} for ${fmt(r.maturity_amount)}`;
      } },
    { title: 'Savings', dataIndex: 'savings_balance', render: fmt },
    { title: 'Status', dataIndex: 'status',
      render: (s) => <Tag color={s === 'active' ? 'success' : 'default'}>{s.replace('_', ' ')}</Tag> },
    { title: '', key: 'statement',
      render: (_, r) => <Button size="small" onClick={() => setStatementFor(r)}>Statement</Button> },
  ];

  const info = [
    { key: 'f', label: 'Father / husband', children: client.father_or_husband || '-' },
    { key: 'p', label: 'Phone', children: client.phone || '-' },
    { key: 'n', label: 'National ID', children: client.national_id || '-' },
    { key: 'd', label: 'Date of birth', children: date(client.date_of_birth) },
    { key: 'a', label: 'Admission date', children: date(client.admission_date) },
    { key: 'ad', label: 'Address', children: client.address || '-' },
    { key: 'nn', label: 'Nominee', children: client.nominee_name
        ? `${client.nominee_name}${client.nominee_relation ? ` (${client.nominee_relation})` : ''}` : '-' },
  ];

  return (
    <Space direction="vertical" size={16} style={{ display: 'flex' }}>
      <Card
        title={<Space wrap>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/admission')} />
          {client.client_code} - {client.name}
          <Tag color={client.status === 'active' ? 'success' : 'default'}>
            {client.status === 'active' ? 'Active' : 'Dropped out'}
          </Tag>
        </Space>}
        extra={<Button icon={<EditOutlined />} onClick={() => setEditOpen(true)}>Edit</Button>}>
        <Descriptions items={info} column={{ xs: 1, md: 2 }} size="small" />
      </Card>

      <Card title="Documents">
        <Row gutter={16}>
          {DOCS.map(([type, label]) => (
            <Col xs={24} sm={12} lg={6} key={type}>
              <DocUpload clientId={client.id} docType={type} label={label} exists={documents.includes(type)} />
            </Col>
          ))}
        </Row>
      </Card>

      <Card title="Accounts"
            extra={client.status === 'active' && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setAccountOpen(true)}>Open account</Button>)}>
        <ResponsiveTable columns={columns} data={accounts} />
      </Card>

      <ClientFormModal open={editOpen} client={client} onClose={() => setEditOpen(false)}
                       onSaved={() => { setEditOpen(false); refresh(); }} />
      <OpenAccountModal open={accountOpen} client={client}
                        takenProductIds={accounts.map((a) => a.product_id)}
                        onClose={() => setAccountOpen(false)}
                        onDone={() => { setAccountOpen(false); refresh(); }} />
      <StatementModal client={client} account={statementFor} onClose={() => setStatementFor(null)} />
    </Space>
  );
}