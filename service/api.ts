import axios from "axios";
import { storage } from "./storage";

const envApiUrl = (process.env.EXPO_PUBLIC_API_URL || "https://zyrun.in/").trim();
const normalizedApiBase = envApiUrl.endsWith("/api/v1")
  ? envApiUrl.replace(/\/+$/, "")
  : `${envApiUrl.replace(/\/+$/, "")}/api/v1`;

export const API_BASE_URL = normalizedApiBase;
export const API_ROOT_URL = API_BASE_URL.replace(/\/api\/v1$/, "");

export const resolveApiUrl = (value?: string | null) => {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return `${API_ROOT_URL}${value}`;
  return `${API_BASE_URL}/${value}`;
};


export const API_ENDPOINTS = {
  auth: {
    login: "/auth/login/",
    signup: "/auth/signup/",
    usernameAvailable: "/auth/username-available/",
    forgotPassword: "/auth/password-reset/",
    resetPassword: "/auth/password-reset/confirm/",
    verifyOTP: "/auth/verify-otp/",
    logout: "/auth/logout/",
  },
  user: {
    profile: "/auth/profile/",
    updateProfile: "/auth/profile/",
  },
  legal: {
    list: "/legal/",
    termsAndConditions: "/legal/terms-and-conditions/",
    privacyPolicy: "/legal/privacy-policy/",
  },
};

const REFRESH_TOKEN_PATHS = ["/auth/token/refresh/", "/auth/refresh/"];

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
  },
});

const isAuthEndpoint = (url?: string) => {
  if (!url) return false;
  return [
    API_ENDPOINTS.auth.login,
    API_ENDPOINTS.auth.signup,
    API_ENDPOINTS.auth.logout,
    ...REFRESH_TOKEN_PATHS,
  ].some((path) => url.endsWith(path) || url.includes(path));
};

let isRefreshing = false;
let refreshSubscribers: Array<(token: string | null) => void> = [];

const subscribeTokenRefresh = (callback: (token: string | null) => void) => {
  refreshSubscribers.push(callback);
};

const notifyRefreshSubscribers = (token: string | null) => {
  refreshSubscribers.forEach((callback) => callback(token));
  refreshSubscribers = [];
};

const refreshAccessToken = async (): Promise<string | null> => {
  const refreshToken = await storage.getItem(storage.KEYS.REFRESH_TOKEN);
  if (!refreshToken) return null;

  for (const refreshPath of REFRESH_TOKEN_PATHS) {
    try {
      const response = await axios.post(
        `${API_BASE_URL}${refreshPath}`,
        { refresh: refreshToken },
        { headers: { "Content-Type": "application/json" } }
      );

      const data = response.data;
      const newAccessToken =
        data.access || data.token?.access || data.data?.tokens?.access;
      const newRefreshToken =
        data.refresh || data.token?.refresh || data.data?.tokens?.refresh;

      if (typeof newAccessToken === "string" && newAccessToken.trim()) {
        await storage.setItem(storage.KEYS.ACCESS_TOKEN, newAccessToken);
        if (typeof newRefreshToken === "string" && newRefreshToken.trim()) {
          await storage.setItem(storage.KEYS.REFRESH_TOKEN, newRefreshToken);
        }
        return newAccessToken;
      }
    } catch (refreshError: any) {
      if (refreshError?.response?.status === 404) {
        continue;
      }
      const isAuthError =
        refreshError?.response?.status === 401 ||
        refreshError?.response?.status === 400 ||
        refreshError?.response?.status === 403;

      if (isAuthError) {
        await storage.removeItem(storage.KEYS.ACCESS_TOKEN);
        await storage.removeItem(storage.KEYS.REFRESH_TOKEN);
        await storage.removeItem(storage.KEYS.USER);
      }
      return null;
    }
  }

  return null;
};

