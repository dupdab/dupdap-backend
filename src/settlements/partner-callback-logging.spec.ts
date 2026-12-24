import { createHmac } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { partnerCallbackLogFields, redactSecrets, REDACTED } from './partner-callback-logging';
import { SettlementsService } from './settlements.service';

const SECRET = 'partner-webhook-secret';

describe('Partner callback logging (#1212)', () => {
  it('keeps only settlementId, status and partnerRef', () => {
    expect(
      partnerCallbackLogFields({
        reference: 'settlement-1',
        status: 'success',
        partnerReference: 'PRT-9',
        secret: 'shh',
        signature: 'abc',
        bankAccount: '0123456789',
      }),
    ).toEqual({ settlementId: 'settlement-1', status: 'success', partnerRef: 'PRT-9' });
  });

  it('redacts any field named secret, signature, token or key, at any depth', () => {
    expect(
      redactSecrets({
        ok: 1,
        signature: 'sig',
        nested: { apiKey: 'k', accessToken: 't', clientSecret: 's', note: 'fine' },
        list: [{ key: 'x' }],
      }),
    ).toEqual({
      ok: 1,
      signature: REDACTED,
      nested: { apiKey: REDACTED, accessToken: REDACTED, clientSecret: REDACTED, note: 'fine' },
      list: [{ key: REDACTED }],
    });
  });

  it('handlePartnerCallback logs only safe fields, never secrets from the body', async () => {
    const settlementsRepo = { findOne: jest.fn().mockResolvedValue(null), save: jest.fn() };
    const service = new SettlementsService(
      settlementsRepo as any,
      {} as any,
      undefined,
      {} as any,
      new ConfigService({ PARTNER_WEBHOOK_SECRET: SECRET }),
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const logger = (service as any).logger;
    const logSpy = jest.spyOn(logger, 'log').mockImplementation(() => undefined);
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const payload = {
      reference: 'settlement-1',
      status: 'success' as const,
      partnerRef: 'PRT-9',
      secret: 'super-secret-value',
      signature: 'sig-value',
      token: 'token-value',
      key: 'key-value',
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = createHmac('sha256', SECRET).update(rawBody).digest('hex');

    await service.handlePartnerCallback(payload, signature, rawBody);

    const logged = JSON.stringify([...logSpy.mock.calls, ...warnSpy.mock.calls]);
    expect(logSpy).toHaveBeenCalledWith('Partner callback received', {
      settlementId: 'settlement-1',
      status: 'success',
      partnerRef: 'PRT-9',
    });
    for (const secretValue of ['super-secret-value', 'sig-value', 'token-value', 'key-value', signature]) {
      expect(logged).not.toContain(secretValue);
    }
  });
});
