import { Injectable, Logger } from '@nestjs/common';
import { CacheService } from '../cache/cache.service';
import { StellarService } from '../stellar/stellar.service';

export const RATE_CACHE_KEY = 'rate:xlm:usd';
export const RATE_FALLBACK_KEY = 'rate:xlm:usd:fallback';
export const RATE_TTL_SECONDS = 30;
export const RATE_FALLBACK_TTL_SECONDS = 24 * 60 * 60;

@Injectable()
export class RatesService {
  private readonly logger = new Logger(RatesService.name);

  constructor(
    private readonly cache: CacheService,
    private readonly stellar: StellarService,
  ) {}

  async getXlmUsdRate(): Promise<number> {
    try {
      const { value, cacheHit } = await this.cache.getOrSet<number>(
        RATE_CACHE_KEY,
        () => this.stellar.getXlmUsdRate(),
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
    const rate = await this.stellar.getXlmUsdRate();
    await this.cache.set(RATE_CACHE_KEY, rate, { ttlSeconds: RATE_TTL_SECONDS });
    await this.cache.set(RATE_FALLBACK_KEY, rate, {
      ttlSeconds: RATE_FALLBACK_TTL_SECONDS,
    });
    this.logger.debug(`XLM/USD rate refreshed: ${rate}`);
    return rate;
  }
}
