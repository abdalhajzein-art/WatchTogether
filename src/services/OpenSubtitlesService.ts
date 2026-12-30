/**
 * Official OpenSubtitles REST API v1 client (zero extra dependencies).
 *
 * Uses `EXPO_PUBLIC_OPENSUBTITLES_API_KEY` via `OPENSUBTITLES_CONFIG`.
 * Returns direct SRT tracks keyed by `opensubtitles://file/<file_id>` so
 * `WyzieService.fetchSubtitleText` exchanges the `file_id` for a fresh
 * signed `.srt` download link only when the user actually selects a track
 * (preserving the account's daily download quota).
 */
import { OPENSUBTITLES_CONFIG } from '@/src/config/env';
import { matchesEpisodeRelease } from '@/src/utils/subtitles';
import type { WyzieSubtitle } from '@/src/services/WyzieService';

export const OPENSUBTITLES_SCHEME = 'opensubtitles://file/';

interface OpenSubtitlesFile {
  file_id?: number;
  file_name?: string;
}

interface OpenSubtitlesAttributes {
  language?: string;
  release?: string;
  hearing_impaired?: boolean;
  from_trusted?: boolean;
  fps?: number;
  download_count?: number;
  files?: OpenSubtitlesFile[];
}

interface OpenSubtitlesItem {
  id?: string;
  attributes?: OpenSubtitlesAttributes;
}

interface SearchParams {
  tmdbId: number;
  season?: number;
  episode?: number;
  languages?: string[];
}

const HEADERS = (): Record<string, string> => ({
  Accept: 'application/json',
  'Content-Type': 'application/json',
  'Api-Key': OPENSUBTITLES_CONFIG.API_KEY,
  'User-Agent': 'WatchTogether 1.0.25',
});

class OpenSubtitlesServiceImpl {
  get enabled(): boolean {
    return Boolean(OPENSUBTITLES_CONFIG.API_KEY);
  }

  async searchSubtitles({
    tmdbId,
    season,
    episode,
    languages,
  }: SearchParams): Promise<WyzieSubtitle[]> {
    if (!this.enabled || !Number.isFinite(tmdbId) || tmdbId <= 0) return [];

    const isTv = season != null && episode != null;
    // All languages when the caller passes none — the caller normally
    // passes [default, 'ar', 'en'] so the user's preferred language rides
    // the official lane too, not just Arabic/English.
    const langs =
      languages && languages.length > 0 ? languages : ['ar', 'en'];
    const url = new URL(`${OPENSUBTITLES_CONFIG.BASE_URL}/subtitles`);
    url.searchParams.set('tmdb_id', String(tmdbId));
    url.searchParams.set('type', isTv ? 'episode' : 'movie');
    if (isTv) {
      url.searchParams.set('season_number', String(season));
      url.searchParams.set('episode_number', String(episode));
    }
    if (langs.length > 0) {
      url.searchParams.set('languages', langs.join(','));
    }
    url.searchParams.set('order_by', 'from_trusted');
    url.searchParams.set('order_direction', 'desc');

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      OPENSUBTITLES_CONFIG.TIMEOUT,
    );

    try {
      const response = await fetch(url.toString(), {
        headers: HEADERS(),
        signal: controller.signal,
      });
      if (!response.ok) return [];
      const payload = (await response.json()) as { data?: OpenSubtitlesItem[] };
      const items = Array.isArray(payload?.data) ? payload.data : [];
      const langName = (code: string): string => {
        const lc = code.toLowerCase();
        if (lc === 'ar') return 'العربية';
        if (lc === 'en') return 'English';
        if (lc === 'fr') return 'Français';
        if (lc === 'es') return 'Español';
        if (lc === 'de') return 'Deutsch';
        if (lc === 'tr') return 'Türkçe';
        return code.toUpperCase();
      };
      // PER-EPISODE HONESTY: OpenSubtitles occasionally answers a TV
      // query with show-level features or season packs ("…S01.COMPLETE").
      // A marker that disagrees with the requested episode excludes the
      // track, and an UNMARKED TV release name is excluded too — virtually
      // every real OS episode release carries SxxEyy, so an unmarked one
      // here is a pack/leak, not this episode.
      const matchesEpisode = (rawName: string | undefined): boolean =>
        matchesEpisodeRelease(rawName, season, episode, false);
      return items.flatMap((item, index) => {
        const attr = item?.attributes;
        const firstFile = attr?.files?.[0];
        const fileId = firstFile?.file_id;
        if (!fileId || !attr?.language) return [];
        const fileName = attr.release || firstFile?.file_name || undefined;
        if (!matchesEpisode(fileName)) return [];
        const meta = (fileName ?? '').toLowerCase();
        const tag = /web-?dl|webrip|amzn|nf|netflix|dsnp|hulu|atvp/.test(meta)
          ? 'WEB'
          : /bluray|bdrip|brrip/.test(meta)
            ? 'BluRay'
            : /hdtv|pdtv/.test(meta)
              ? 'HDTV'
              : '';
        const fpsHint =
          typeof attr.fps === 'number' && Math.abs(attr.fps - 25) < 0.2
            ? ' · 25fps'
            : '';
        const hiHint = attr.hearing_impaired ? ' (CC)' : '';
        const trustHint = attr.from_trusted ? ' ★' : '';
        const display = `${langName(attr.language)}${tag ? ` · ${tag}` : ''}${fpsHint}${hiHint}${trustHint}`;
        return [
          {
            id: `opensub:${attr.language}:${fileId}:${index}`,
            url: `${OPENSUBTITLES_SCHEME}${fileId}`,
            format: 'srt',
            encoding: 'UTF-8',
            display,
            language: attr.language.toLowerCase(),
            isHearingImpaired: Boolean(attr.hearing_impaired),
            isTrusted: Boolean(attr.from_trusted),
            fileName,
            source: 'opensubtitles',
          } satisfies WyzieSubtitle,
        ];
      });
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  /** Exchanges an `opensubtitles://file/<id>` URI for a direct SRT download URL. */
  async resolveDownloadUrl(uri: string): Promise<string | null> {
    if (!this.enabled || !uri.startsWith(OPENSUBTITLES_SCHEME)) return null;
    const rawId = uri.slice(OPENSUBTITLES_SCHEME.length).trim();
    const fileId = Number(rawId);
    if (!Number.isFinite(fileId) || fileId <= 0) return null;

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      OPENSUBTITLES_CONFIG.TIMEOUT,
    );

    try {
      const response = await fetch(`${OPENSUBTITLES_CONFIG.BASE_URL}/download`, {
        method: 'POST',
        headers: HEADERS(),
        body: JSON.stringify({ file_id: fileId }),
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { link?: string };
      return typeof data?.link === 'string' && /^https?:\/\//i.test(data.link)
        ? data.link
        : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const OpenSubtitlesService = new OpenSubtitlesServiceImpl();
