import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Select, Space, Tag } from 'antd';
import dayjs from 'dayjs';
import api from '../api/axios';
import ResponsiveTable from './ResponsiveTable';

const FMT = 'YYYY-MM-DD';
const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
export const FEE_LABEL = {
  admission: 'Admission fee', passbook: 'Passbook fee', share: 'Share',
  loan_application: 'Loan application fee', risk_fund: 'Risk fund', dropout: 'Drop-out fee',
};
const SOURCE = { account: 'Account opening', loan: 'Loan disbursement', return: 'Drop-out / closing' };

export default function FeeList({ range, productId }) {
  const [feeType, setFeeType] = useState();

  const params = { from: range[0].format(FMT), to: range[1].format(FMT), product_id: productId, fee_type: feeType };
  const { data = [], isFetching, error } = useQuery({
    queryKey: ['voucher-fees', params],
    queryFn: async () => (await api.get('/vouchers/fees', { params })).data,
    retry: false,
  });

  const totals = {};
  data.forEach((r) => { totals[r.fee_type] = (totals[r.fee_type] || 0) + Number(r.amount); });
  const cash = Object.entries(totals).filter(([k]) => k !== 'dropout').reduce((s, [, v]) => s + v, 0);

  const columns = [
    { title: 'Date', dataIndex: 'charge_date', key: 'd', render: (d) => dayjs(d).format('DD MMM YYYY') },
    { title: 'Member', key: 'm', render: (_, r) => (
        <span>{r.group_code ? `${r.group_code}-${r.member_no} ` : ''}{r.name}
          <div style={{ color: '#888', fontSize: 12 }}>{r.client_code}</div></span>) },
    { title: 'Product', dataIndex: 'product_name', key: 'p' },
    { title: 'Fee', dataIndex: 'fee_type', key: 'f', render: (t) => <Tag color={t === 'dropout' ? 'orange' : 'green'}>{FEE_LABEL[t]}</Tag> },
    { title: 'Amount', dataIndex: 'amount', key: 'a', align: 'right', render: (v) => <b>{fmt(v)}</b> },
    { title: 'Source', key: 's', render: (_, r) => (r.loan_no ? `${SOURCE[r.source]} ${r.loan_no}` : SOURCE[r.source]) },
    { title: 'Entered by', dataIndex: 'entered_by', key: 'by', render: (v) => v || '-' },
  ];

  return (
    <>
      <Select allowClear placeholder="All fee types" style={{ width: 240, marginBottom: 12 }} onChange={setFeeType}
              options={Object.entries(FEE_LABEL).map(([value, label]) => ({ value, label }))} />
      {error && <Alert type="error" showIcon style={{ marginBottom: 12 }}
                       message={error.response?.data?.message || 'Could not load the fees'} />}
      <Space wrap style={{ marginBottom: 12 }}>
        {Object.entries(totals).map(([k, v]) => (
          <Tag key={k} color={k === 'dropout' ? 'orange' : 'green'}>{FEE_LABEL[k]}: {fmt(v)}</Tag>))}
        <Tag color="gold">Cash fees: {fmt(cash)}</Tag>
      </Space>
            <ResponsiveTable columns={columns} data={data} loading={isFetching} compact />
    </>
  );
}