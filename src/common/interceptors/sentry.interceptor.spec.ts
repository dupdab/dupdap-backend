import { of } from 'rxjs';
import * as Sentry from '@sentry/nestjs';
import { SentryInterceptor } from './sentry.interceptor';
import { runWithCorrelationId } from '../correlation-id.context';

describe('SentryInterceptor correlation id', () => {
  it('sets correlationId and merchantId on the Sentry scope', () => {
    const scope = { setTag: jest.fn(), setExtra: jest.fn(), setUser: jest.fn() };
    jest.spyOn(Sentry, 'getIsolationScope').mockReturnValue(scope as never);
    jest.spyOn(Sentry, 'withScope').mockImplementation(((cb: (s: unknown) => void) => cb(scope)) as never);

    const ctx = {
      switchToHttp: () => ({ getRequest: () => ({ user: { merchantId: 'm-1' } }) }),
      getClass: () => ({ name: 'C' }),
      getHandler: () => ({ name: 'h' }),
    };

    runWithCorrelationId('corr-123', () => {
      new SentryInterceptor().intercept(ctx as never, { handle: () => of(1) });
    });

    expect(scope.setTag).toHaveBeenCalledWith('correlationId', 'corr-123');
    expect(scope.setExtra).toHaveBeenCalledWith('correlationId', 'corr-123');
    expect(scope.setTag).toHaveBeenCalledWith('merchantId', 'm-1');
  });
});
