import { useEffect, useState } from 'react';
import { Form, Input, Modal, Tag, Tooltip } from 'antd';
import { CloudOutlined, DisconnectOutlined, ExclamationCircleOutlined, SyncOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/auth';
import { useCloudSyncStore } from '@/store/cloudSync';
import { message } from '@/utils/antdStatic';

export function CloudSyncPill() {
  const navigate = useNavigate();
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const {
    connected,
    serverUrl,
    username,
    authExpired,
    pendingCount,
    reauthOpen,
    refreshStatus,
    openReauth,
    closeReauth,
    loginCloud,
  } = useCloudSyncStore();
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const isLocal = Boolean(bootstrap?.isLocalServer);

  useEffect(() => {
    if (!isLocal) return;
    refreshStatus().catch(() => undefined);
    const timer = window.setInterval(() => {
      refreshStatus().catch(() => undefined);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [isLocal, refreshStatus]);

  useEffect(() => {
    if (reauthOpen) {
      form.setFieldsValue({
        serverUrl: serverUrl || '',
        username: username || '',
        password: '',
      });
    }
  }, [reauthOpen, serverUrl, username, form]);

  if (!isLocal) return null;

  const handleSubmit = async () => {
    if (submitting) return;
    const vals = await form.validateFields();
    setSubmitting(true);
    try {
      await loginCloud({
        serverUrl: vals.serverUrl,
        username: vals.username,
        password: vals.password,
      });
      message.success('云端会话已恢复，同步已就绪');
      closeReauth();
    } finally {
      setSubmitting(false);
    }
  };

  let pill = (
    <Tooltip title="当前为本机单机模式，点击前往云端/同步设置">
      <Tag
        icon={<DisconnectOutlined />}
        style={{ cursor: 'pointer', marginInlineEnd: 0 }}
        onClick={() => navigate('/offline/sync')}
      >
        本机模式
      </Tag>
    </Tooltip>
  );

  if (connected && authExpired) {
    pill = (
      <Tooltip title="云端登录已过期，本地读写不受影响；点击重新登录以恢复同步">
        <Tag
          color="error"
          icon={<ExclamationCircleOutlined />}
          style={{ cursor: 'pointer', marginInlineEnd: 0 }}
          onClick={openReauth}
        >
          云端登录已过期 · 点击重登
        </Tag>
      </Tooltip>
    );
  } else if (connected && pendingCount > 0) {
    pill = (
      <Tooltip title={`本地有 ${pendingCount} 条待同步记录，点击前往同步中心`}>
        <Tag
          color="warning"
          icon={<SyncOutlined />}
          style={{ cursor: 'pointer', marginInlineEnd: 0 }}
          onClick={() => navigate('/offline/sync')}
        >
          待同步 ({pendingCount})
        </Tag>
      </Tooltip>
    );
  } else if (connected) {
    pill = (
      <Tooltip title={`已连接云端 (${username || ''} @ ${serverUrl || ''})`}>
        <Tag
          color="success"
          icon={<CloudOutlined />}
          style={{ cursor: 'pointer', marginInlineEnd: 0 }}
          onClick={() => navigate('/offline/sync')}
        >
          云端已连接
        </Tag>
      </Tooltip>
    );
  }

  return (
    <>
      {pill}
      <Modal
        title="恢复云端同步登录"
        open={reauthOpen}
        onCancel={closeReauth}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okText="登录并恢复同步"
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="serverUrl"
            label="云端 / NAS 服务器地址"
            rules={[{ required: true, message: '请输入服务器地址（如 http://192.168.1.10:3000）' }]}
          >
            <Input placeholder="https://your-server.example.com" />
          </Form.Item>
          <Form.Item
            name="username"
            label="云端账号"
            rules={[{ required: true, message: '请输入云端用户名' }]}
          >
            <Input placeholder="用户名" />
          </Form.Item>
          <Form.Item
            name="password"
            label="密码"
            rules={[{ required: true, message: '请输入密码' }]}
          >
            <Input.Password placeholder="请输入云端账号密码" autoFocus />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
