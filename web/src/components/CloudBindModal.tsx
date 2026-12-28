import { useState } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Form,
  Input,
  Modal,
  Radio,
  Result,
  Select,
  Space,
  Steps,
} from 'antd';
import { useNavigate } from 'react-router-dom';
import { http } from '@/api/http';
import { useCloudSyncStore } from '@/store/cloudSync';
import { message } from '@/utils/antdStatic';

interface CloudBindModalProps {
  open: boolean;
  onClose: () => void;
  onBound?: () => void;
}

export function CloudBindModal({ open, onClose, onBound }: CloudBindModalProps) {
  const navigate = useNavigate();
  const { serverUrl, username, loginCloud, refreshStatus } = useCloudSyncStore();
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [cloudProjects, setCloudProjects] = useState<any[]>([]);
  const [localSummary, setLocalSummary] = useState<any>(null);
  const [strategy, setStrategy] = useState<'MERGE_TO_CLOUD' | 'PULL_CLOUD_REPLACE'>('MERGE_TO_CLOUD');
  const [targetProjectMode, setTargetProjectMode] = useState<'new' | 'existing'>('new');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [newProjectName, setNewProjectName] = useState<string>('我的同步项目');
  const [bindResult, setBindResult] = useState<any>(null);
  const [loginForm] = Form.useForm();

  const resetAndClose = () => {
    setStep(0);
    setBindResult(null);
    onClose();
  };

  const handleStep1 = async () => {
    if (loading) return;
    const vals = await loginForm.validateFields();
    setLoading(true);
    try {
      const [loginRes, sumRes]: any = await Promise.all([
        loginCloud({
          serverUrl: vals.serverUrl,
          username: vals.username,
          password: vals.password,
        }),
        http.get('/local/cloud/summary'),
      ]);
      const projs = loginRes?.projects || [];
      setCloudProjects(projs);
      setLocalSummary(sumRes || {});
      if (projs.length > 0) {
        setSelectedProjectId(projs[0].id);
      }
      setStep(1);
    } finally {
      setLoading(false);
    }
  };

  const handleStep2 = async () => {
    if (loading) return;
    if (strategy === 'PULL_CLOUD_REPLACE' && !selectedProjectId) {
      message.warning('请选择要拉取的云端项目');
      return;
    }
    if (strategy === 'MERGE_TO_CLOUD' && targetProjectMode === 'existing' && !selectedProjectId) {
      message.warning('请选择目标云端项目');
      return;
    }
    setLoading(true);
    try {
      const payload: any = { strategy };
      if (strategy === 'PULL_CLOUD_REPLACE' || targetProjectMode === 'existing') {
        payload.cloudProjectId = selectedProjectId;
      } else {
        payload.createProjectName = newProjectName.trim() || '我的同步项目';
      }
      const res: any = await http.post('/local/cloud/bind', payload);
      setBindResult(res);
      await refreshStatus();
      onBound?.();
      setStep(2);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="连接云服务器 / NAS 首次上云向导"
      open={open}
      onCancel={resetAndClose}
      footer={null}
      width={620}
      destroyOnClose
    >
      <Steps
        current={step}
        size="small"
        style={{ marginBottom: 20 }}
        items={[
          { title: '登录服务器' },
          { title: '选择合并策略' },
          { title: '同步完成' },
        ]}
      />

      {step === 0 && (
        <Form
          form={loginForm}
          layout="vertical"
          initialValues={{ serverUrl: serverUrl || '', username: username || '' }}
        >
          <Form.Item
            name="serverUrl"
            label="云服务器 / NAS 地址"
            rules={[{ required: true, message: '请输入服务器地址（如 http://192.168.1.10:3000）' }]}
          >
            <Input placeholder="https://cms.example.com 或 http://192.168.1.10:3000" />
          </Form.Item>
          <Form.Item
            name="username"
            label="云端账号"
            rules={[{ required: true, message: '请输入用户名' }]}
          >
            <Input placeholder="请输入云端账号用户名" />
          </Form.Item>
          <Form.Item
            name="password"
            label="密码"
            rules={[{ required: true, message: '请输入密码' }]}
          >
            <Input.Password placeholder="请输入密码" />
          </Form.Item>
          <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
            <Button onClick={resetAndClose}>取消</Button>
            <Button type="primary" loading={loading} onClick={handleStep1}>
              下一步：验证并对比数据
            </Button>
          </Space>
        </Form>
      )}

      {step === 1 && (
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {localSummary && (
            <Descriptions title="本机当前数据概览" bordered size="small" column={3}>
              <Descriptions.Item label="项目">{localSummary.projects ?? 0}</Descriptions.Item>
              <Descriptions.Item label="供应商">{localSummary.suppliers ?? 0}</Descriptions.Item>
              <Descriptions.Item label="合同">{localSummary.contracts ?? 0}</Descriptions.Item>
              <Descriptions.Item label="结算单">{localSummary.settlements ?? 0}</Descriptions.Item>
              <Descriptions.Item label="发票">{localSummary.invoices ?? 0}</Descriptions.Item>
              <Descriptions.Item label="附件">{localSummary.files ?? 0}</Descriptions.Item>
            </Descriptions>
          )}

          <div>
            <div style={{ fontWeight: 500, marginBottom: 8 }}>选择首次上云策略：</div>
            <Radio.Group
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
              style={{ width: '100%' }}
            >
              <Space direction="vertical" style={{ width: '100%' }}>
                <Radio value="MERGE_TO_CLOUD">
                  上传合并到云端（推荐）：保留本机全部数据，自动重映射创建人并上传同步到云端项目
                </Radio>
                <Radio value="PULL_CLOUD_REPLACE">
                  以云端数据为准：先自动备份本机数据快照，再从选定云端项目拉取同步
                </Radio>
              </Space>
            </Radio.Group>
          </div>

          {strategy === 'MERGE_TO_CLOUD' && (
            <div>
              <div style={{ fontWeight: 500, marginBottom: 6 }}>目标云端项目：</div>
              <Radio.Group
                value={targetProjectMode}
                onChange={(e) => setTargetProjectMode(e.target.value)}
                style={{ marginBottom: 8 }}
              >
                <Radio value="new">在云端新建项目</Radio>
                <Radio value="existing" disabled={cloudProjects.length === 0}>
                  关联已有云端项目（{cloudProjects.length} 个）
                </Radio>
              </Radio.Group>
              {targetProjectMode === 'new' ? (
                <Input
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="请输入新建云端项目名称"
                />
              ) : (
                <Select
                  style={{ width: '100%' }}
                  value={selectedProjectId}
                  onChange={setSelectedProjectId}
                  options={cloudProjects.map((p: any) => ({
                    value: p.id,
                    label: p.code ? `${p.name} (${p.code})` : p.name,
                  }))}
                />
              )}
            </div>
          )}

          {strategy === 'PULL_CLOUD_REPLACE' && (
            <div>
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 8 }}
                message="覆盖拉取前将自动在本地生成一份完整 SQLite + 附件备份，确保数据可追溯。"
              />
              <Select
                style={{ width: '100%' }}
                placeholder="请选择要同步的云端项目"
                value={selectedProjectId || undefined}
                onChange={setSelectedProjectId}
                options={cloudProjects.map((p: any) => ({
                  value: p.id,
                  label: p.code ? `${p.name} (${p.code})` : p.name,
                }))}
              />
            </div>
          )}

          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Button onClick={() => setStep(0)}>上一步</Button>
            <Button type="primary" loading={loading} onClick={handleStep2}>
              确认并开始同步
            </Button>
          </Space>
        </Space>
      )}

      {step === 2 && (
        <Result
          status={bindResult?.report?.conflicts > 0 ? 'warning' : 'success'}
          title="云端绑定与同步已完成"
          subTitle={`已推送 ${bindResult?.report?.pushed ?? 0} 条记录，拉取 ${bindResult?.report?.pulled ?? 0} 条记录，上传附件 ${bindResult?.report?.filesUploaded ?? 0} 个，冲突 ${bindResult?.report?.conflicts ?? 0} 条。`}
          extra={[
            bindResult?.report?.conflicts > 0 && (
              <Button
                key="conflicts"
                type="primary"
                onClick={() => {
                  resetAndClose();
                  navigate('/offline/conflicts');
                }}
              >
                前往冲突中心裁决
              </Button>
            ),
            <Button key="done" type={bindResult?.report?.conflicts > 0 ? 'default' : 'primary'} onClick={resetAndClose}>
              完成
            </Button>,
          ]}
        />
      )}
    </Modal>
  );
}
