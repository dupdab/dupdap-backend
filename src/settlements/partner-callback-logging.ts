/** Field names whose values must never reach logs (#1212). */
const SECRET_KEY_RE = /secret|signature|token|key/i;

export const REDACTED = '[REDACTED]';

/** Deep-copies a value, replacing any field named like secret/signature/token/key. */
export function redactSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item)) as unknown as T;
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY_RE.test(key) ? REDACTED : redactSecrets(inner);
    }
    return out as T;
  }
  return value;
}

/**
 * The only fields of a partner callback that are logged: the settlement id
 * (the callback `reference`), the reported status and the partner's own
 * reference. Never the raw body (#1212).
 */
export function partnerCallbackLogFields(payload: unknown): {
  settlementId: string | null;
  status: string | null;
  partnerRef: string | null;
} {
  const body = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);
  return {
    settlementId: str(body.reference ?? body.settlementId),
    status: str(body.status),
    partnerRef: str(body.partnerRef ?? body.partnerReference ?? body.transferId),
  };
}