api.interceptors.request.use(
  async (config: any) => {
    try {
      const token = await storage.getItem(storage.KEYS.ACCESS_TOKEN);
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
      return config;
    } catch (error) {
      return config;
    }
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => {
    return response;
  },
  async (error) => {
    const originalRequest = error?.config;
    const status = error?.response?.status;
    const requestUrl = originalRequest?.url;

    if (
      status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthEndpoint(requestUrl)
    ) {
      originalRequest._retry = true;

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          subscribeTokenRefresh((token) => {
            if (token) {
              originalRequest.headers.Authorization = `Bearer ${token}`;
              resolve(api(originalRequest));
            } else {
              reject(error);
            }
          });
        });
      }

      isRefreshing = true;
      try {
        const newToken = await refreshAccessToken();
        isRefreshing = false;
        notifyRefreshSubscribers(newToken);

        if (newToken) {
          originalRequest.headers.Authorization = `Bearer ${newToken}`;
          return api(originalRequest);
        }
      } catch (refreshError) {
        isRefreshing = false;
        notifyRefreshSubscribers(null);
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export const authAPI = {
  signup: (data: {
    email: string;
    username: string;
    first_name: string;
    last_name: string;
    password: string;
    password2: string;
    phone_number?: string;
  }) => api.post("/auth/signup/", data),

  usernameAvailable: (username: string) =>
    api.get(API_ENDPOINTS.auth.usernameAvailable, { params: { username } }),

  login: (data: {
    identifier: string;
    password: string;
  } & Partial<NotificationDeviceRegistration>) =>
    api.post("/auth/login/", data),

  verifyOtp: (data: { email: string; otp_code: string }) =>
    api.post("/auth/verify-otp/", data),

  resendOtp: (data: { email: string; purpose: string }) =>
    api.post("/auth/resend-otp/", data),

  googleLogin: (data: { id_token: string } & Partial<NotificationDeviceRegistration>) =>
    api.post("/auth/google-login/", data),

  passwordResetRequest: (data: { email: string }) =>
    api.post("/auth/password-reset/", data),

  passwordResetConfirm: (data: {
    email: string;
    otp_code: string;
    password: string;
    password2: string;
  }) => api.post("/auth/password-reset/confirm/", data),

  getProfile: () => api.get("/auth/profile/"),

  updateProfile: (data: any) => api.patch("/auth/profile/", data),

  uploadProfilePicture: (data: FormData) =>
    api.patch("/auth/profile/", data, {
      headers: { "Content-Type": "multipart/form-data" },
    }),

  changePassword: (data: {
    current_password?: string;
    password: string;
    password2: string;
  }) => api.post("/auth/change-password/", data),

  updatePassword: (data: {
    currentPassword?: string;
    newPassword: string;
    confirmPassword: string;
  }) => api.post("/auth/change-password/", {
    ...(data.currentPassword ? { current_password: data.currentPassword } : {}),
    password: data.newPassword,
    password2: data.confirmPassword,
  }),

  logout: (data: { refresh?: string }) => api.post("/auth/logout/", data),

  deleteAccount: () => api.delete("/auth/profile/"),

  adminLogin: (data: { identifier: string; password: string }) =>
    api.post("/auth/admin-login/", data),
};

export type LegalPolicyType = "terms-and-conditions" | "privacy-policy";

export interface LegalPolicy {
  title: string;
  content: string;
  version: number;
  published_at: string | null;
}

/** Public endpoints: published documents do not require authentication. */
export const legalAPI = {
  getPolicies: () => api.get<LegalPolicy[]>(API_ENDPOINTS.legal.list),
  getPolicy: (policyType: LegalPolicyType) =>
    api.get<LegalPolicy>(
      policyType === "privacy-policy"
        ? API_ENDPOINTS.legal.privacyPolicy
        : API_ENDPOINTS.legal.termsAndConditions
    ),
};

const normalizeErrorResponse = (value: any): string | null => {
  if (value == null) {
    return null;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    const messages = value
      .map(normalizeErrorResponse)
      .filter((item): item is string => Boolean(item));
    if (messages.length === 0) {
      return null;
    }
    return messages.join(" ");
  }

  if (typeof value === "object") {
    const preferredKeys = ["detail", "message", "non_field_errors", "errors"];
    for (const key of preferredKeys) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        const normalized = normalizeErrorResponse(value[key]);
        if (normalized) {
          return normalized;
        }
      }
    }

    const keys = Object.keys(value);
    for (const key of keys) {
      const normalized = normalizeErrorResponse(value[key]);
      if (normalized) {
        return normalized;
      }
    }
  }

  return null;
};

