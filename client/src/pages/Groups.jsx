import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Col, Form, Input, Modal, Row, Select, Switch, Tag, message, Space } from 'antd';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';
import ResponsiveTable from '../components/ResponsiveTable';

const DAY_OPTIONS = [
  { value: 'sat', label: 'Saturday' }, { value: 'sun', label: 'Sunday' },
  { value: 'mon', label: 'Monday' },   { value: 'tue', label: 'Tuesday' },
  { value: 'wed', label: 'Wednesday' }, { value: 'thu', label: 'Thursday' },
  { value: 'fri', label: 'Friday' },
];
const DAY_LABEL = Object.fromEntries(DAY_OPTIONS.map((d) => [d.value, d.label]));
const errMsg = (e) => e.response?.data?.message || 'Something went wrong';

export default function Groups() {
  const { user } = useAuth();
  const canEdit = ['admin', 'manager'].includes(user.role);
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState({ search: '', product_id: undefined, status: undefined, supervisor_id: undefined });
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);       // null = creating

  const productId = Form.useWatch('product_id', form);

  // Products that use groups (FDR is excluded)
  const { data: products = [] } = useQuery({
    queryKey: ['products', 'grouped'],
    queryFn: async () =>
      (await api.get('/products', { params: { grouped: 1 } })).data
        .filter((p) => p.product_type !== 'fdr'),
  });
  const selectedProduct = products.find((p) => p.id === productId);
  const isWeekly = selectedProduct?.collection_type === 'weekly';

  const { data: supervisors = [] } = useQuery({
    queryKey: ['supervisors'],
    queryFn: async () => (await api.get('/groups/supervisors')).data,
    enabled: canEdit,
  });

  const { data = [], isFetching } = useQuery({
    queryKey: ['groups', filters],
    queryFn: async () => (await api.get('/groups', { params: filters })).data,
  });

  const save = useMutation({
    mutationFn: (v) => editing ? api.put(`/groups/${editing.id}`, v) : api.post('/groups', v),
    onSuccess: () => {
      message.success('Saved');
      setFormOpen(false);
      qc.invalidateQueries({ queryKey: ['groups'] });
    },
    onError: (e) => message.error(errMsg(e)),
  });

  const openForm = (group) => {
    setEditing(group);
    form.resetFields();
    form.setFieldsValue(group ?? { is_active: true });
    setFormOpen(true);
  };

  const submit = async () => {
    await form.validateFields();
    const v = form.getFieldsValue(true);          // include hidden fields
    const body = {
      name: v.name,
      meeting_day: isWeekly ? v.meeting_day ?? null : null,
      field_officer_id: v.field_officer_id ?? null,
      area: v.area || null,
    };
    if (editing) body.is_active = v.is_active ?? true;
    else { body.product_id = v.product_id; body.code = v.code; }
    save.mutate(body);
  };

  const columns = [
    { title: 'Group', dataIndex: 'name', render: (n, r) => `${r.code} - ${n}` },
    { title: 'Product', dataIndex: 'product_name' },
    { title: 'Meeting day', dataIndex: 'meeting_day', render: (d) => DAY_LABEL[d] || 'Daily' },
    { title: 'Area', dataIndex: 'area', render: (a) => a || '-' },
    { title: 'Supervisor', dataIndex: 'supervisor_name', render: (s) => s || <Tag>Not assigned</Tag> },
    { title: 'Members', dataIndex: 'member_count' },
    { title: 'Status', dataIndex: 'is_active',
      render: (a) => <Tag color={a ? 'success' : 'default'}>{a ? 'Active' : 'Inactive'}</Tag> },
    ...(canEdit ? [{ title: 'Actions', key: 'actions',
      render: (_, r) => <Button size="small" onClick={() => openForm(r)}>Edit</Button> }] : []),
  ];

  return (
    <Card title={canEdit ? 'Group Management' : 'My Groups'}
          extra={canEdit && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openForm(null)}>New group</Button>)}>
      <Row gutter={[8, 8]} style={{ marginBottom: 16 }}>
        <Col xs={24} md={8}>
          <Input allowClear prefix={<SearchOutlined />} placeholder="Search name, code or area"
                 onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} />
        </Col>
        <Col xs={12} md={5}>
          <Select allowClear placeholder="Product" style={{ width: '100%' }}
                  options={products.map((p) => ({ value: p.id, label: p.name }))}
                  onChange={(v) => setFilters((f) => ({ ...f, product_id: v }))} />
        </Col>
        {canEdit && (
          <Col xs={12} md={6}>
            <Select allowClear placeholder="Supervisor" style={{ width: '100%' }}
                    options={supervisors.map((s) => ({ value: s.id, label: s.name }))}
                    onChange={(v) => setFilters((f) => ({ ...f, supervisor_id: v }))} />
          </Col>
        )}
        <Col xs={12} md={5}>
          <Select allowClear placeholder="Status" style={{ width: '100%' }}
                  options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]}
                  onChange={(v) => setFilters((f) => ({ ...f, status: v }))} />
        </Col>
      </Row>

      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      <Modal open={formOpen} forceRender title={editing ? `Edit ${editing.code}` : 'New group'}
             okText="Save" confirmLoading={save.isPending}
             onCancel={() => setFormOpen(false)} onOk={submit}>
        <Form form={form} layout="vertical"
              onValuesChange={(changed) => { if (changed.product_id) form.setFieldsValue({ meeting_day: null }); }}>
          <Form.Item name="product_id" label="Product" rules={[{ required: true, message: 'Select a product' }]}>
            <Select disabled={!!editing} placeholder="Select product"
                    options={products.filter((p) => p.is_active || p.id === editing?.product_id)
                      .map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))} />
          </Form.Item>

          <Row gutter={12}>
            <Col xs={24} md={8}>
              <Form.Item name="code" label="Group code" rules={[
                { required: true, message: 'Enter a code' },
                { pattern: /^[A-Za-z0-9-]{1,20}$/, message: 'Letters, numbers or - only' }]}>
                <Input disabled={!!editing} autoCapitalize="characters" placeholder="G01" />
              </Form.Item>
            </Col>
            <Col xs={24} md={16}>
              <Form.Item name="name" label="Group name" rules={[{ required: true, min: 2, message: 'Enter the group name' }]}>
                <Input />
              </Form.Item>
            </Col>
          </Row>

          {(isWeekly || (editing && editing.collection_type === 'weekly')) && (
            <Form.Item name="meeting_day" label="Weekly meeting day"
                       rules={[{ required: true, message: 'Select the meeting day' }]}>
              <Select options={DAY_OPTIONS} placeholder="Select day" />
            </Form.Item>
          )}

          <Form.Item name="area" label="Area / village"><Input /></Form.Item>

          <Form.Item name="field_officer_id" label="Supervisor">
            <Select allowClear showSearch optionFilterProp="label" placeholder="Assign a supervisor"
                    options={supervisors.map((s) => ({ value: s.id, label: `${s.name} (${s.username})` }))} />
          </Form.Item>

          {editing && (
            <Form.Item name="is_active" label="Group active" valuePropName="checked"
                       extra="A group with active members cannot be deactivated.">
              <Switch />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </Card>
  );
}