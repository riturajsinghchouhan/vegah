import axios from "axios";
import { env } from "../config/env";

// Fired when the server refuses a call, so the panel re-reads what this admin may open.
export const ACCESS_DENIED_EVENT = "admin-access-denied";

const adminApi = axios.create({
  baseURL: env.apiUrl,
  // Admin screens pull large lists and detail records with document images.
  timeout: 45000,
});

adminApi.interceptors.request.use(
  (config) => {
    // Strictly use the admin_token for adminApi calls
    const token = window.localStorage.getItem("admin_token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

adminApi.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      // Only remove the admin token to avoid breaking the user session
      window.localStorage.removeItem("admin_token");
    }
    if (error.response?.status === 403) {
      window.dispatchEvent(new Event(ACCESS_DENIED_EVENT));
    }
    return Promise.reject(error);
  }
);

export default adminApi;
