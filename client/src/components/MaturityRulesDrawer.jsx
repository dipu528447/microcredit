import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Drawer, Form, Grid, InputNumber, Modal, Space, Tag, message } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import api from '../api/axios';
import ResponsiveTable from './ResponsiveTable';

const errMsg = (e) => e.response?.data?.message || 'Something went wrong';
const fmt = (n) => Number(n).toLocaleString();
const termText = (m) => (m % 12 === 0 ? `${m / 12} years (${m} months)` : `${m} months`);

export default function MaturityRulesDrawer({ product, onClose }) {
  const qc = useQueryClient();
  const screens = Grid.useBreakpoint();
  const [form] = Form.useForm();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);

  const isDps = product?.product_type === 'dps';
  const key = ['maturity-rules', product?.id];

  const { data = [], isFetching } = useQuery({
    queryKey: key,
    queryFn: async () => (await api.get(`/products/${product.id}/maturity-rules`)).data,
    enabled: !!product,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const save = useMutation({
    mutationFn: (body) => editing
      ? api.put(`/products/maturity-rules/${editing.id}`, body)
      : api.post(`/products/${product.id}/maturity-rules`, body),
    onSuccess: () => { message.success('Saved'); setFormOpen(false); refresh(); },
    onError: (e) => message.error(errMsg(e)),
  });

  const setActive = useMutation({
    mutationFn: ({ id, is_active }) => api.post(`/products/maturity-rules/${id}/active`, { is_active }),
    onSuccess: refresh,
    onError: (e) => message.error(errMsg(e)),
  });

  const openForm = (rule) => {
    setEditing(rule);
    form.resetFields();
    form.setFieldsValue(rule
      ? { term_months: rule.term_months, deposit_amount: rule.deposit_amount,
          maturity_amount: rule.maturity_amount, years: rule.years }
      : { years: [] });
    setFormOpen(true);
  };

  const submit = async () => {
    const v = await form.validateFields();
    save.mutate({
      term_months: v.term_months,
      deposit_amount: v.deposit_amount,
      maturity_amount: v.maturity_amount,
      years: isDps ? (v.years || []) : [],
    });
  };

  const columns = [
    { title: 'Term', dataIndex: 'term_months', render: termText },
    { title: isDps ? 'Installment' : 'Deposit', dataIndex: 'deposit_amount', render: fmt },
    { title: 'Maturity amount', dataIndex: 'maturity_amount', render: fmt },
    ...(isDps ? [{
      title: 'Interest if closed early', dataIndex: 'years',
      render: (ys) => ys?.length
        ? ys.map((y) => `${y.completed_years} yrs: ${fmt(y.interest_amount)}`).join('  |  ')
        : '-',
    }] : []),
    { title: 'Status', dataIndex: 'is_active',
      render: (a, r) => (
        <Space size={4}>
          <Tag color={a ? 'success' : 'default'}>{a ? 'Active' : 'Inactive'}</Tag>
          {r.used > 0 && <Tag>{r.used} in use</Tag>}
        </Space>) },
    { title: 'Actions', key: 'actions', render: (_, r) => (
        <Space wrap>
          {r.used === 0 && <Button size="small" onClick={() => openForm(r)}>Edit</Button>}
          <Button size="small" onClick={() => setActive.mutate({ id: r.id, is_active: !r.is_active })}>
            {r.is_active ? 'Deactivate' : 'Activate'}
          </Button>
        </Space>) },
  ];

  return (
    <Drawer open={!!product} onClose={onClose} size={screens.md ? 780 : '100%'}
            title={product ? `Maturity table: ${product.name}` : ''}
            extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => openForm(null)}>Add rule</Button>}>
      <Alert type="info" showIcon style={{ marginBottom: 16 }}
             message="Rules used by an account cannot be edited. To change amounts, deactivate the rule and add a new one." />

      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      <Modal open={formOpen} forceRender title={editing ? 'Edit rule' : 'Add rule'} okText="Save"
             confirmLoading={save.isPending} onCancel={() => setFormOpen(false)} onOk={submit}>
        <Form form={form} layout="vertical">
          <Form.Item name="term_months" label="Term (months)" rules={[{ required: true, message: 'Enter the term' }]}
                     extra="Example: 60 months = 5 years">
            <InputNumber style={{ width: '100%' }} min={1} max={600} precision={0} inputMode="numeric" />
          </Form.Item>
          <Form.Item name="deposit_amount" rules={[{ required: true, message: 'Enter the amount' }]}
                     label={isDps ? 'Installment amount (per collection)' : 'Deposit amount (lump sum)'}>
            <InputNumber style={{ width: '100%' }} min={0} inputMode="decimal" />
          </Form.Item>
          <Form.Item name="maturity_amount" label="Maturity amount (paid at full term)"
                     rules={[{ required: true, message: 'Enter the maturity amount' }]}>
            <InputNumber style={{ width: '100%' }} min={0} inputMode="decimal" />
          </Form.Item>

          {isDps && (
            <>
              <div style={{ fontWeight: 500, marginBottom: 8 }}>
                Interest paid if closed early (total interest for the completed years)
              </div>
              <Form.List name="years">
                {(fields, { add, remove }) => (
                  <>
                    {fields.map((f) => (
                      <Space key={f.key} align="baseline" wrap style={{ display: 'flex' }}>
                        <Form.Item name={[f.name, 'completed_years']}
                                   rules={[{ required: true, message: 'Years' }]}>
                          <InputNumber min={1} precision={0} placeholder="Completed years" />
                        </Form.Item>
                        <Form.Item name={[f.name, 'interest_amount']}
                                   rules={[{ required: true, message: 'Interest' }]}>
                          <InputNumber min={0} placeholder="Interest amount" inputMode="decimal" />
                        </Form.Item>
                        <MinusCircleOutlined onClick={() => remove(f.name)} />
                      </Space>
                    ))}
                    <Button type="dashed" block icon={<PlusOutlined />} onClick={() => add()}>
                      Add year (for example 3, then 4)
                    </Button>
                  </>
                )}
              </Form.List>
            </>
          )}
        </Form>
      </Modal>
    </Drawer>
  );
}