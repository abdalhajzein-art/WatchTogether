/**
 * Node's undici fetch is TLS-fingerprinted by some Cloudflare fronts
 * (vidrock.net among them) while curl passes — a sandbox-only artifact;
 * the device's OkHttp stack passes fine. Diag scripts swap global fetch
 * for this curl-backed implementation so live E2E runs see the same
 * responses the real app sees.
 */
import { execFileSync } from 'node:child_process';

export interface CurlFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
  headers: { forEach: (cb: (v: string, k: string) => void) => void };
}

export const installCurlFetch = (): void => {
  const fetchViaCurl = async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<CurlFetchResponse> => {
    const args = ['-s', '--max-time', '25', '-X', init.method ?? 'GET'];
    for (const [k, v] of Object.entries(init.headers ?? {})) {
      args.push('-H', `${k}: ${v}`);
    }
    if (init.body) args.push('--data-binary', init.body);
    args.push('-w', '\n__W2G_STATUS__%{http_code}', url);
    let raw: string;
    try {
      raw = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 30_000 });
    } catch (e) {
      // curl failed hard (network down): surface as a 0-status response.
      return {
        ok: false, status: 0, statusText: 'curl-error',
        text: async () => String(e),
        json: async () => ({}),
        headers: { forEach: () => {} },
      };
    }
    const marker = raw.lastIndexOf('__W2G_STATUS__');
    const body = raw.slice(0, marker).replace(/\n$/, '');
    const status = Number(raw.slice(marker + '__W2G_STATUS__'.length).trim()) || 0;
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: String(status),
      text: async () => body,
      json: async () => JSON.parse(body),
      headers: {
        forEach: () => {
          /* header map unused by diag consumers */
        },
      },
    };
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : String((url as Request).url);
    return fetchViaCurl(urlStr, {
      ...(init?.method ? { method: init.method as string } : {}),
      ...((init?.headers as Record<string, string>) ? { headers: init!.headers as Record<string, string> } : {}),
      ...(init?.body && typeof init.body === 'string' ? { body: init.body } : {}),
    }) as unknown as Promise<Response>;
  }) as typeof fetch;
  void origFetch;
};
