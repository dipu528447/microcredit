import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Col, Form, Input, Modal, Row, Select, Space, Switch, Tag, message } from 'antd';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../api/axios';
import ResponsiveTable from '../components/ResponsiveTable';

const ROLE_OPTIONS = ['admin', 'manager', 'supervisor', 'accounts']
  .map((r) => ({ value: r, label: r[0].toUpperCase() + r.slice(1) }));
const ROLE_COLOR = { admin: 'red', manager: 'purple', supervisor: 'blue', accounts: 'green' };
const PW_RULES = [
  { required: true, message: 'Enter a password' },
  { min: 8, message: 'At least 8 characters' },
  { pattern: /^(?=.*[A-Za-z])(?=.*\d).+$/, message: 'Use letters and numbers' },
];
const errMsg = (e) => e.response?.data?.message || 'Something went wrong';

export default function Users() {
  const qc = useQueryClient();
  const [filters, setFilters] = useState({ search: '', role: undefined, status: undefined });
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);       // null = creating
  const [resetUser, setResetUser] = useState(null);
  const [form] = Form.useForm();
  const [resetForm] = Form.useForm();

  const { data = [], isFetching } = useQuery({
    queryKey: ['users', filters],
    queryFn: async () => (await api.get('/users', { params: filters })).data,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });

  const save = useMutation({
    mutationFn: (v) => editing ? api.put(`/users/${editing.id}`, v) : api.post('/users', v),
    onSuccess: () => { message.success('Saved'); setFormOpen(false); refresh(); },
    onError: (e) => message.error(errMsg(e)),
  });
  const reset = useMutation({
    mutationFn: ({ id, password }) => api.post(`/users/${id}/reset-password`, { password }),
    onSuccess: () => { message.success('Password reset. The user must change it at next login.'); setResetUser(null); },
    onError: (e) => message.error(errMsg(e)),
  });
  const unlock = useMutation({
    mutationFn: (id) => api.post(`/users/${id}/unlock`),
    onSuccess: () => { message.success('Unlocked'); refresh(); },
    onError: (e) => message.error(errMsg(e)),
  });

  const openForm = (user) => {
    setEditing(user);
    form.resetFields();
    form.setFieldsValue(user ?? { role: 'supervisor', is_active: true });
    setFormOpen(true);
  };

  const columns = [
    { title: 'Name', dataIndex: 'name' },
    { title: 'Username', dataIndex: 'username' },
    { title: 'Role', dataIndex: 'role', render: (r) => <Tag color={ROLE_COLOR[r]}>{r}</Tag> },
    { title: 'Phone', dataIndex: 'phone', render: (v) => v || '-' },
    { title: 'Status', dataIndex: 'is_active', render: (a, row) => (
        <Space size={4}>
          <Tag color={a ? 'success' : 'default'}>{a ? 'Active' : 'Disabled'}</Tag>
          {row.is_locked && <Tag color="warning">Locked</Tag>}
        </Space>) },
    { title: 'Last login', dataIndex: 'last_login_at',
      render: (v) => (v ? dayjs(v).format('DD MMM YYYY, hh:mm A') : 'Never') },
    { title: 'Actions', key: 'actions', render: (_, row) => (
        <Space wrap>
          <Button size="small" onClick={() => openForm(row)}>Edit</Button>
          <Button size="small" onClick={() => { resetForm.resetFields(); setResetUser(row); }}>Reset password</Button>
          {row.is_locked && <Button size="small" onClick={() => unlock.mutate(row.id)}>Unlock</Button>}
        </Space>) },
  ];

  return (
    <Card title="User Management"
          extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => openForm(null)}>New user</Button>}>
      <Row gutter={[8, 8]} style={{ marginBottom: 16 }}>
        <Col xs={24} md={10}>
          <Input allowClear prefix={<SearchOutlined />} placeholder="Search name, username or phone"
                 onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} />
        </Col>
        <Col xs={12} md={7}>
          <Select allowClear placeholder="Role" style={{ width: '100%' }} options={ROLE_OPTIONS}
                  onChange={(v) => setFilters((f) => ({ ...f, role: v }))} />
        </Col>
        <Col xs={12} md={7}>
          <Select allowClear placeholder="Status" style={{ width: '100%' }}
                  options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Disabled' }]}
                  onChange={(v) => setFilters((f) => ({ ...f, status: v }))} />
        </Col>
      </Row>

      <ResponsiveTable columns={columns} data={data} loading={isFetching} />

      {/* Create / edit */}
      <Modal open={formOpen} title={editing ? `Edit ${editing.username}` : 'New user'}
             okText="Save" confirmLoading={save.isPending}
             onCancel={() => setFormOpen(false)}
             onOk={async () => {
               const v = await form.validateFields();
               save.mutate(v);
             }}>
        <Form form={form} layout="vertical">
          <Form.Item name="name" label="Full name" rules={[{ required: true, min: 2 }]}><Input /></Form.Item>
          <Form.Item name="username" label="Username" rules={[
            { required: true, min: 3 },
            { pattern: /^[a-zA-Z0-9._-]+$/, message: 'Letters, numbers, . _ - only' }]}>
            <Input disabled={!!editing} autoCapitalize="none" />
          </Form.Item>
          <Form.Item name="phone" label="Phone"><Input inputMode="tel" /></Form.Item>
          <Form.Item name="role" label="Role" rules={[{ required: true }]}>
            <Select options={ROLE_OPTIONS} />
          </Form.Item>
          {!editing && (
            <Form.Item name="password" label="Temporary password" rules={PW_RULES}
                       extra="The user will be asked to change it at first login.">
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          )}
          {editing && (
            <Form.Item name="is_active" label="Account active" valuePropName="checked">
              <Switch />
            </Form.Item>
          )}
        </Form>
      </Modal>

      {/* Reset password */}
      <Modal open={!!resetUser} title={`Reset password: ${resetUser?.username}`} okText="Reset"
             confirmLoading={reset.isPending} onCancel={() => setResetUser(null)}
             onOk={async () => {
               const v = await resetForm.validateFields();
               reset.mutate({ id: resetUser.id, password: v.password });
             }}>
        <Form form={resetForm} layout="vertical">
          <Form.Item name="password" label="New temporary password" rules={PW_RULES}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}