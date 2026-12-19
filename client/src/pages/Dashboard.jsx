import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Card, Col, Row, Space, Spin, Statistic, Table, Tag } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';

const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

const ACTIONS = [
  { label: 'New admission', to: '/admission', roles: ['admin', 'manager', 'supervisor'] },
  { label: 'Collection entry', to: '/voucher', roles: ['admin', 'manager', 'supervisor', 'accounts'] },
  { label: 'Withdraw / drop-out', to: '/withdraw', roles: ['admin', 'manager', 'supervisor'] },
  { label: 'Loan disbursement', to: '/loans', roles: ['admin', 'manager'] },
  { label: 'Income / expense', to: '/other-txn', roles: ['admin', 'manager', 'accounts'] },
  { label: 'Reports', to: '/reports', roles: ['admin', 'manager', 'accounts'] },
];

function Kpi({ title, value, sub, color, onClick, prefix }) {
  return (
    <Card size="small" hoverable={!!onClick} onClick={onClick} style={{ height: '100%' }}>
      <Statistic title={title} value={value} precision={0} prefix={prefix}
                 formatter={(v) => fmt(v)} valueStyle={{ color, fontSize: 22 }} />
      {sub && <div style={{ color: '#888', fontSize: 12, marginTop: 4 }}>{sub}</div>}
    </Card>
  );
}

