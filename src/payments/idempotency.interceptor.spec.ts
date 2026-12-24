import { of } from 'rxjs';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { CacheService } from '../cache/cache.service';

describe('IdempotencyInterceptor', () => {
  let interceptor: IdempotencyInterceptor;
  let cacheService: Partial<CacheService>;

  const buildContext = (requestId?: string, merchantId?: string) => {
    const response = { statusCode: 201 };
    const request = {
      method: 'POST',
      url: '/payments',
      body: {},
      headers: requestId ? { 'x-request-id': requestId } : {},
      user: merchantId ? { merchantId } : undefined,
    };
    return {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as any;
  };

  beforeEach(() => {
    cacheService = {
      get: jest.fn().mockResolvedValue(undefined),
      set: jest.fn().mockResolvedValue(undefined),
    };
    interceptor = new IdempotencyInterceptor(cacheService as CacheService);
  });

  it('stores a request response for five minutes under its merchant-scoped request ID', async () => {
    const context = buildContext('key-123', 'merchant-1');
    const next = { handle: () => of({ ok: true }) };

    const result$ = await interceptor.intercept(context, next as any);
    await new Promise<void>((resolve) => result$.subscribe({ complete: () => resolve(), next: () => resolve() }));

    expect(cacheService.set).toHaveBeenCalledWith(
      'idempotency:merchant-1:key-123',
      expect.objectContaining({ hash: expect.any(String), status: 201, body: { ok: true } }),
      { ttlSeconds: 300 },
    );
  });

  it('keeps the same key from two merchants independent', async () => {
    const store = new Map<string, any>();
    cacheService = {
      get: jest.fn(async (key: string) => store.get(key)),
      set: jest.fn(async (key: string, value: any) => {
        store.set(key, value);
      }),
    };
    interceptor = new IdempotencyInterceptor(cacheService as CacheService);

    const run = async (merchantId: string, body: any) => {
      const context = buildContext('shared-key', merchantId);
      const next = { handle: () => of(body) };
      const result$ = await interceptor.intercept(context, next as any);
      await new Promise<void>((resolve) => result$.subscribe({ complete: () => resolve(), next: () => resolve() }));
    };

    await run('merchant-1', { ok: 'one' });
    await run('merchant-2', { ok: 'two' });

    expect(store.get('idempotency:merchant-1:shared-key').body).toEqual({ ok: 'one' });
    expect(store.get('idempotency:merchant-2:shared-key').body).toEqual({ ok: 'two' });
  });

  it('skips caching when no request ID is present', async () => {
    const context = buildContext();
    const next = { handle: jest.fn().mockReturnValue(of({ ok: true })) };

    await interceptor.intercept(context, next as any);

    expect(next.handle).toHaveBeenCalled();
    expect(cacheService.set).not.toHaveBeenCalled();
  });
});
