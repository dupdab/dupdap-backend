import { CorrelationIdMiddleware } from './correlation-id.middleware';
import { correlationIdStorage } from './correlation-id.context';

describe('CorrelationIdMiddleware', () => {
  let middleware: CorrelationIdMiddleware;
  let next: jest.Mock;

  beforeEach(() => {
    middleware = new CorrelationIdMiddleware();
    next = jest.fn();
  });

  const runMiddleware = (headers: Record<string, string> = {}) => {
    const req: any = { headers };
    const res: any = {
      setHeader: jest.fn(),
      on: jest.fn(),
    };
    middleware.use(req, res, next);
    return { req, res };
  };

  it('preserves an existing X-Correlation-ID header', () => {
    const existingId = 'existing-correlation-id-123';
    const { req, res } = runMiddleware({ 'x-correlation-id': existingId });

    expect(next).toHaveBeenCalled();
    expect(req.correlationId).toBe(existingId);
    expect(res.setHeader).toHaveBeenCalledWith('X-Correlation-ID', existingId);
  });

  it('generates a new UUID when the X-Correlation-ID header is missing', () => {
    const { req, res } = runMiddleware();

    expect(next).toHaveBeenCalled();
    expect(req.correlationId).toBeDefined();
    expect(req.correlationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(res.setHeader).toHaveBeenCalledWith('X-Correlation-ID', req.correlationId);
  });

  it('makes the correlation ID available in the request context for logging', () => {
    const existingId = 'log-correlation-id-456';
    let capturedId: string | undefined;

    next.mockImplementation(() => {
      capturedId = correlationIdStorage.getStore();
    });

    runMiddleware({ 'x-correlation-id': existingId });

    expect(capturedId).toBe(existingId);
  });
});
