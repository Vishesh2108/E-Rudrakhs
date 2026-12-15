import axios from 'axios';

export const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

const API = axios.create({
  baseURL: API_BASE_URL,
});

API.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

API.interceptors.response.use(
  (response) => response,
  (error) => {
    const statusCode = error.response?.status;
    const requestUrl = String(error.config?.url || '');
    if (statusCode === 401 && !requestUrl.includes('/api/auth/login')) {
      localStorage.removeItem('token');
      localStorage.removeItem('role');
      window.dispatchEvent(new Event('auth-expired'));
    }
    return Promise.reject(error);
  }
);

export const resolveApiPath = (urlOrPath) => {
  if (!urlOrPath) return '';
  if (/^https?:\/\//i.test(urlOrPath)) return urlOrPath;
  return urlOrPath.startsWith('/') ? urlOrPath : `/${urlOrPath}`;
};

export const downloadAuthFile = async (urlOrPath, filename) => {
  const path = resolveApiPath(urlOrPath);
  const sep = path.includes('?') ? '&' : '?';
  const res = await API.get(`${path}${sep}_ts=${Date.now()}`, { responseType: 'blob' });
  const blobUrl = window.URL.createObjectURL(res.data);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename || 'document.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1000);
};

export const openAuthFile = async (urlOrPath) => {
  const previewWindow = window.open('about:blank', '_blank');
  try {
    const res = await API.get(resolveApiPath(urlOrPath), { responseType: 'blob' });
    const blobUrl = window.URL.createObjectURL(res.data);
    if (previewWindow) {
      previewWindow.location.href = blobUrl;
    } else {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
    }
    window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
  } catch (err) {
    if (previewWindow) previewWindow.close();
    throw err;
  }
};

export default API;
