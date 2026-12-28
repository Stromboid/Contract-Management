import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Col, Descriptions, Form, Input, Row, Space, Statistic, Switch, Tag, Typography } from 'antd';
import { CloudSyncOutlined, ReloadOutlined, SaveOutlined, ApiOutlined, SaveFilled, CloudServerOutlined, DisconnectOutlined } from '@ant-design/icons';
import { http } from '@/api/http';
import { message } from '@/utils/antdStatic';
import { formatDateTime } from '@/utils/money';
import { Can } from '@/components/Can';
import { CloudBindModal } from '@/components/CloudBindModal';
import { useCloudSyncStore } from '@/store/cloudSync';

const { Title, Text } = Typography;

interface S3ConfigView {
  configured: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  prefix: string;
  forcePathStyle: boolean;
  hasSecretKey: boolean;
  secretKey?: string;
}

interface SyncReport {
  lastSyncAt: number;
  pushed: number;
  pulled: number;
  filesUploaded: number;
  filesDownloaded: number;
  conflicts: number;
  manifestKey: string;
  endpoint: string;
  bucket: string;
  errors: string[];
}

interface SyncStatus {
  deviceId: string;
  configured: boolean;
  lastSyncAt: number | null;
  lastReport: SyncReport | null;
  s3: S3ConfigView;
}

function fmtTime(ms?: number | null): string {
  if (!ms) return '-';
  return formatDateTime(ms);
}

/**
 * 本地独立模式 · S3 云同步（桌面端 / 内嵌本地服务）。
 *
 * 本地端使用 SQLite + 本地附件目录独立运行；联网后通过 S3 兼容桶（AWS S3 / MinIO / OSS / COS）
 * 双向同步：业务对象（项目/供应商/合同）、变更日志、附件文件与快照清单。
 */
