import { useEffect, useState } from 'react';
import { Form, Input, Button, Card, Space, Spin } from 'antd';
import { message } from '@/utils/antdStatic';
import { UserOutlined, LockOutlined, LaptopOutlined, CloudOutlined, KeyOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/auth';
import { useTabsStore } from '@/store/tabs';

export function Login() {
  const [loading, setLoading] = useState(false);
  const [forcePassword, setForcePassword] = useState(false);
  const login = useAuthStore((s) => s.login);
  const autoLoginLocal = useAuthStore((s) => s.autoLoginLocal);
  const setLocalMode = useAuthStore((s) => s.setLocalMode);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const bootstrapLoaded = useAuthStore((s) => s.bootstrapLoaded);
  const fetchBootstrap = useAuthStore((s) => s.fetchBootstrap);
  const loadProfile = useAuthStore((s) => s.loadProfile);
  const navigate = useNavigate();

  useEffect(() => {
    if (!bootstrapLoaded) {
      fetchBootstrap().catch(() => undefined);
    }
  }, [bootstrapLoaded, fetchBootstrap]);

  const enterWorkspace = async (fn: () => Promise<any>) => {
    setLoading(true);
    try {
      // 上一会话可能残留旧标签/失效项目上下文（如未手动退出就关机重启）；
      // 登录前先清一次，保证进入工作台时是干净的初始状态。
      useTabsStore.getState().reset();
      await fn();
      await loadProfile();
      message.success('已进入工作台');
      navigate('/dashboard', { replace: true });
    } catch {
      // 错误由 http 拦截器统一提示
    } finally {
      setLoading(false);
    }
  };

  const onFinish = (values: any) => enterWorkspace(() => login(values.username, values.password));
  const onPinFinish = (values: any) => enterWorkspace(() => autoLoginLocal(values.pin));

  const chooseSingleUser = () =>
    enterWorkspace(async () => {
      await setLocalMode('single_user');
      await autoLoginLocal();
    });

  const chooseCloudMode = async () => {
    setLoading(true);
    try {
      await setLocalMode('cloud_bound');
    } finally {
      setLoading(false);
    }
  };

  if (!bootstrapLoaded) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--cms-canvas)' }}>
        <Spin size="large" tip="正在检测运行模式…" />
      </div>
    );
  }

  const isLocal = Boolean(bootstrap?.isLocalServer);
  const isUnset = isLocal && bootstrap?.appMode === 'unset';
  const showPin = isLocal && !isUnset && Boolean(bootstrap?.pinEnabled) && !forcePassword;

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // 奶油底（不是原来的蓝色渐变）：整套视觉的根基是 canvas，登录页也不例外
        background: 'var(--cms-canvas)',
        padding: 16,
      }}
    >
      <Card
        style={{
          width: isUnset ? 460 : 400,
          maxWidth: '100%',
          // "color-block first, shadow rare"：卡片靠 hairline 分层，不用重阴影
          border: '1px solid var(--cms-hairline)',
          borderRadius: 'var(--cms-radius-lg)',
          boxShadow: 'none',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div className="cms-serif-title cms-title-page" style={{ marginBottom: 6 }}>
            企业合同管理系统
          </div>
          <div className="cms-hint" style={{ letterSpacing: '1.5px', textTransform: 'uppercase' }}>
            Contract Management System
          </div>
        </div>
        <div style={{ height: 1, background: 'var(--cms-hairline)', margin: '18px 0 20px' }} />

        {isUnset ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div style={{ textAlign: 'center', marginBottom: 4, color: 'var(--cms-ink-secondary)' }}>
              欢迎使用！请选择您的运行方式（后续可在系统设置中随时切换）：
            </div>
            <Button
              type="primary"
              size="large"
              block
              icon={<LaptopOutlined />}
              loading={loading}
              onClick={chooseSingleUser}
            >
              本机单人使用（免登录直达）
            </Button>
            <Button
              size="large"
              block
              icon={<CloudOutlined />}
              loading={loading}
              onClick={chooseCloudMode}
            >
              团队 / 多端协作（登录账号）
            </Button>
          </Space>
        ) : showPin ? (
          <>
            <Form onFinish={onPinFinish} size="large">
              <Form.Item name="pin" rules={[{ required: true, message: '请输入本机解锁 PIN' }]}>
                <Input.Password prefix={<KeyOutlined />} placeholder="请输入本机解锁 PIN" autoFocus />
              </Form.Item>
              <Button type="primary" htmlType="submit" block loading={loading}>
                解锁进入工作台
              </Button>
            </Form>
            <div style={{ marginTop: 12, textAlign: 'center' }}>
              <Button type="link" size="small" onClick={() => setForcePassword(true)}>
                改用账号密码登录
              </Button>
            </div>
          </>
        ) : (
          <>
            <Form onFinish={onFinish} size="large">
              <Form.Item name="username" rules={[{ required: true, message: '请输入用户名' }]}>
                <Input prefix={<UserOutlined />} placeholder="用户名" />
              </Form.Item>
              <Form.Item name="password" rules={[{ required: true, message: '请输入密码' }]}>
                <Input.Password prefix={<LockOutlined />} placeholder="密码" />
              </Form.Item>
              <Button type="primary" htmlType="submit" block loading={loading}>
                登录
              </Button>
            </Form>
            {isLocal ? (
              <div style={{ marginTop: 12, textAlign: 'center' }}>
                <Button
                  type="link"
                  size="small"
                  loading={loading}
                  onClick={chooseSingleUser}
                >
                  切换为本机单人免登模式
                </Button>
              </div>
            ) : (
              <div className="cms-hint" style={{ marginTop: 16, textAlign: 'center' }}>
                首次部署请查看后端启动日志获取管理员初始口令，登录后请立即修改密码
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
