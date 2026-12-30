import { languageFromLabel } from '@/src/constants/languages';
import {
  SUBTITLE_FETCH_HEADERS,
  type WyzieSubtitle,
} from '@/src/services/WyzieService';
import { matchesEpisodeRelease } from '@/src/utils/subtitles';

/**
 * v1.0.12 — VidFast's PUBLIC OpenSubtitles proxy (no key, no limits
 * observed in the live Lucy audit: 138 tracks, 53 languages, 3 Arabic
 * releases). The page's own subtitle picker calls
 * `opensubs.vidfast.vc/search?tmdbId=…&type=movie` — the same data the
 * app's `openSubtitlesSearch` field in the RSC payload carries.
 *
 * WHY a third lane: the «الترجمات احيانا ماعم تشتغل» report — Wyzie
 * throws `Missing Wyzie API key.` (the build writes an EMPTY key, see
 * .github/actions/setup-watchtogether) and Vdrk's sub.vdrk.site is
 * Cloudflare-gated on some Arab ISP routes (the live sandbox fetch
 * answered 200 with 5 Arabic tracks for Lucy while the user's device
 * saw nothing but Wyzie's error). Two lanes, one of them dead on the
 * user's route, leave an empty picker. This lane is keyed by TMDB id
 * like the others, needs no credentials, and returns OpenSubtitles'
 * catalog in the SAME shape `WyzieSubtitle` already models.
 *
 * TV follows the proxy's own `/search` contract: season & episode ride
 * the query string exactly like the embed page sends them
 * (`tmdbId=…&type=tv&season=…&episode=…`).
 */
const BASE_URL = 'https://opensubs.vidfast.vc';
const TIMEOUT_MS = 10_000;

interface VidfastSubTrack {
  display?: string;
  language?: string;
  format?: string;
  encoding?: string;
  fileName?: string;
  url?: string;
  id?: string;
  isHearingImpaired?: boolean;
  isTrusted?: boolean;
  source?: string;
}

interface SearchParams {
  tmdbId: number;
  season?: number;
  episode?: number;
}

const isHearingImpaired = (fileName?: string): boolean =>
  !!fileName && /hi|cc|hearing/i.test(fileName);

class VidfastSubtitleServiceImpl {
  async searchSubtitles({
    tmdbId,
    season,
    episode,
  }: SearchParams): Promise<WyzieSubtitle[]> {
    if (!Number.isFinite(tmdbId) || tmdbId <= 0) return [];
    const isTv = season != null && episode != null;
    const url = new URL(`${BASE_URL}/search`);
    url.searchParams.set('tmdbId', String(tmdbId));
    url.searchParams.set('type', isTv ? 'tv' : 'movie');
    if (isTv) {
      url.searchParams.set('season', String(season));
      url.searchParams.set('episode', String(episode));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url.toString(), {
        headers: { ...SUBTITLE_FETCH_HEADERS, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) return [];
      const data = (await response.json()) as VidfastSubTrack[];
      if (!Array.isArray(data)) return [];
      return data.flatMap((raw, index) => {
        const file = typeof raw.url === 'string' ? raw.url : '';
        if (!/^https?:\/\//i.test(file)) return [];
        // PER-EPISODE HONESTY: this proxy mirrors OpenSubtitles' catalog;
        // if it ever ignores the season/episode params and answers with
        // the show's catalog, a marker that disagrees (or an unmarked TV
        // release name) is dropped before it can reach the picker.
        if (
          !matchesEpisodeRelease(
            raw.fileName ?? raw.display,
            season,
            episode,
            false,
          )
        ) {
          return [];
        }
        const language = raw.language || languageFromLabel(raw.display || '');
        if (!language) return [];
        const label = String(
          raw.display || raw.fileName || language.toUpperCase(),
        );
        return [
          {
            id: `vidfast:${language}:${raw.id ?? label}:${index}`,
            url: file,
            format: raw.format || 'srt',
            encoding: raw.encoding || 'UTF-8',
            display: label,
            language,
            isHearingImpaired:
              raw.isHearingImpaired ?? isHearingImpaired(raw.fileName),
            isTrusted: !!raw.isTrusted,
            fileName: raw.fileName,
            source: 'vidfast',
          } satisfies WyzieSubtitle,
        ];
      });
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
}

export const VidfastSubtitleService = new VidfastSubtitleServiceImpl();
