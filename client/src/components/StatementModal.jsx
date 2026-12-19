import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, DatePicker, Descriptions, Modal, Space, Spin, Table, Tag, message } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';
import { printStatement } from '../utils/printStatement';

const FMT = 'YYYY-MM-DD';
const fmt = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }));
const day = (d) => dayjs(d).format('DD MMM YYYY');
const KIND = { withdrawal: 'Savings withdrawal', dropout: 'Drop-out payout', maturity: 'Maturity payout', premature_close: 'Premature closing payout' };

export default function StatementModal({ client, account, onClose }) {
  const { user } = useAuth();
  const [range, setRange] = useState(null);

  useEffect(() => {
    if (account) setRange([dayjs(account.opened_on), dayjs()]);
  }, [account]);

  const params = account && range
    ? { account_id: account.id, from: range[0].format(FMT), to: range[1].format(FMT) } : null;

  const { data, isFetching, error } = useQuery({
    queryKey: ['statement', client.id, params],
    queryFn: async () => (await api.get(`/clients/${client.id}/statement`, { params })).data,
    enabled: !!params,
    retry: false,
  });

  const print = () => {
    if (!printStatement({ data, printedBy: user.name }))
      message.warning('The print window was blocked. Allow pop-ups for this site and try again.');
  };

  const isGeneral = data?.account.product_type === 'general';
  const savingsCols = [
    { title: 'Date', dataIndex: 'date', render: day },
    { title: 'Ref', dataIndex: 'ref' },
    { title: 'Description', dataIndex: 'description', render: (v) => KIND[v] || v },
    { title: isGeneral ? 'Mandatory' : 'Amount', dataIndex: 'mandatory', align: 'right', render: fmt },
    ...(isGeneral ? [{ title: 'Additional', dataIndex: 'additional', align: 'right', render: fmt }] : []),
    ...(isGeneral ? [
      { title: 'Mandatory bal.', dataIndex: 'mandatory_balance', align: 'right', render: fmt },
      { title: 'Additional bal.', dataIndex: 'additional_balance', align: 'right', render: fmt },
    ] : []),
    { title: 'Total balance', dataIndex: 'balance', align: 'right', render: (v) => <b>{fmt(v)}</b> },
  ];
  const loanCols = [
    { title: 'Date', dataIndex: 'date', render: day },
    { title: 'Ref', dataIndex: 'ref' },
    { title: 'Description', dataIndex: 'description' },
    { title: 'Received', dataIndex: 'amount', align: 'right', render: fmt },
    { title: 'Principal', dataIndex: 'principal', align: 'right', render: fmt },
    { title: 'Interest', dataIndex: 'interest', align: 'right', render: fmt },
    { title: 'Outstanding', dataIndex: 'outstanding', align: 'right', render: (v) => <b>{fmt(v)}</b> },
  ];

  const a = data?.account;
  const s = data?.savings;
  return (
    <Modal open={!!account} onCancel={onClose} width={1000} footer={null}
           title={account ? `Statement: ${account.product_name}` : ''}>
      <Space wrap style={{ marginBottom: 12 }}>
        <DatePicker.RangePicker format="DD-MM-YYYY" allowClear={false} value={range} onChange={setRange}
                                disabledDate={(x) => x.isAfter(dayjs(), 'day')} />
        <Button type="primary" icon={<PrinterOutlined />} onClick={print} disabled={!data || isFetching}>
          Print / Save as PDF
        </Button>
      </Space>

      {error && <Alert type="error" showIcon message={error.response?.data?.message || 'Could not load the statement'} />}
      {isFetching && !data && <Spin style={{ display: 'block', margin: 24 }} />}

      {data && (
        <Spin spinning={isFetching}>
          <Descriptions size="small" bordered column={{ xs: 1, md: 2 }} style={{ marginBottom: 16 }} items={[
            { key: 'c', label: 'Client', children: `${data.client.client_code} - ${data.client.name}` },
            { key: 'g', label: 'Group / member',
              children: a.group_code ? `${a.group_code}-${a.member_no} (${a.group_name})` : '-' },
            { key: 'o', label: 'Opened', children: day(a.opened_on) },
            { key: 's', label: 'Status', children: <Tag>{a.status}</Tag> },
            ...(a.product_type !== 'general' ? [
              { key: 'd', label: a.product_type === 'dps' ? 'Installment' : 'Deposit', children: fmt(a.deposit_amount) },
              { key: 'm', label: 'Maturity', children: `${day(a.maturity_date)} / ${fmt(a.maturity_amount)}` },
            ] : []),
          ]} />

          <h4>Savings</h4>
          <Table size="small" rowKey={(r, i) => `${r.ref}-${i}`} pagination={false} scroll={{ x: 'max-content' }}
                 dataSource={s.rows} columns={savingsCols}
                 locale={{ emptyText: 'No transactions in this period' }}
                 title={() => isGeneral
                   ? <>Opening: mandatory <b>{fmt(s.opening_mandatory)}</b> + additional <b>{fmt(s.opening_additional)}</b> = <b>{fmt(s.opening)}</b></>
                   : <>Opening balance: <b>{fmt(s.opening)}</b></>}
                 footer={() => isGeneral ? (
                   <Space direction="vertical" size={2}>
                     <span>Deposited: mandatory <b>{fmt(s.deposit_mandatory)}</b> | additional <b>{fmt(s.deposit_additional)}</b></span>
                     <span>Withdrawn: mandatory <b>{fmt(s.withdrawn_mandatory)}</b> | additional <b>{fmt(s.withdrawn_additional)}</b></span>
                     <span>Closing: mandatory <b>{fmt(s.closing_mandatory)}</b> + additional <b>{fmt(s.closing_additional)}</b> = total <b>{fmt(s.closing)}</b></span>
                   </Space>) : (
                   <Space wrap>
                     <span>Total deposit: <b>{fmt(s.deposit_mandatory)}</b></span>
                     <span>Total withdrawn: <b>{fmt(s.withdrawn_mandatory)}</b></span>
                     <span>Closing balance: <b>{fmt(s.closing)}</b></span>
                   </Space>)} />

          {data.loans.map((l) => (
            <div key={l.loan_no} style={{ marginTop: 20 }}>
              <h4>Loan {l.loan_no} <Tag color={l.status === 'active' ? 'processing' : 'success'}>{l.status}</Tag></h4>
              <div style={{ marginBottom: 6, color: '#555' }}>
                Disbursed {day(l.disbursed_on)} | loan {fmt(l.principal)} + interest {fmt(l.interest_amount)} ={' '}
                <b>{fmt(l.total_payable)}</b> | {l.installment_count} installments of {fmt(l.regular_installment)}, last {fmt(l.last_installment)}
              </div>
              <Table size="small" rowKey={(r, i) => `${r.ref}-${i}`} pagination={false} scroll={{ x: 'max-content' }}
                     dataSource={l.rows} columns={loanCols}
                     locale={{ emptyText: 'No transactions in this period' }}
                     title={l.opening_outstanding !== null
                       ? () => <>Opening outstanding: <b>{fmt(l.opening_outstanding)}</b></> : undefined}
                     footer={() => (
                       <Space wrap>
                         <span>Received in period: <b>{fmt(l.range_paid)}</b></span>
                         <span>Paid to date: <b>{fmt(l.paid_total)}</b></span>
                         <span>Outstanding: <b>{fmt(l.outstanding)}</b></span>
                         <span>Due now: <b style={{ color: l.due_now > 0 ? '#cf1322' : undefined }}>{fmt(l.due_now)}</b></span>
                       </Space>)} />
            </div>
          ))}
        </Spin>
      )}
    </Modal>
  );
}