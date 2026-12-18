import { Injectable, Logger } from '@nestjs/common';
import { CacheService } from '../cache/cache.service';
import { StellarService } from '../stellar/stellar.service';

export const RATE_CACHE_KEY = 'rate:xlm:usd';
export const RATE_FALLBACK_KEY = 'rate:xlm:usd:fallback';
export const RATE_TTL_SECONDS = 30;
export const RATE_FALLBACK_TTL_SECONDS = 24 * 60 * 60;

const MAX_CONSECUTIVE_401_FAILURES = 3;

@Injectable()
export class RatesService {
  private readonly logger = new Logger(RatesService.name);
  private consecutive401Failures = 0;

  constructor(
    private readonly cache: CacheService,
    private readonly stellar: StellarService,
  ) {}

  private isUnauthorizedError(err: unknown): boolean {
    const anyErr = err as { status?: number; statusCode?: number; response?: { status?: number }; message?: string };
    const status = anyErr?.status ?? anyErr?.statusCode ?? anyErr?.response?.status;
    if (status === 401) {
      return true;
    }
    const message = anyErr?.message ?? '';
    return /\b401\b/.test(message) || /unauthorized/i.test(message);
  }

  private async reloadApiKey(): Promise<void> {
    const runtimeConfig = (this.stellar as unknown as {
      runtimeConfig?: { reload?: () => Promise<void> | void };
      reloadApiKey?: () => Promise<void> | void;
    });
    if (typeof runtimeConfig.reloadApiKey === 'function') {
      await runtimeConfig.reloadApiKey();
      return;
    }
    if (typeof runtimeConfig.runtimeConfig?.reload === 'function') {
      await runtimeConfig.runtimeConfig.reload();
      return;
    }
    this.logger.warn('Unable to reload API key from RuntimeConfig: no reload hook available');
  }

  private async fetchRateWithKeyRotation(): Promise<number> {
    try {
      const rate = await this.stellar.getXlmUsdRate();
      this.consecutive401Failures = 0;
      return rate;
    } catch (err) {
      if (!this.isUnauthorizedError(err)) {
        throw err;
      }
      this.consecutive401Failures += 1;
      this.logger.warn(
        `Rate API returned 401 (consecutive failures: ${this.consecutive401Failures}); reloading API key from RuntimeConfig and retrying`,
      );
      await this.reloadApiKey();
      try {
        const rate = await this.stellar.getXlmUsdRate();
        this.consecutive401Failures = 0;
        return rate;
      } catch (retryErr) {
        if (this.isUnauthorizedError(retryErr)) {
          this.consecutive401Failures += 1;
          if (this.consecutive401Failures >= MAX_CONSECUTIVE_401_FAILURES) {
            this.logger.error(
              `Admin alert: rate API key rotation failed after ${this.consecutive401Failures} consecutive 401 failures. Manual intervention required.`,
            );
          }
        }
        throw retryErr;
      }
    }
  }

  async getXlmUsdRate(): Promise<number> {
    try {
      const { value, cacheHit } = await this.cache.getOrSet<number>(
        RATE_CACHE_KEY,
        () => this.fetchRateWithKeyRotation(),
        { ttlSeconds: RATE_TTL_SECONDS },
      );
      this.logger.debug(`XLM/USD rate ${cacheHit ? 'cache hit' : 'cache miss'}: ${value}`);
      if (!cacheHit) {
        await this.cache.set(RATE_FALLBACK_KEY, value, {
          ttlSeconds: RATE_FALLBACK_TTL_SECONDS,
        });
      }
      return value;
    } catch (err) {
      const fallback = await this.cache.get<number>(RATE_FALLBACK_KEY);
      if (fallback !== null && fallback !== undefined) {
        this.logger.warn(
          `Live XLM/USD rate unavailable (${(err as Error)?.message ?? err}); falling back to extended cache: ${fallback}`,
        );
        return fallback;
      }
      throw err;
    }
  }

  async fetchAndCache(): Promise<number> {
    const rate = await this.fetchRateWithKeyRotation();
    await this.cache.set(RATE_CACHE_KEY, rate, { ttlSeconds: RATE_TTL_SECONDS });
    await this.cache.set(RATE_FALLBACK_KEY, rate, {
      ttlSeconds: RATE_FALLBACK_TTL_SECONDS,
    });
    this.logger.debug(`XLM/USD rate refreshed: ${rate}`);
    return rate;
  }
}
