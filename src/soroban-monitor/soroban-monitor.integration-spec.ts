import { SorobanMonitor } from './soroban-monitor';

describe('SorobanMonitor integration', () => {
  const runId = Date.now();
  const paymentId = `test-payment-${runId}`;
  const createdLedgerKeys: string[] = [];

  afterAll(async () => {
    for (const key of createdLedgerKeys) {
      try {
        await SorobanMonitor.cleanupLedgerEntry(key);
      } catch {
        // Best-effort cleanup; ignore entries already removed.
      }
    }
    createdLedgerKeys.length = 0;
  });

  it('monitors a newly created payment', async () => {
    const ledgerKey = await SorobanMonitor.createTestLedgerEntry(paymentId);
    createdLedgerKeys.push(ledgerKey);

    const result = await SorobanMonitor.monitorPayment(paymentId);
    expect(result).toBeDefined();
    expect(result.paymentId).toBe(paymentId);
  });
});
