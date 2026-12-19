import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Col, DatePicker, Form, Input, Popconfirm, Row, Select, message } from 'antd';
import dayjs from 'dayjs';
import api from '../api/axios';
import ResponsiveTable from '../components/ResponsiveTable';

const errMsg = (e) => e.response?.data?.message || 'Something went wrong';

export default function Holidays() {
  const qc = useQueryClient();
  const thisYear = dayjs().year();
  const [year, setYear] = useState(thisYear + 1);
  const [form] = Form.useForm();

  const { data = [], isFetching } = useQuery({
    queryKey: ['holidays', year],
    queryFn: async () => (await api.get('/holidays', { params: { year } })).data,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['holidays'] });

  const add = useMutation({
    mutationFn: (b) => api.post('/holidays', b),
    onSuccess: () => { message.success('Holiday added'); form.resetFields(['name']); refresh(); },
    onError: (e) => message.error(errMsg(e)),
  });
  const remove = useMutation({
    mutationFn: (id) => api.delete(`/holidays/${id}`),
    onSuccess: refresh,
    onError: (e) => message.error(errMsg(e)),
  });

  const columns = [
    { title: 'Date', dataIndex: 'holiday_date', render: (d) => dayjs(d).format('DD MMM YYYY, dddd') },
    { title: 'Holiday', dataIndex: 'name' },
    { title: '', key: 'x', render: (_, r) => (
        <Popconfirm title="Delete this holiday?" onConfirm={() => remove.mutate(r.id)}>
          <Button size="small" danger>Delete</Button>
        </Popconfirm>) },
  ];

  return (
    <Card title="Holidays"
          extra={<Select value={year} onChange={setYear} style={{ width: 100 }}
                         options={[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => ({ value: y, label: y }))} />}>
      <p style={{ color: '#888' }}>Fridays are always skipped. Enter the other holidays here. Loan schedules use this list when they are created.</p>
      <Form form={form} layout="vertical" onFinish={(v) => add.mutate({
        holiday_date: v.date.format('YYYY-MM-DD'), name: v.name })}>
        <Row gutter={8}>
          <Col xs={24} md={6}>
            <Form.Item name="date" label="Date" rules={[{ required: true, message: 'Select a date' }]}>
              <DatePicker style={{ width: '100%' }} format="DD-MM-YYYY" defaultPickerValue={dayjs(`${year}-01-01`)} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="name" label="Holiday name" rules={[{ required: true, min: 2, message: 'Enter the name' }]}>
              <Input />
            </Form.Item>
          </Col>
          <Col xs={24} md={6}>
            <Form.Item label=" " colon={false}>
              <Button type="primary" htmlType="submit" block loading={add.isPending}>Add holiday</Button>
            </Form.Item>
          </Col>
        </Row>
      </Form>
      <ResponsiveTable columns={columns} data={data} loading={isFetching} />
    </Card>
  );
}