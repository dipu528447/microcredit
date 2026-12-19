import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Col, DatePicker, Form, Input, Modal, Row, message } from 'antd';
import dayjs from 'dayjs';
import api from '../api/axios';

const FMT = 'YYYY-MM-DD';
const clean = (v) => (typeof v === 'string' && v.trim() === '' ? null : v ?? null);
const noFuture = (d) => d && d.isAfter(dayjs(), 'day');

export default function ClientFormModal({ open, client, onClose, onSaved }) {
  const [form] = Form.useForm();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(client
      ? { ...client,
          date_of_birth: client.date_of_birth ? dayjs(client.date_of_birth) : null,
          admission_date: dayjs(client.admission_date) }
      : { admission_date: dayjs() });
  }, [open, client, form]);

  const save = useMutation({
    mutationFn: (body) => client ? api.put(`/clients/${client.id}`, body) : api.post('/clients', body),
    onSuccess: ({ data }) => {
      message.success(client ? 'Saved' : `Client ${data.client_code} created`);
      onSaved(client ? client.id : data.id);
    },
    onError: (e) => message.error(e.response?.data?.message || 'Something went wrong'),
  });

  const submit = async () => {
    const v = await form.validateFields();
    save.mutate({
      name: v.name,
      father_or_husband: clean(v.father_or_husband),
      date_of_birth: v.date_of_birth ? v.date_of_birth.format(FMT) : null,
      phone: clean(v.phone),
      national_id: clean(v.national_id),
      address: clean(v.address),
      admission_date: v.admission_date.format(FMT),
      nominee_name: clean(v.nominee_name),
      nominee_relation: clean(v.nominee_relation),
    });
  };

  return (
    <Modal open={open} forceRender width={680} title={client ? `Edit ${client.client_code}` : 'New admission'}
           okText="Save" confirmLoading={save.isPending} onCancel={onClose} onOk={submit}>
      <Form form={form} layout="vertical">
        <Row gutter={12}>
          <Col xs={24} md={12}>
            <Form.Item name="name" label="Client name" rules={[{ required: true, min: 2, message: 'Enter the client name' }]}>
              <Input />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="father_or_husband" label="Father / husband name"><Input /></Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="phone" label="Phone"
                       rules={[{ pattern: /^[0-9+\-\s]{6,20}$/, message: 'Enter a valid phone number' }]}>
              <Input inputMode="tel" />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="national_id" label="National ID number"
                       rules={[{ min: 5, message: 'Too short' }]}>
              <Input inputMode="numeric" />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="date_of_birth" label="Date of birth">
              <DatePicker style={{ width: '100%' }} format="DD-MM-YYYY" disabledDate={noFuture} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="admission_date" label="Admission date" rules={[{ required: true, message: 'Select a date' }]}>
              <DatePicker style={{ width: '100%' }} format="DD-MM-YYYY" disabledDate={noFuture} allowClear={false} />
            </Form.Item>
          </Col>
          <Col xs={24}>
            <Form.Item name="address" label="Address"><Input.TextArea rows={2} /></Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="nominee_name" label="Nominee name"><Input /></Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="nominee_relation" label="Nominee relation"><Input /></Form.Item>
          </Col>
        </Row>
      </Form>
    </Modal>
  );
}