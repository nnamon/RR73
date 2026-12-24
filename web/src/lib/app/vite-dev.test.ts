import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';

// The build bundles the guide, the changelog and the notices one way and the dev server another:
// on a request it resolves each file a module watches as an import, and answers 500 when one is a
// directory.
describe('the dev server', () => {
  let server: ViteDevServer;
  let base = '';

  beforeAll(async () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    server = await createServer({
      root,
      configFile: `${root}vite.config.ts`,
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 7391, strictPort: false },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    await server.listen();
    base = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it.each([
    ['virtual:guide', 'Guide.svelte', '# Operate'],
    ['virtual:changelog', 'VersionHistory.svelte', '# Changelog'],
    ['virtual:notices', 'Credits.svelte', '# Third-party notices'],
  ])('serves %s to %s', async (id, view, text) => {
    expect((await fetch(`${base}/src/views/${view}`)).status).toBe(200);
    const r = await fetch(`${base}/@id/__x00__${id}`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain(text);
  });
});
