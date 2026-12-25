export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (timestamps.length === 0) {
      this.hits.delete(key);
      return { allowed: true, retryAfterSec: 0 };
    }
    this.hits.set(key, timestamps);
    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - now);
      return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  record(key: string, now = Date.now()): void {
    const cutoff = now - this.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    timestamps.push(now);
    this.hits.set(key, timestamps);

    if (this.hits.size > 10_000) {
      for (const [k, list] of this.hits.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.hits.delete(k);
        }
      }
    }
  }

  clear(key: string): void {
    this.hits.delete(key);
  }

  checkAndRecord(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const res = this.check(key, now);
    if (!res.allowed) return res;
    this.record(key, now);
    return { allowed: true, retryAfterSec: 0 };
  }
}
