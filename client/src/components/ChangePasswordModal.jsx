import { useState } from 'react';
import { Alert, Form, Input, Modal, message } from 'antd';
import api from '../api/axios';
import { useAuth } from '../auth/AuthContext';

export default function ChangePasswordModal({ open, forced, onClose }) {
  const { updateUser } = useAuth();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await api.post('/auth/change-password',
        { current_password: v.current, new_password: v.next });
      message.success('Password changed');
      updateUser({ must_change_password: false });
      form.resetFields();
      onClose();
    } catch (e) {
      message.error(e.response?.data?.message || 'Failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} title="Change password" onOk={submit} okText="Change password"
           confirmLoading={saving} onCancel={onClose}
           closable={!forced} mask={{ closable: !forced }} keyboard={!forced}
           cancelButtonProps={{ style: { display: forced ? 'none' : undefined } }}>
      {forced && <Alert type="warning" showIcon style={{ marginBottom: 16 }}
        message="You must set a new password before continuing." />}
      <Form form={form} layout="vertical">
        <Form.Item name="current" label="Current password" rules={[{ required: true }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item name="next" label="New password" hasFeedback rules={[
          { required: true },
          { min: 8, message: 'At least 8 characters' },
          { pattern: /^(?=.*[A-Za-z])(?=.*\d).+$/, message: 'Use letters and numbers' },
        ]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item name="confirm" label="Confirm new password" dependencies={['next']} hasFeedback rules={[
          { required: true },
          ({ getFieldValue }) => ({
            validator: (_, v) => !v || getFieldValue('next') === v
              ? Promise.resolve() : Promise.reject(new Error('Passwords do not match')),
          }),
        ]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </Form>
    </Modal>
  );
}