const isHtmlResponse = (value: unknown): value is string => (
  typeof value === "string" && /<\s*(!doctype|html|head|body|title|h1)\b/i.test(value)
);

export const getBackendErrorMessage = (error: any, fallbackMessage = "An unexpected error occurred."): string => {
  const responseData = error?.response?.data;

  if (isHtmlResponse(responseData)) {
    return error?.response?.status >= 500
      ? "The server could not load this right now. Please try again shortly."
      : "Unable to load the latest data right now. Please try again.";
  }

  const parsedMessage = normalizeErrorResponse(responseData);
  if (parsedMessage) {
    return parsedMessage;
  }

  if (typeof error?.message === "string" && error.message.trim().length > 0) {
    return error.message;
  }

  return fallbackMessage;
};

export const assessmentAPI = {
  getQuestions: () => api.get("/assessments/questions/"),
  start: () => api.post("/assessments/start/"),
  // submitAnswers: (assessmentId: number, answers: any[]) =>
  //   api.post(`/assessments/${assessmentId}/answers/`, { answers }),

  submitAnswers: async (
    assessmentId: number,
    answers: any[],
    goalSelection?: { option: "AGGRESSIVE" | "SYSTEM_PREDICTED"; time: string },
    goalConfirmation = false
  ) => {
      const payload = {
        answers,
        ...(goalConfirmation ? { goal_confirmation: true } : {}),
        ...(goalSelection ? {
          goal_option: goalSelection.option,
          goal_option_goal_time: (() => {
            const [hoursRaw, minutesRaw, secondsRaw] = goalSelection.time.split(":");
            const hours = Number(hoursRaw);
            const minutes = Number(minutesRaw);
            const seconds = Number(secondsRaw);
            const totalMinutes = hours * 60 + minutes;
            return `${hours > 0 ? `${hours}:` : ""}${hours > 0 ? String(minutes).padStart(2, "0") : totalMinutes}:${String(seconds).padStart(2, "0")}`;
          })(),
        } : {}),
      };


      try {
        const response = await api.post(
          `/assessments/${assessmentId}/answers/`,
          payload
        );


        return response;
      } catch (error: any) {
        throw error;
      }
    },
  goBack: (assessmentId: number) =>
    api.post(`/assessments/${assessmentId}/answers/back/`),
  getResults: (assessmentId: number) =>
    api.get(`/assessments/${assessmentId}/results/`),
  savePlan: (assessmentId: number) =>
    api.post(`/assessments/${assessmentId}/save-plan/`),
  checkAPI: (assessmentId: number, payload: Record<string, unknown>) =>
    api.post(`/assessments/${assessmentId}/race-prediction/check/`, payload),
  validateAnswers: (assessmentId: number, answers: Array<Record<string, unknown>>) =>
    api.post(`/assessments/${assessmentId}/answers/validate/`, { answers }),
};

// The server generates and persists the user's Couch-to-5K calendar after a
// completed assessment.  This is deliberately separate from the assessment
// result, which only contains recommendation metadata.
export const workoutPlanAPI = {
  getCurrent: () => api.get("/workout-plans/current/"),
  endPlan: (planId: number, reason: string) =>
    api.post(`/workout-plans/${planId}/end/`, { reason }),
  setBenchmark: (workoutId: number, is_benchmark: boolean) =>
    api.patch(`/workouts/${workoutId}/`, { is_benchmark }),
};

export interface NotificationDeviceRegistration {
  device_id: string;
  platform: "ANDROID";
  fcm_token: string;
  app_version: string;
}

export const notificationsAPI = {
  registerDevice: (payload: NotificationDeviceRegistration) =>
    api.post<unknown>("/notifications/devices/", payload),
  deactivateDevice: (deviceId: string) =>
    api.delete<unknown>(`/notifications/devices/${encodeURIComponent(deviceId)}/`),
  list: (url = "/notifications/") => api.get<unknown>(url),
  unreadCount: () => api.get<unknown>("/notifications/unread-count/"),
  markRead: (notificationId: number | string) =>
    api.patch<unknown>(`/notifications/${encodeURIComponent(String(notificationId))}/read/`),
  markAllRead: () => api.post<unknown>("/notifications/read-all/"),
};

export default api;
