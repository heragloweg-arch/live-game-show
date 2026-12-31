export class RequestBodyLimitError extends Error {
  constructor(message = 'REQUEST_BODY_TOO_LARGE') {
    super(message);
    this.name = 'RequestBodyLimitError';
  }
}

export class RequestBodyTimeoutError extends Error {
  constructor(message = 'REQUEST_BODY_TIMEOUT') {
    super(message);
    this.name = 'RequestBodyTimeoutError';
  }
}

/** Read a request body with a hard byte ceiling and wall-clock deadline. */
export async function readBodyLimited(req: Request, maxBytes: number, timeoutMs: number): Promise<string> {
  const declaredLength = Number(req.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new RequestBodyLimitError();
  if (!req.body) return '';

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = (async () => {
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        total += next.value.byteLength;
        if (total > maxBytes) {
          await reader.cancel('body limit exceeded');
          throw new RequestBodyLimitError();
        }
        chunks.push(next.value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return new TextDecoder().decode(merged);
    } catch (error) {
      if (error instanceof RequestBodyLimitError) throw error;
      throw new RequestBodyTimeoutError('REQUEST_BODY_READ_FAILED');
    }
  })();
  const deadline = new Promise<string>((_, reject) => {
    timer = setTimeout(async () => {
      await reader.cancel('body read timeout').catch(() => undefined);
      reject(new RequestBodyTimeoutError());
    }, timeoutMs);
  });
  try {
    return await Promise.race([read, deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function parseJsonBody<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error('INVALID_JSON_BODY');
  }
}
