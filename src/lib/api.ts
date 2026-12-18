export class ApiError extends Error {
  status: number;
  details?: any;
  constructor(message: string, status: number, details?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  formData?: FormData;
};

export async function api<T = any>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { 'X-Requested-With': 'collectif-app' };
  let body: BodyInit | undefined;
  if (options.formData) {
    body = options.formData;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError('Impossible de joindre le serveur. Vérifiez votre connexion.', 0);
  }
  const contentType = res.headers.get('content-type') ?? '';
  let data: any = null;
  if (res.status !== 204) {
    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => null);
    } else {
      data = await res.text().catch(() => '');
    }
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      window.dispatchEvent(new Event('app:unauthorized'));
    }
    const message =
      (data && typeof data === 'object' && typeof data.error === 'string' && data.error) ||
      (res.status === 401
        ? 'Session expirée. Reconnectez-vous.'
        : res.status === 403
          ? 'Accès refusé.'
          : res.status === 404
            ? 'Élément introuvable.'
            : 'Une erreur est survenue.');
    throw new ApiError(message, res.status, data && typeof data === 'object' ? data.details : undefined);
  }
  return data as T;
}

export const apiGet = <T = any>(path: string) => api<T>(path);
export const apiPost = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const apiPatch = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'PATCH', body: body ?? {} });
export const apiDelete = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });
export const apiUpload = <T = any>(path: string, formData: FormData, method: 'POST' | 'PATCH' = 'POST') =>
  api<T>(path, { method, formData });

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Une erreur inattendue est survenue.';
}

export function fieldError(error: unknown, field: string): string | undefined {
  if (error instanceof ApiError && error.details && typeof error.details === 'object') {
    const value = (error.details as Record<string, unknown>)[field];
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  }
  return undefined;
}
