import { useRef, useState } from 'react';
import { Upload, Button, Space } from 'antd';
import { message } from '@/utils/antdStatic';
import { UploadOutlined } from '@ant-design/icons';
import { fileApi } from '@/api/auth';

export interface UploadFile {
  fileName: string;
  url: string;
  size: number;
}

interface Props {
  value?: UploadFile[];
  onChange?: (files: UploadFile[]) => void;
  max?: number;
}

/** 附件上传（合同附件、银行回单、发票影像等） */
export function Uploader({ value = [], onChange, max = 5 }: Props) {
  const [loading, setLoading] = useState(false);
  const latestRef = useRef<UploadFile[]>(value);
  latestRef.current = value;
  const inFlightRef = useRef(0);

  const customRequest = async ({ file, onSuccess, onError }: any) => {
    inFlightRef.current += 1;
    setLoading(true);
    try {
      const uploaded: UploadFile[] = await fileApi.upload([file]);
      // 受控列表由 value 派生：并发多文件上传时必须基于 latestRef 累加，避免旧闭包覆盖已上传文件
      if (latestRef.current.length + uploaded.length > max) {
        message.warning(`最多上传 ${max} 个附件`);
        onError?.(new Error('exceed max'));
        return;
      }
      const next = [...latestRef.current, ...uploaded];
      latestRef.current = next;
      onSuccess?.(uploaded);
      onChange?.(next);
    } catch (e: any) {
      onError?.(e);
    } finally {
      inFlightRef.current = Math.max(0, inFlightRef.current - 1);
      if (inFlightRef.current === 0) setLoading(false);
    }
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Upload
        customRequest={customRequest}
        fileList={value.map((f, i) => ({ uid: String(i), name: f.fileName, status: 'done' as const, url: f.url }))}
        onRemove={(file) => {
          const next = value.filter((_, i) => String(i) !== file.uid);
          onChange?.(next);
          return true;
        }}
        multiple
      >
        <Button icon={<UploadOutlined />} loading={loading}>上传附件</Button>
      </Upload>
    </Space>
  );
}