function Bars({ data }) {
  const max = Math.max(1, ...data.map((d) => d.total));
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 4, height: 150 }}>
      {data.map((d) => (
        <div key={d.date} title={`${dayjs(d.date).format('DD MMM')}: ${fmt(d.total)}`}
             style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', textAlign: 'center' }}>
          <div style={{ fontSize: 9, color: '#888' }}>{d.total ? fmt(Math.round(d.total)) : ''}</div>
          <div style={{ height: `${(d.total / max) * 100}px`, minHeight: d.total ? 3 : 0,
                        background: '#1677ff', borderRadius: 2 }} />
          <div style={{ fontSize: 10, color: '#888', marginTop: 2 }}>{dayjs(d.date).format('D')}</div>
        </div>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const { data, isLoading, isFetching, refetch, error } = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.get('/dashboard')).data,
    refetchInterval: 60000,
  });

  if (isLoading) return <Spin style={{ display: 'block', margin: 40 }} />;
  if (error || !data) {
    return <Alert type="error" showIcon message={error?.response?.data?.message || 'Could not load the dashboard'} />;
  }

  const isSup = user.role === 'supervisor';
  const { members, savings, collection, loans, finance } = data;
  const go = (to) => () => navigate(to);

  return (
    <Space direction="vertical" size={16} style={{ display: 'flex' }}>
      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[8, 8]}>
          <Col>
            <b style={{ fontSize: 16 }}>Welcome, {user.name}</b>
            <div style={{ color: '#888' }}>
              {dayjs(data.today).format('dddd, DD MMMM YYYY')} | {isSup ? 'Your groups' : 'All branches'}
            </div>
          </Col>
          <Col>
            <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()}>Refresh</Button>
          </Col>
        </Row>
        <Space wrap style={{ marginTop: 12 }}>
          {ACTIONS.filter((a) => a.roles.includes(user.role)).map((a) => (
            <Button key={a.to} onClick={go(a.to)}>{a.label}</Button>))}
        </Space>
      </Card>

      {data.alerts.map((a) => <Alert key={a} type="warning" showIcon message={a}
        action={<Button size="small" onClick={go('/holidays')}>Open holidays</Button>} />)}

      <Row gutter={[12, 12]}>
        <Col xs={12} lg={6}><Kpi title="Active members" value={members.active}
          sub={`New accounts: ${members.new_today} today, ${members.new_month} this month`} /></Col>
        <Col xs={12} lg={6}><Kpi title="Collected today" value={collection.today_total} color="#389e0d"
          sub={`Savings ${fmt(collection.today_savings)} | Loan ${fmt(collection.today_loan)} | Fees ${fmt(collection.today_fees)}`}
          onClick={go('/voucher')} /></Col>
        <Col xs={12} lg={6}><Kpi title="Collected this month" value={collection.month_total} color="#389e0d"
          sub={`Including fees ${fmt(collection.month_fees)}`} /></Col>
        <Col xs={12} lg={6}><Kpi title="Vouchers today" value={collection.today_vouchers}
          sub="Posted vouchers" onClick={go('/voucher')} /></Col>
      </Row>

      <Row gutter={[12, 12]}>
        <Col xs={12} lg={6}><Kpi title="Active loans" value={loans.active} /></Col>
        <Col xs={12} lg={6}><Kpi title="Loan outstanding" value={loans.outstanding}
          sub={`Principal ${fmt(loans.principal_outstanding)}`} color="#1677ff" /></Col>
        <Col xs={12} lg={6}><Kpi title="Overdue amount" value={loans.overdue}
          color={loans.overdue > 0 ? '#cf1322' : '#389e0d'}
          onClick={user.role === 'supervisor' ? undefined : go('/reports')} /></Col>
        <Col xs={12} lg={6}><Kpi title="Overdue loans" value={loans.overdue_loans}
          color={loans.overdue_loans > 0 ? '#cf1322' : '#389e0d'} /></Col>
      </Row>

      <Row gutter={[12, 12]}>
        <Col xs={12} lg={6}><Kpi title="General savings" value={savings.general.balance}
          sub={`${savings.general.accounts} accounts`} /></Col>
        <Col xs={12} lg={6}><Kpi title="DPS deposits" value={savings.dps.balance}
          sub={`${savings.dps.accounts} accounts`} /></Col>
        <Col xs={12} lg={6}><Kpi title="FDR deposits" value={savings.fdr.balance}
          sub={`${savings.fdr.accounts} accounts`} /></Col>
        <Col xs={12} lg={6}><Kpi title="Maturing in 30 days" value={savings.maturing.amount}
          sub={`${savings.maturing.accounts} DPS / FDR accounts`} color="#d48806" /></Col>
      </Row>

      {finance && (
        <Row gutter={[12, 12]}>
          <Col xs={12} lg={5}><Kpi title="Cash in hand" value={finance.cash} color="#d48806" onClick={go('/banks')} /></Col>
          <Col xs={12} lg={5}><Kpi title="In banks" value={finance.bank} color="#d48806" onClick={go('/banks')} /></Col>
          <Col xs={8} lg={5}><Kpi title="Income this month" value={finance.income} color="#389e0d" /></Col>
          <Col xs={8} lg={5}><Kpi title="Expense this month" value={finance.expense} color="#cf1322" /></Col>
          <Col xs={8} lg={4}><Kpi title="Surplus" value={finance.surplus}
            color={finance.surplus >= 0 ? '#389e0d' : '#cf1322'} /></Col>
        </Row>
      )}

      <Row gutter={[12, 12]}>
        <Col xs={24} lg={14}>
          <Card size="small" title="Collection in the last 14 days" style={{ height: '100%' }}>
            <Bars data={data.trend} />
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card size="small" title="Groups with the most overdue" style={{ height: '100%' }}>
            <Table size="small" pagination={false} rowKey="id" dataSource={data.overdue_groups}
                   locale={{ emptyText: 'No overdue loans' }} scroll={{ x: 'max-content' }}
                   columns={[
                     { title: 'Group', render: (_, r) => `${r.code} - ${r.name}` },
                     { title: 'Overdue loans', dataIndex: 'overdue_loans', align: 'right' },
                     { title: 'Overdue', dataIndex: 'overdue', align: 'right',
                       render: (v) => <b style={{ color: '#cf1322' }}>{fmt(v)}</b> },
                   ]} />
          </Card>
        </Col>
      </Row>

      <Card size="small"
            title={`Groups to collect from today (${data.today_groups.filter((g) => !g.collected).length} pending)`}
            extra={<Button size="small" type="primary" onClick={go('/voucher')}>Collection entry</Button>}>
        <Table size="small" pagination={false} rowKey="id" dataSource={data.today_groups}
               locale={{ emptyText: 'No group is scheduled today (or today is a Friday or a holiday)' }}
               scroll={{ x: 'max-content' }}
               columns={[
                 { title: 'Group', render: (_, r) => `${r.code} - ${r.name}` },
                 { title: 'Product', dataIndex: 'product_name' },
                 { title: 'Type', dataIndex: 'collection_type', render: (t) => <Tag>{t}</Tag> },
                 ...(isSup ? [] : [{ title: 'Supervisor', dataIndex: 'supervisor_name', render: (v) => v || '-' }]),
                 { title: 'Members', dataIndex: 'members', align: 'right' },
                 { title: 'Status', dataIndex: 'collected',
                   render: (c) => <Tag color={c ? 'success' : 'warning'}>{c ? 'Collected' : 'Pending'}</Tag> },
               ]} />
      </Card>

      <Card size="small" title="Latest vouchers">
        <Table size="small" pagination={false} rowKey="id" dataSource={data.recent}
               locale={{ emptyText: 'No vouchers yet' }} scroll={{ x: 'max-content' }}
               columns={[
                 { title: 'Voucher', dataIndex: 'voucher_no' },
                 { title: 'Date', dataIndex: 'voucher_date', render: (d) => dayjs(d).format('DD MMM YYYY') },
                 { title: 'Product', dataIndex: 'product_name' },
                 { title: 'Group', dataIndex: 'group_code', render: (v) => v || '-' },
                 { title: 'Total', dataIndex: 'total', align: 'right', render: (v) => <b>{fmt(v)}</b> },
                 { title: 'Entered by', dataIndex: 'entered_by', render: (v) => v || '-' },
               ]} />
      </Card>
    </Space>
  );
}