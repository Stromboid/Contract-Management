import { create } from 'zustand';
import { http } from '@/api/http';

export interface CloudSyncStatus {
  loaded: boolean;
  connected: boolean;
  serverUrl: string | null;
  username: string | null;
  userId: string | null;
  authExpired: boolean;
  lastSyncAt: number | null;
  cloudProjectId: string | null;
  pendingCount: number;
  reauthOpen: boolean;
  refreshStatus: () => Promise<void>;
  markAuthExpired: () => void;
  openReauth: () => void;
  closeReauth: () => void;
  loginCloud: (payload: { serverUrl: string; username: string; password: string }) => Promise<any>;
  disconnectCloud: () => Promise<void>;
}

export const useCloudSyncStore = create<CloudSyncStatus>((set, get) => ({
  loaded: false,
  connected: false,
  serverUrl: null,
  username: null,
  userId: null,
  authExpired: false,
  lastSyncAt: null,
  cloudProjectId: null,
  pendingCount: 0,
  reauthOpen: false,

  refreshStatus: async () => {
    try {
      const data: any = await http.get('/local/cloud/status', { silentError: true } as any);
      set({
        loaded: true,
        connected: Boolean(data?.connected),
        serverUrl: data?.serverUrl ?? null,
        username: data?.username ?? null,
        userId: data?.userId ?? null,
        authExpired: Boolean(data?.authExpired),
        lastSyncAt: data?.lastSyncAt ?? null,
        cloudProjectId: data?.cloudProjectId ?? null,
        pendingCount: Number(data?.pendingCount ?? 0),
      });
    } catch {
      set({ loaded: true });
    }
  },

  markAuthExpired: () => set({ authExpired: true }),
  openReauth: () => set({ reauthOpen: true }),
  closeReauth: () => set({ reauthOpen: false }),

  loginCloud: async (payload) => {
    const res = await http.post('/local/cloud/login', payload);
    await get().refreshStatus();
    return res;
  },

  disconnectCloud: async () => {
    await http.post('/local/cloud/disconnect');
    await get().refreshStatus();
  },
}));
