import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Space, Tag, Typography } from 'antd';
import { CloudDownloadOutlined } from '@ant-design/icons';
import { message } from '@/utils/antdStatic';

interface UpdateInfo {
  available: boolean;
  currentVersion?: string;
  version?: string;
  body?: string | null;
  date?: string | null;
  reason?: string;
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).__TAURI__?.core?.invoke);
}

export async function checkDesktopUpdate(): Promise<UpdateInfo | null> {
  const invoke = (window as any).__TAURI__?.core?.invoke;
  if (!invoke) return null;
  return await invoke('check_app_update');
}

export async function installDesktopUpdate(): Promise<boolean> {
  const invoke = (window as any).__TAURI__?.core?.invoke;
  if (!invoke) return false;
  return await invoke('install_app_update');
}

export function AppUpdateChecker() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [installing, setInstalling] = useState(false);

  const isDesktop = isTauriDesktop();

  useEffect(() => {
    if (!isDesktop) return;
    checkDesktopUpdate()
      .then((res) => {
        if (res?.available) setInfo(res);
      })
      .catch(() => undefined);
  }, [isDesktop]);

  if (!isDesktop || !info?.available) return null;

  const handleInstall = async () => {
    if (installing) return;
    setInstalling(true);
    try {
      await installDesktopUpdate();
      message.success('更新下载完成，正在重启安装…');
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setInstalling(false);
    }
  };

  return (
    <>
      <Tag
        color="processing"
        icon={<CloudDownloadOutlined />}
        style={{ cursor: 'pointer', marginInlineEnd: 0 }}
        onClick={() => setOpen(true)}
      >
        新版本 v{info.version}
      </Tag>
      <Modal
        title={`发现新版本 v${info.version}`}
        open={open}
        onCancel={() => setOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setOpen(false)}>稍后再说</Button>
            <Button type="primary" loading={installing} onClick={handleInstall}>
              立即下载并重启更新
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message={`当前版本 v${info.currentVersion || '-'} → 最新版本 v${info.version}`}
          />
          {info.body && (
            <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
              {info.body}
            </Typography.Paragraph>
          )}
        </Space>
      </Modal>
    </>
  );
}
