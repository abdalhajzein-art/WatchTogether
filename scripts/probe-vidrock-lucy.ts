/**
 * Live probe: Vidrock's real API answer for Lucy (tmdb 240832).
 * Mirrors src/providers/english/vidrock.ts exactly (same headers, same
 * decrypt, same peek) so what we see here is what the app sees.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { bytesToUtf8, hexToBytes } from '@noble/ciphers/utils.js';
import { installCurlFetch } from './helpers/curlFetch';

installCurlFetch();

const MAIN_URL = 'https://vidrock.net';
const STREAM_KEY = hexToBytes(
  '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f',
);

const base64ToBytes = (payload: string, urlSafe = false): Uint8Array => {
  const normalized = urlSafe
    ? payload.replace(/-/g, '+').replace(/_/g, '/')
    : payload;
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = Buffer.from(padded, 'base64');
  return new Uint8Array(binary);
};

const decryptVidrockUrl = (payload: string): string | null => {
  try {
    const packed = base64ToBytes(payload, true);
    if (packed.length < 28) return null;
    const nonce = packed.subarray(0, 12);
    const ciphertextAndTag = packed.subarray(12);
    const url = bytesToUtf8(gcm(STREAM_KEY, nonce).decrypt(ciphertextAndTag)).trim();
    return /^https?:\/\//i.test(url) ? url : null;
  } catch {
    return null;
  }
};

const httpGet = async (url: string, headers: Record<string, string>) => {
  const res = await fetch(url, { headers });
  return { ok: res.ok, status: res.status, text: await res.text() };
};

const parseMaster = (text: string): number[] => {
  if (!text.startsWith('#EXTM3U')) return [];
  if (!text.includes('#EXT-X-STREAM-INF')) return [];
  const heights: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const m = /RESOLUTION=\d+x(\d+)/i.exec(line);
    if (m) heights.push(Number(m[1]));
  }
  return [...new Set(heights)].sort((a, b) => b - a);
};

const main = async () => {
  const apiUrl = `${MAIN_URL}/api/movie/240832`;
  const res = await httpGet(apiUrl, {
    Accept: 'application/json',
    Referer: `${MAIN_URL}/`,
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36',
  });
  console.log('API', res.status, 'ok=', res.ok);
  if (!res.ok) {
    console.log('BODY:', res.text.slice(0, 200));
    return;
  }
  const body = JSON.parse(res.text);
  const entries = Object.entries(body);
  console.log('entries:', entries.map(([n, d]: any) => `${n}[${d?.language ?? '?'}]`).join(', '));

  for (const [name, data]: any of entries) {
    const packed = typeof data?.url === 'string' ? data.url.trim() : '';
    if (!packed) { console.log(name, '-> no url'); continue; }
    const url = decryptVidrockUrl(packed);
    if (!url) { console.log(name, '-> decrypt FAILED'); continue; }
    const isHls = /\.m3u8(\?|#|$)/i.test(url);
    console.log(name, '->', url.slice(0, 90), isHls ? '[HLS]' : '[MP4]');
    if (!isHls) continue;
    const peek = await httpGet(url, {
      Referer: `${MAIN_URL}/`,
      Origin: MAIN_URL,
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36',
    });
    if (!peek.ok) { console.log('   peek', peek.status, peek.text.slice(0, 80)); continue; }
    const heights = parseMaster(peek.text);
    console.log('   ladder:', heights.length ? heights.join('/') : 'MEDIA (single) or none');
  }
};

main().catch((e) => console.error('FATAL', e));
