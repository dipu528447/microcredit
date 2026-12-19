import { useEffect, useState } from 'react';
import { Image } from 'antd';
import api from '../api/axios';

export default function SecureImage({ src, version = 0, width = 140 }) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    let objectUrl = null;
    let cancelled = false;
    api.get(src, { responseType: 'blob' })
      .then((r) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(r.data);
        setUrl(objectUrl);
      })
      .catch(() => { if (!cancelled) setUrl(null); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, version]);

  if (!url) return null;
  return <Image src={url} width={width} />;
}