export function LocalSync() {
  const [form] = Form.useForm<S3ConfigView>();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [lastBackupPath, setLastBackupPath] = useState<string>('');
  const [lastError, setLastError] = useState<string>('');
  const [bindModalOpen, setBindModalOpen] = useState(false);
  const [httpSyncing, setHttpSyncing] = useState(false);
  const cloudSync = useCloudSyncStore();

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setLastError('');
    try {
      const res = await http.get<any, SyncStatus>('/local/sync/status');
      setStatus(res);
      if (res?.s3) {
        form.setFieldsValue({
          endpoint: res.s3.endpoint,
          region: res.s3.region || 'us-east-1',
          bucket: res.s3.bucket,
          accessKey: res.s3.accessKey,
          prefix: res.s3.prefix || 'cms/v1',
          forcePathStyle: res.s3.forcePathStyle !== false,
          secretKey: '',
        });
      }
    } catch (e) {
      setLastError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const collectForm = () => {
    const v = form.getFieldsValue();
    return {
      endpoint: (v.endpoint || '').trim(),
      region: (v.region || 'us-east-1').trim(),
      bucket: (v.bucket || '').trim(),
      accessKey: (v.accessKey || '').trim(),
      secretKey: v.secretKey || '',
      prefix: (v.prefix || 'cms/v1').trim(),
      forcePathStyle: v.forcePathStyle !== false,
    };
  };

  const onSave = async () => {
    await form.validateFields();
    setSaving(true);
    try {
      await http.put('/local/s3/config', collectForm());
      message.success('S3 配置已保存');
      await loadStatus();
    } catch (e) {
      // http 拦截器已展示业务错误
      setLastError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const onTest = async () => {
    setTesting(true);
    try {
      const res = await http.post<any, { ok: boolean; objects: number; endpoint: string; bucket: string }>(
        '/local/s3/test',
        collectForm(),
      );
      message.success(`S3 连接成功（${res.bucket}，已扫描 ${res.objects} 个对象）`);
      setLastError('');
    } catch (e) {
      setLastError(e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  const onSync = async () => {
    setSyncing(true);
    try {
      const report = await http.post<any, SyncReport>('/local/sync/run');
      message.success(
        `同步完成：推送 ${report.pushed}，拉取 ${report.pulled}，上传附件 ${report.filesUploaded}，下载附件 ${report.filesDownloaded}，冲突 ${report.conflicts}`,
      );
      await loadStatus();
    } catch (e) {
      setLastError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  };

  const onBackup = async () => {
    setBackingUp(true);
    try {
      const res = await http.post<any, { backupPath: string; filesCopied: number; bytesCopied: number }>('/local/backup');
      setLastBackupPath(res.backupPath);
      message.success(`本地备份完成：${res.filesCopied} 个附件（${res.bytesCopied} 字节）`);
      setLastError('');
    } catch (e) {
      setLastError(e instanceof Error ? e.message : String(e));
    } finally {
      setBackingUp(false);
    }
  };

  const runHttpSyncNow = async () => {
    if (httpSyncing) return;
    setHttpSyncing(true);
    setLastError('');
    try {
      const rep: any = await http.post('/local/cloud/sync', {}, { cloudSyncRequest: true } as any);
      message.success(`云端同步完成：推送 ${rep?.pushed ?? 0} 条，拉取 ${rep?.pulled ?? 0} 条，附件 ${rep?.filesUploaded ?? 0} 个`);
      await Promise.all([loadStatus(), cloudSync.refreshStatus()]);
    } catch (e) {
      setLastError(e instanceof Error ? e.message : String(e));
    } finally {
      setHttpSyncing(false);
    }
  };

  const report = status?.lastReport;
  return (
    <div className="page-container">
      <Title level={4} style={{ marginTop: 0 }}>
        <CloudSyncOutlined /> 云端与多端同步中心
      </Title>

      <Card
        title={
          <Space>
            <CloudServerOutlined />
            <span>云服务器 / NAS 登录同步（推荐）</span>
          </Space>
        }
        style={{ marginBottom: 16 }}
        extra={
          cloudSync.connected ? (
            cloudSync.authExpired ? (
              <Tag color="error">登录已过期</Tag>
            ) : (
              <Tag color="green">已连接</Tag>
            )
          ) : (
            <Tag>未绑定（纯本机模式）</Tag>
          )
        }
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Text type="secondary">
            通过登录自部署 NAS 或云端 cms-server 即可实现多端增量同步；S3 桶与网盘存储统一由服务端托管，客户端无需配置密钥。
          </Text>
          {cloudSync.connected && (
            <Descriptions size="small" column={4} bordered>
              <Descriptions.Item label="服务器">{cloudSync.serverUrl || '-'}</Descriptions.Item>
              <Descriptions.Item label="云端账号">{cloudSync.username || '-'}</Descriptions.Item>
              <Descriptions.Item label="关联项目">{cloudSync.cloudProjectId || '默认'}</Descriptions.Item>
              <Descriptions.Item label="本地待传">{cloudSync.pendingCount} 条</Descriptions.Item>
            </Descriptions>
          )}
          <Space>
            <Can code="system:config">
              <>
                <Button type="primary" icon={<CloudServerOutlined />} onClick={() => setBindModalOpen(true)}>
                  {cloudSync.connected ? '切换 / 重新绑定云端' : '登录并绑定云端 / NAS'}
                </Button>
                {cloudSync.connected && !cloudSync.authExpired && (
                  <Button icon={<CloudSyncOutlined />} loading={httpSyncing} onClick={() => void runHttpSyncNow()}>
                    立即同步
                  </Button>
                )}
                {cloudSync.connected && cloudSync.authExpired && (
                  <Button type="primary" danger onClick={cloudSync.openReauth}>
                    重新登录恢复同步
                  </Button>
                )}
                {cloudSync.connected && (
                  <Button
                    icon={<DisconnectOutlined />}
                    onClick={() => void cloudSync.disconnectCloud().then(() => message.success('已断开云端绑定'))}
                  >
                    断开绑定
                  </Button>
                )}
              </>
            </Can>
          </Space>
        </Space>
      </Card>

      <CloudBindModal
        open={bindModalOpen}
        onClose={() => setBindModalOpen(false)}
        onBound={() => void loadStatus()}
      />
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="本地端使用内嵌 SQLite 与本地附件目录独立运行；同步全部通过 S3 兼容桶进行，多端直接经 S3 协同。"
        description={
          <span>
            桶内布局：<Text code>{'<prefix>/objects/<entityType>/<id>.json'}</Text>（业务对象）、
            <Text code>{'<prefix>/files/<storageKey>'}</Text>（附件）、
            <Text code>{'<prefix>/changes/...'}</Text>（变更日志）、
            <Text code>{'<prefix>/manifest.json'}</Text>（快照清单）。
          </span>
        }
      />

      {lastError && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={lastError} />}

      <Row gutter={16}>
        <Col span={14}>
          <Card title="S3 兼容桶配置" extra={<Tag color={status?.configured ? 'green' : 'default'}>{status?.configured ? '已配置' : '未配置'}</Tag>}>
            <Form form={form} layout="vertical" initialValues={{ region: 'us-east-1', prefix: 'cms/v1', forcePathStyle: true }}>
              <Form.Item name="endpoint" label="Endpoint" rules={[{ required: true, message: '请输入 S3 Endpoint' }]}>
                <Input placeholder="http://127.0.0.1:9000 或 https://s3.amazonaws.com" />
              </Form.Item>
              <Row gutter={12}>
                <Col span={8}>
                  <Form.Item name="region" label="Region">
                    <Input placeholder="us-east-1" />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="bucket" label="Bucket" rules={[{ required: true, message: '请输入 Bucket' }]}>
                    <Input placeholder="cms-bucket" />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="prefix" label="前缀 Prefix">
                    <Input placeholder="cms/v1" />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="accessKey" label="Access Key" rules={[{ required: true, message: '请输入 Access Key' }]}>
                    <Input autoComplete="off" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="secretKey"
                    label="Secret Key"
                    extra={status?.s3?.hasSecretKey ? '已保存密钥；留空表示保持原密钥不变' : undefined}
                  >
                    <Input.Password autoComplete="new-password" placeholder={status?.s3?.hasSecretKey ? '留空保持原密钥' : '请输入 Secret Key'} />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="forcePathStyle" label="Force Path Style（MinIO/自建建议开启）" valuePropName="checked">
                <Switch />
              </Form.Item>
              <Space>
                <Can code="system:config">
                  <>
                    <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void onSave()}>
                      保存配置
                    </Button>
                    <Button icon={<ApiOutlined />} loading={testing} onClick={() => void onTest()}>
                      测试连接
                    </Button>
                  </>
                </Can>
                <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadStatus()}>
                  刷新状态
                </Button>
                <Can code="system:config">
                  <Button icon={<SaveFilled />} loading={backingUp} onClick={() => void onBackup()}>
                    备份本地数据
                  </Button>
                </Can>
              </Space>
              {lastBackupPath && (
                <Alert
                  type="success"
                  showIcon
                  style={{ marginTop: 12 }}
                  message="最近一次本地备份"
                  description={<Text code>{lastBackupPath}</Text>}
                />
              )}
            </Form>
          </Card>
        </Col>
        <Col span={10}>
          <Card
            title="本地状态与最近同步"
            extra={
              <Can code="system:config">
                <Button type="primary" icon={<CloudSyncOutlined />} loading={syncing} disabled={!status?.configured} onClick={() => void onSync()}>
                  立即同步
                </Button>
              </Can>
            }
          >
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="本机设备 ID">{status?.deviceId || '-'}</Descriptions.Item>
              <Descriptions.Item label="S3 配置">{status?.configured ? '已配置' : '未配置'}</Descriptions.Item>
              <Descriptions.Item label="最近同步时间">{fmtTime(status?.lastSyncAt)}</Descriptions.Item>
            </Descriptions>
            <Row gutter={8} style={{ marginTop: 16 }}>
              <Col span={6}>
                <Statistic title="推送对象" value={report?.pushed ?? 0} />
              </Col>
              <Col span={6}>
                <Statistic title="拉取对象" value={report?.pulled ?? 0} />
              </Col>
              <Col span={6}>
                <Statistic title="上传附件" value={report?.filesUploaded ?? 0} />
              </Col>
              <Col span={6}>
                <Statistic title="下载附件" value={report?.filesDownloaded ?? 0} />
              </Col>
            </Row>
            {report && report.conflicts > 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 12 }}
                message={`发现 ${report.conflicts} 个同步冲突（已写入桶内 conflicts/ 目录待人工处理）`}
              />
            )}
            {report && report.errors && report.errors.length > 0 && (
              <Alert
                type="error"
                showIcon
                style={{ marginTop: 12 }}
                message="部分项目同步失败"
                description={report.errors.slice(0, 5).join('；')}
              />
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
