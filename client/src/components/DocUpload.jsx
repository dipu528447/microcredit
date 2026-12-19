import { useState } from 'react';
import { Button, Upload, message } from 'antd';
import { CameraOutlined } from '@ant-design/icons';
import api from '../api/axios';
import SecureImage from './SecureImage';

export default function DocUpload({ clientId, docType, label, exists }) {
  const [has, setHas] = useState(!!exists);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(false);

  const handleUpload = async ({ file, onSuccess, onError }) => {
    const body = new FormData();
    body.append('file', file);
    setLoading(true);
    try {
      await api.post(`/clients/${clientId}/documents/${docType}`, body);
      setHas(true);
      setVersion((v) => v + 1);
      message.success(`${label} saved`);
      onSuccess();
    } catch (e) {
      message.error(e.response?.data?.message || 'Upload failed');
      onError(e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontWeight: 500, marginBottom: 6 }}>{label}</div>
      <div style={{ minHeight: 100, marginBottom: 8 }}>
        {has
          ? <SecureImage src={`/clients/${clientId}/documents/${docType}`} version={version} />
          : <div style={{ color: '#999', padding: '30px 0' }}>No file yet</div>}
      </div>
      <Upload accept="image/*" showUploadList={false} customRequest={handleUpload}>
        <Button icon={<CameraOutlined />} loading={loading}>{has ? 'Replace' : 'Take / choose photo'}</Button>
      </Upload>
    </div>
  );
}