import api from '../../service/api';

export interface GarminConnectionStatus {
  connected: boolean;
  status: 'CONNECTED' | 'DISCONNECTED' | 'REAUTH_REQUIRED' | string;
  activity_source: 'GARMIN' | 'ZYRUN' | string;
  connected_at?: string | null;
  last_successful_sync_at?: string | null;
  last_sync_error_code?: string | null;
}

interface GarminEnvelope<T> {
  success: boolean;
  data: T;
  message?: string;
  code?: string;
}

export const garminAPI = {
  startConnect: () => api.post<GarminEnvelope<{ authorization_url: string }>>('/garmin/connect/', { client: 'android' }),
  getStatus: () => api.get<GarminEnvelope<GarminConnectionStatus>>('/garmin/status/'),
  disconnect: () => api.post<GarminEnvelope<unknown>>('/garmin/disconnect/'),
  syncTrainingPlan: (planId: number) => api.post<GarminEnvelope<{ plan_id: number; status: string }>>(`/garmin/training-plans/${planId}/sync/`),
};
