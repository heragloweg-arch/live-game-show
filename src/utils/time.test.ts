import { describe, expect, it } from 'vitest';
import { anchorServerClock, estimateServerTime } from './time';

describe('server clock estimation', () => {
  it('advances server time from a monotonic clock anchor', () => {
    const anchor = anchorServerClock('2026-12-08T20:00:00.000Z', 12_500);
    expect(estimateServerTime(anchor, 13_250)).toBe(Date.parse('2026-12-08T20:00:00.750Z'));
  });

  it('does not move server time backwards if a stale monotonic sample is supplied', () => {
    const anchor = anchorServerClock('2026-12-08T20:00:00.000Z', 12_500);
    expect(estimateServerTime(anchor, 12_000)).toBe(Date.parse('2026-12-08T20:00:00.000Z'));
  });
});
