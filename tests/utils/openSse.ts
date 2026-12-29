import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ServerApp } from '../../server/src/lib/http.ts';

export async function openSse(app: ServerApp, path: string) {
  const server = await new Promise<Server>(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
  let text = '';
  let status: number | undefined;
  const client = get(url, { headers: { Accept: 'text/event-stream' } }, response => {
    status = response.statusCode;
    response.setEncoding('utf8');
    response.on('data', chunk => { text += chunk; });
    response.on('error', () => {});
  });
  client.on('error', () => {});
  const disconnect = () => client.destroy();
  const close = () => new Promise<void>(resolve => {
    disconnect();
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return { get text() { return text; }, get status() { return status; }, disconnect, close };
}
