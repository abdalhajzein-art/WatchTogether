import { WYZIE_SUBS_CONFIG } from '@/src/config/env';
import { matchesEpisodeRelease } from '@/src/utils/subtitles';

export interface WyzieSubtitle {
  id: string;
  url: string;
  flagUrl?: string;
  format: string;
  encoding?: string;
  display: string;
  language: string;
  media?: string;
  isHearingImpaired?: boolean;
  isTrusted?: boolean;
  source?: string;
  fileName?: string;
}

export class WyzieError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WyzieError';
  }
}

/** Browser-like UA so Cloudflare (vdrk) does not 403 RN/okhttp fetches. */
export const SUBTITLE_FETCH_HEADERS: Record<string, string> = {
  Accept: 'text/vtt, text/plain, application/x-subrip, application/json, */*',
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36',
};

interface SearchParams {
  tmdbId: number;
  season?: number;
  episode?: number;
  language?: string;
  format?: string;
}

/** Client-side per-episode filter over a lane's track list: drops entries
 *  whose release marker disagrees with the requested TV episode. */
const isTvList = (
  list: WyzieSubtitle[],
  season?: number,
  episode?: number,
): WyzieSubtitle[] => {
  const isTv = season != null && episode != null;
  if (!isTv) return list;
  return list.filter((track) =>
    matchesEpisodeRelease(track.fileName ?? track.display, season, episode, true),
  );
};

/**
 * Wyzie Subs client using native fetch.
 * Docs: https://docs.wyzie.io/subs/usage/direct
 */
class WyzieServiceImpl {
  private readonly baseUrl = WYZIE_SUBS_CONFIG.BASE_URL;
  private readonly apiKey = WYZIE_SUBS_CONFIG.API_KEY;

  async searchSubtitles({
    tmdbId,
    season,
    episode,
    language,
    format = 'srt',
  }: SearchParams): Promise<WyzieSubtitle[]> {
    if (!this.apiKey) {
      throw new WyzieError('Missing Wyzie API key.');
    }

    const url = new URL(`${this.baseUrl}/search`);
    url.searchParams.set('id', String(tmdbId));
    url.searchParams.set('key', this.apiKey);
    // Omit `language` to receive tracks across all languages.
    if (language) {
      url.searchParams.set('language', language);
    }
    url.searchParams.set('format', format);
    if (season != null && episode != null) {
      url.searchParams.set('season', String(season));
      url.searchParams.set('episode', String(episode));
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      WYZIE_SUBS_CONFIG.TIMEOUT,
    );

    try {
      const response = await fetch(url.toString(), {
        headers: { ...SUBTITLE_FETCH_HEADERS, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new WyzieError(`Wyzie request failed (${response.status})`);
      }
      const data = (await response.json()) as WyzieSubtitle[] | WyzieSubtitle;
      const asList = Array.isArray(data)
        ? data
        : data && typeof data === 'object' && 'url' in data
          ? [data]
          : [];
      // PER-EPISODE HONESTY: Wyzie's search is season/episode-keyed, but
      // if the index ever answers a TV query with show-level entries, a
      // release marker that disagrees with the requested episode is
      // dropped before it reaches the picker. Unmarked labels (plain
      // language names) pass — the endpoint is episode-keyed.
      return isTvList(asList, season, episode);
    } catch (err) {
      if (err instanceof WyzieError) throw err;
      throw new WyzieError('Failed to fetch subtitles.');
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchSubtitleText(url: string): Promise<string> {
    let targetUrl = url;
    if (url.startsWith('opensubtitles://file/')) {
      const { OpenSubtitlesService } = await import(
        '@/src/services/OpenSubtitlesService'
      );
      const resolved = await OpenSubtitlesService.resolveDownloadUrl(url);
      if (!resolved) {
        throw new WyzieError('Failed to resolve OpenSubtitles download link.');
      }
      targetUrl = resolved;
    }
    const response = await fetch(targetUrl, { headers: SUBTITLE_FETCH_HEADERS });
    if (!response.ok) {
      throw new WyzieError(`Failed to download subtitle (${response.status})`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (/zip|octet-stream/i.test(contentType) && !/\.(srt|vtt)(\?|$)/i.test(targetUrl)) {
      throw new WyzieError('Subtitle source returned an unsupported archive format.');
    }
    const text = await response.text();
    const trimmed = text.replace(/^\uFEFF/, '').trim();
    if (trimmed.startsWith('PK\x03\x04')) {
      throw new WyzieError('Subtitle source returned a ZIP archive instead of text cues.');
    }
    if (/^<!DOCTYPE html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
      throw new WyzieError('Subtitle download returned HTML instead of cues.');
    }
    return text;
  }
}

export const WyzieService = new WyzieServiceImpl();
