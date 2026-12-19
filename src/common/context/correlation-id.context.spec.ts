import { CorrelationIdContext } from './correlation-id.context';

describe('CorrelationIdContext', () => {
  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('preserves an existing X-Correlation-ID header', () => {
    const existingId = 'existing-correlation-id-123';
    const context = CorrelationIdContext.fromHeaders({ 'x-correlation-id': existingId });

    expect(context.correlationId).toBe(existingId);
  });

  it('generates a new UUID when the X-Correlation-ID header is missing', () => {
    const context = CorrelationIdContext.fromHeaders({});

    expect(context.correlationId).toMatch(UUID_REGEX);
  });

  it('generates a different UUID for each request without a header', () => {
    const first = CorrelationIdContext.fromHeaders({});
    const second = CorrelationIdContext.fromHeaders({});

    expect(first.correlationId).not.toBe(second.correlationId);
  });

  it('includes the correlation ID in log output', () => {
    const existingId = 'log-correlation-id-456';
    const context = CorrelationIdContext.fromHeaders({ 'x-correlation-id': existingId });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    context.log('request received');

    expect(logSpy).toHaveBeenCalled();
    const loggedOutput = logSpy.mock.calls.map((args) => args.join(' ')).join('\n');
    expect(loggedOutput).toContain(existingId);
  });
});
