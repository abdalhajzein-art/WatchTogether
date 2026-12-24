/**
 * Raw dump: what do the five embed pages ACTUALLY serve? Fetch each,
 * print status/size/title + the interesting bits (sources, jw_config,
 * packed JS, cloudflare markers).
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const PAGES: [string, string][] = [
  ['ups2up', 'https://ups2up.fun/embed-di47cm5vqeqq.html'],
  ['vidmoly', 'https://vidmoly.net/embed-5a7pt9ptqv2g.html'],
  ['voe', 'https://voe.sx/e/pyufgolbbn2l'],
  ['byse', 'https://bysezejataos.com/e/izjdbu7mcawn'],
  ['savefiles', 'https://savefiles.com/e/6z9hk40pmysh'],
];

const main = async (): Promise<void> => {
  for (const [name, url] of PAGES) {
    console.log(`\n═══ ${name}: ${url}`);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://myseed.sbs/' },
        redirect: 'follow',
      });
      const html = await res.text();
      const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '?';
      console.log(`  status=${res.status} final=${res.url.slice(0, 60)} bytes=${html.length} title="${title.slice(0, 60)}"`);
      console.log(`  cf-challenge: ${/Just a moment|cf-challenge|challenge-platform|_cf_chl/i.test(html)}`);
      console.log(`  has sources=: ${html.includes('sources:')}`);
      console.log(`  has file:     ${/\bfile\s*:/i.test(html)}`);
      console.log(`  has .m3u8:    ${html.includes('.m3u8')}`);
      console.log(`  has .mp4:     ${html.includes('.mp4')}`);
      console.log(`  packed (eval(p,a,c,k,e)): ${/eval\(function\(p,a,c,k,e/.test(html)}`);
      // any obvious media URLs
      const media = html.match(/https?:\/\/[^\s"'<>]+?\.(?:m3u8|mp4)[^\s"'<>]*/g) ?? [];
      for (const m of [...new Set(media)].slice(0, 3)) console.log(`  MEDIA?: ${m.slice(0, 110)}`);
      // script srcs (first few)
      const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]).slice(0, 5);
      for (const s of scripts) console.log(`  script: ${s.slice(0, 100)}`);
      // byse SPA hint
      if (name === 'byse') {
        const code = /\/e\/([a-z0-9]+)/i.exec(url)?.[1];
        console.log(`  byse code: ${code}`);
      }
    } catch (e) {
      console.log(`  FETCH FAILED: ${String(e).slice(0, 100)}`);
    }
  }
  process.exit(0);
};

setTimeout(() => process.exit(2), 90_000);
void main();
