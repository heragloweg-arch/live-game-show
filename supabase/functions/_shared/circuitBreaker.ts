type CircuitState = {
  failures: number;
  openedAt: number | null;
  lastError?: string;
};

const circuits = new Map<string, CircuitState>();

export class CircuitOpenError extends Error {
  constructor(public readonly circuit: string, public readonly retryAfterMs: number) {
    super(`CIRCUIT_OPEN:${circuit}`);
    this.name = 'CircuitOpenError';
  }
}

export async function withCircuitBreaker<T>(
  circuit: string,
  operation: () => Promise<T>,
  options: { failureThreshold?: number; cooldownMs?: number } = {},
): Promise<T> {
  const failureThreshold = options.failureThreshold ?? 3;
  const cooldownMs = options.cooldownMs ?? 30_000;
  const state = circuits.get(circuit) ?? { failures: 0, openedAt: null };
  if (state.openedAt !== null) {
    const elapsed = Date.now() - state.openedAt;
    if (elapsed < cooldownMs) throw new CircuitOpenError(circuit, cooldownMs - elapsed);
    state.openedAt = null;
    circuits.set(circuit, state);
  }

  try {
    const result = await operation();
    circuits.delete(circuit);
    return result;
  } catch (error) {
    state.failures += 1;
    state.lastError = error instanceof Error ? error.message : String(error);
    if (state.failures >= failureThreshold) state.openedAt = Date.now();
    circuits.set(circuit, state);
    throw error;
  }
}
