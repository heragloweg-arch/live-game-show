type ErrorLike = {
  message?: unknown;
  code?: unknown;
  status?: unknown;
};

const CODE_MESSAGES: Record<string, string> = {
  ROUND_ADVANCE_UNAVAILABLE: 'تعذر تثبيت انتقال الجولة. أعد المحاولة.',
  ROUND_NOT_READY: 'بانتظار اكتمال الجولة. أعد المحاولة بعد لحظات.',
  RATE_LIMITED: 'تم تجاوز المحاولات مؤقتًا. حاول بعد قليل.',
  UNAUTHORIZED: 'انتهت الجلسة. سجّل الدخول ثم أعد المحاولة.',
  FORBIDDEN: 'لا تملك صلاحية تنفيذ هذا الإجراء.',
  NOT_FOUND: 'العنصر المطلوب غير موجود أو انتهت صلاحيته.',
  NETWORK_ERROR: 'تعذر الاتصال بالخادم. تحقق من الإنترنت وأعد المحاولة.',
};

function readError(error: unknown): ErrorLike {
  if (error && typeof error === 'object') return error as ErrorLike;
  return {};
}

export function toUserFacingError(error: unknown, fallback = 'تعذر إكمال الطلب. أعد المحاولة.') {
  const value = readError(error);
  const code = typeof value.code === 'string' ? value.code : '';
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];

  const status = typeof value.status === 'number' ? value.status : 0;
  if (status === 401) return CODE_MESSAGES.UNAUTHORIZED;
  if (status === 403) return CODE_MESSAGES.FORBIDDEN;
  if (status === 404) return CODE_MESSAGES.NOT_FOUND;
  if (status === 429) return CODE_MESSAGES.RATE_LIMITED;
  if (status >= 500) return 'الخادم مشغول مؤقتًا. أعد المحاولة بعد قليل.';

  const message = typeof value.message === 'string' ? value.message : '';
  if (/failed to fetch|network|fetch failed|load failed|offline/i.test(message)) {
    return CODE_MESSAGES.NETWORK_ERROR;
  }
  if (/invalid login credentials/i.test(message)) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  if (/email not confirmed/i.test(message)) return 'أكد بريدك الإلكتروني أولًا ثم حاول تسجيل الدخول.';
  return message && !/^(error|unknown error)$/i.test(message) ? message : fallback;
}
