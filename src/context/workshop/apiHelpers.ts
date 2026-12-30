import type { BootstrapPayload } from './types';

export function isBootstrapPayload(value: unknown): value is BootstrapPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    'user' in value &&
    'data' in value &&
    typeof value.user === 'object' &&
    value.user !== null &&
    typeof value.data === 'object' &&
    value.data !== null
  );
}

export async function parseApiError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string' && body.error.trim()) {
      return body.error;
    }
  } catch {
    // ignore non-json error body
  }
  if (res.status === 401) return 'انتهت جلسة الدخول. يرجى إعادة تسجيل الدخول.';
  if (res.status === 403) return 'ليس لديك صلاحية تنفيذ هذا الإجراء.';
  if (res.status === 429) return 'تم تجاوز عدد الطلبات المسموح به. يرجى الانتظار قليلاً.';
  return 'حدث خطأ أثناء الاتصال بالخادم. يرجى المحاولة مرة أخرى.';
}
