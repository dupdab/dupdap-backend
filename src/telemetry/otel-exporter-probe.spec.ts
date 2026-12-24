import * as net from 'node:net';
import { getOtelExporterStatus, probeOtelExporter } from './otel-exporter-probe';

describe('probeOtelExporter', () => {
  it('reports disabled when no endpoint is configured', async () => {
    expect((await probeOtelExporter(null)).state).toBe('disabled');
  });

  it('reports unreachable without throwing when nothing listens', async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    await new Promise<void>((r) => server.close(() => r()));

    const result = await probeOtelExporter(`http://127.0.0.1:${port}/v1/traces`, 500);
    expect(result.state).toBe('unreachable');
    expect(getOtelExporterStatus().error).toBeDefined();
  });

  it('reports reachable when the endpoint accepts connections', async () => {
    const server = net.createServer((s) => s.destroy());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;

    const result = await probeOtelExporter(`http://127.0.0.1:${port}/v1/traces`, 500);
    await new Promise<void>((r) => server.close(() => r()));
    expect(result.state).toBe('reachable');
  });
});
