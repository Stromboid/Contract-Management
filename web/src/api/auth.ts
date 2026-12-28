import { http } from './http';

export interface LoginResult {
  token: string;
  user: { id: string; username: string; realName: string; isSuperAdmin: boolean; permissions: string[] };
  projects: any[];
}

export interface BootstrapState {
  isLocalServer: boolean;
  appMode: 'unset' | 'single_user' | 'cloud_bound';
  pinEnabled: boolean;
  cloudBound: boolean;
  cloudServerUrl?: string | null;
  cloudUsername?: string | null;
}

export const authApi = {
  login: (username: string, password: string) => http.post<any, LoginResult>('/auth/login', { username, password }),
  localBootstrap: () =>
    http.get<any, Omit<BootstrapState, 'isLocalServer'>>('/local/bootstrap', { silentError: true } as any),
  setLocalMode: (mode: 'single_user' | 'cloud_bound') =>
    http.post<any, { appMode: 'single_user' | 'cloud_bound' }>('/local/bootstrap/mode', { mode }),
  autoLoginLocal: (pin?: string) =>
    http.post<any, LoginResult>('/local/auth/auto-login', pin ? { pin } : {}),
  setupLocalPin: (data: { enabled: boolean; pin?: string; currentPin?: string }) =>
    http.post<any, { pinEnabled: boolean }>('/local/pin/setup', data),
  verifyLocalPin: (pin: string) => http.post<any, boolean>('/local/pin/verify', { pin }),
  profile: () => http.get<any, any>('/auth/profile'),
  /** 为已有本地 token 的会话补发文件 httpOnly Cookie（启动时调用） */
  fileSession: () => http.get<any, any>('/auth/file-session'),
  logout: () => http.post('/auth/logout'),
  changePassword: (oldPassword: string, newPassword: string) =>
    http.post('/auth/password', { oldPassword, newPassword }),
};

export const fileApi = {
  upload: (files: File[]) => {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    return http.post<any, { fileName: string; url: string; key: string; size: number }[]>('/files/upload', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
};

export const systemApi = {
  users: (params?: any) => http.get('/system/users', { params }),
  createUser: (data: any) => http.post('/system/users', data),
  updateUser: (id: string, data: any) => http.put(`/system/users/${id}`, data),
  removeUser: (id: string) => http.delete(`/system/users/${id}`),
  resetPassword: (id: string, password: string) => http.post(`/system/users/${id}/reset-password`, { password }),
  roles: () => http.get('/system/roles'),
  createRole: (data: any) => http.post('/system/roles', data),
  updateRole: (id: string, data: any) => http.put(`/system/roles/${id}`, data),
  removeRole: (id: string) => http.delete(`/system/roles/${id}`),
  permissions: () => http.get('/system/permissions'),
  params: () => http.get('/system/params'),
  saveParams: (items: { key: string; value?: string }[]) => http.put('/system/params', items),
  operationLogs: (params?: any) => http.get('/system/logs/operations', { params }),
  loginLogs: (params?: any) => http.get('/system/logs/logins', { params }),
};
