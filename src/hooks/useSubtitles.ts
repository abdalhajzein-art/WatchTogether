import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { File } from 'expo-file-system';
import { OpenSubtitlesService } from '@/src/services/OpenSubtitlesService';
import { VdrkSubtitleService } from '@/src/services/VdrkSubtitleService';
import { VidfastSubtitleService } from '@/src/services/VidfastSubtitleService';
import { WyzieService, type WyzieSubtitle } from '@/src/services/WyzieService';
import type { LocalDownloadedSubtitle } from '@/src/services/DownloadService';
import {
  findCueAt,
  parseSubtitleText,
  type SubtitleCue,
} from '@/src/utils/subtitles';
import {
  getTitleSubtitlePrefsSync,
  loadTitleSubtitlePrefs,
  saveTitleSubtitlePrefs,
} from '@/src/utils/subtitlePrefs';

export type SubtitleTrack = WyzieSubtitle | LocalDownloadedSubtitle;

interface UseSubtitlesArgs {
  tmdbId: number;
  season?: number;
  episode?: number;
  enabled?: boolean;
  /**
   * Whether to download + parse the selected track's `.srt`/`.vtt` text into
   * `cues` for `SubtitleOverlay` to render. Defaults to `true`. Callers that
   * hand the track's `url` straight to a native sidecar text track instead
   * (react-native-video's `source.textTracks`) can set this to `false` to
   * skip the extra network fetch — the track *search* above still needs to
   * run either way, since it's also how the sidecar list gets built.
   */
  loadCues?: boolean;
  /** ISO 639-1 code; auto-selects a matching track when tracks load. */
  defaultLanguage?: string;
  /**
   * When set (offline playback of a completed download), skip Wyzie entirely
   * and use these local tracks instead. Cue text is read from `localUri`.
   */
  localTracks?: LocalDownloadedSubtitle[];
  /**
   * Wyzie `format` query (default `srt`). Pass `vtt` for native sidecar mode
   * — iOS only supports WebVTT sidecars, and VTT is the most reliable MIME
   * on Android with react-native-video.
   */
  format?: 'srt' | 'vtt';
  /** Extractor sidecar tracks (Streamflix Videasy/Vidzee), shown above Wyzie. */
  extraTracks?: WyzieSubtitle[];
}

const MAX_TRACKS = 80;

const isLocalTrack = (
  track: SubtitleTrack,
): track is LocalDownloadedSubtitle => 'localUri' in track;

export const useSubtitles = ({
  tmdbId,
  season,
  episode,
  enabled = true,
  loadCues = true,
  defaultLanguage,
  localTracks,
  format = 'srt',
  extraTracks = [],
}: UseSubtitlesArgs) => {
  const [remoteTracks, setRemoteTracks] = useState<WyzieSubtitle[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingCues, setLoadingCues] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [titlePreferredLang, setTitlePreferredLang] = useState<string | null>(
    () => getTitleSubtitlePrefsSync(tmdbId)?.language ?? null,
  );
  useEffect(() => {
    let alive = true;
    const syncPref = getTitleSubtitlePrefsSync(tmdbId)?.language ?? null;
    setTitlePreferredLang(syncPref);
    if (!syncPref && tmdbId) {
      void loadTitleSubtitlePrefs(tmdbId).then((p) => {
        if (alive && p?.language) setTitlePreferredLang(p.language);
      });
    }
    return () => { alive = false; };
  }, [tmdbId]);
  const effectiveDefaultLanguage = titlePreferredLang ?? defaultLanguage;
  // Once the user has interacted (including choosing "Off"), stop auto-selecting.
  const didAutoSelectRef = useRef(false);
  // PER-EPISODE RESET: the selection (and its auto-select latch) must die
  // with the episode it was made for. Without this, a no-remount path
  // (or an index-colliding track id across episodes) silently carries the
  // previous episode's track — and its sync offset — onto the new one.
  const contentKeyRef = useRef<string | null>(null);
  const resetSelectionForContent = useCallback(
    (tmdbId: number, season?: number, episode?: number) => {
      const key = `${tmdbId}:${season ?? 'x'}:${episode ?? 'x'}`;
      if (contentKeyRef.current === key) return;
      contentKeyRef.current = key;
      setSelectedId(null);
      setCues([]);
      didAutoSelectRef.current = false;
    },
    [],
  );

  const useLocal = (localTracks?.length ?? 0) > 0;
  const tracks: SubtitleTrack[] = useLocal
    ? (localTracks as LocalDownloadedSubtitle[])
    : [...extraTracks, ...remoteTracks];

  useEffect(() => {
    if (!enabled || !tmdbId || useLocal) {
      if (useLocal) {
        setRemoteTracks([]);
        setLoading(false);
        setError(null);
      }
      return;
    }
    let cancelled = false;
    // New episode ⇒ new picker: the old selection, its cues and the
    // auto-select latch all reset BEFORE the fresh search runs, so the
    // first matching track of THIS episode is what auto-selects.
    resetSelectionForContent(tmdbId, season, episode);
    setRemoteTracks([]);
    setLoading(true);
    setError(null);
    // Fetch across ALL languages (no `language` filter). Dedup and sort so the
    // default language sits at the top of the picker.
    //
    // v1.0.12 — THREE public/keyless lanes race (the «الترجمات احيانا
    // ماعم تشتغل» report): Wyzie (throws when its key is empty — the
    // build writes one, see setup-watchtogether) and Vdrk
    // (Cloudflare-gated on some Arab ISP routes — the live sandbox fetch
    // answered 200 with 5 Arabic tracks for Lucy while the user's device
    // saw Wyzie's error and nothing else). VidFast's public
    // OpenSubtitles proxy joins now: no key, TMDB-keyed, 138 tracks /
    // 53 languages measured live on Lucy. The picker only errors when
    // EVERY lane answered nothing — a dead key lane alone is no longer
    // an error wall over the other two.
    // The official OpenSubtitles lane rides the user's preferred language
    // alongside the defaults, so a Spanish/Turkish/… default gets tracks
    // from the keyed lane too (it used to be hard-locked to ar+en).
    const openSubsLanguages = Array.from(
      new Set(
        [effectiveDefaultLanguage, defaultLanguage, 'ar', 'en'].filter(
          (c): c is string => typeof c === 'string' && c.length > 0,
        ),
      ),
    );
    Promise.allSettled([
      OpenSubtitlesService.searchSubtitles({
        tmdbId,
        season,
        episode,
        languages: openSubsLanguages,
      }),
      VidfastSubtitleService.searchSubtitles({ tmdbId, season, episode }),
      VdrkSubtitleService.searchSubtitles({ tmdbId, season, episode }),
      WyzieService.searchSubtitles({ tmdbId, season, episode, format }),
    ])
      .then(([openSubs, vidfast, vdrk, wyzie]) => {
        if (cancelled) return;
        const openSubsTracks =
          openSubs.status === 'fulfilled' ? openSubs.value : [];
        const vidfastTracks =
          vidfast.status === 'fulfilled' ? vidfast.value : [];
        const vdrkTracks = vdrk.status === 'fulfilled' ? vdrk.value : [];
        const wyzieTracks = wyzie.status === 'fulfilled' ? wyzie.value : [];
        const totalTracks =
          openSubsTracks.length +
          vidfastTracks.length +
          vdrkTracks.length +
          wyzieTracks.length;
        if (totalTracks === 0) {
          setError(
            wyzie.status === 'rejected'
              ? wyzie.reason instanceof Error
                ? wyzie.reason.message
                : 'Subtitle search failed'
              : null,
          );
          setRemoteTracks([]);
          return;
        }
        const seen = new Set<string>();
        const unique: WyzieSubtitle[] = [];
        for (const r of [...openSubsTracks, ...vidfastTracks, ...vdrkTracks, ...wyzieTracks]) {
          const key = `${r.language}-${r.display}-${r.isHearingImpaired ? 'cc' : 'n'}`;
          // Same file reached via two lanes with different display strings
          // burns a second slot of the language's cap — dedup by URL too.
          const urlKey = r.url ? `u:${r.url}` : null;
          if (seen.has(key) || (urlKey && seen.has(urlKey))) continue;
          seen.add(key);
          if (urlKey) seen.add(urlKey);
          unique.push(r);
        }
        const releaseScore = (t: WyzieSubtitle): number => {
          let score = 0;
          if (t.isTrusted) score += 40;
          if (!t.isHearingImpaired) score += 20;
          const meta = `${t.fileName ?? ''} ${t.display}`.toLowerCase();
          if (/(web-dl|webdl|webrip|amzn|nf|netflix|dsnp|disney|hulu|max|atvp)/.test(meta)) {
            score += 25;
          } else if (/(bluray|bdrip|brrip)/.test(meta)) {
            score += 15;
          } else if (/(hdtv|pdtv|25fps)/.test(meta)) {
            score -= 10;
          }
          return score;
        };
        const sortedAll = unique.sort((a, b) => {
          if (effectiveDefaultLanguage) {
            const aDefault = a.language === effectiveDefaultLanguage ? 0 : 1;
            const bDefault = b.language === effectiveDefaultLanguage ? 0 : 1;
            if (aDefault !== bDefault) return aDefault - bDefault;
          }
          const scoreDiff = releaseScore(b) - releaseScore(a);
          if (scoreDiff !== 0) return scoreDiff;
          return a.display.localeCompare(b.display);
        });
        // Cap noisy duplicate tracks per language so the picker stays scannable.
        // The global MAX cap applies AFTER the per-language pass: capping
        // during the lane-order merge let a noisy early lane crowd later
        // lanes out of the picker entirely.
        const perLangCount = new Map<string, number>();
        const sorted: WyzieSubtitle[] = [];
        for (const tr of sortedAll) {
          const lang = (tr.language || '').toLowerCase();
          const used = perLangCount.get(lang) ?? 0;
          if (used >= 5) continue;
          perLangCount.set(lang, used + 1);
          sorted.push(tr);
          if (sorted.length >= MAX_TRACKS) break;
        }
        setRemoteTracks(sorted);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    tmdbId,
    season,
    episode,
    enabled,
    defaultLanguage,
    effectiveDefaultLanguage,
    useLocal,
    format,
    resetSelectionForContent,
  ]);

  // Auto-select the first track that matches the default language (once).
  // For offline local tracks, auto-select the first (only) bundled track.
  useEffect(() => {
    if (didAutoSelectRef.current) return;
    if (!tracks.length) return;
    if (selectedId != null) return;
    if (useLocal) {
      didAutoSelectRef.current = true;
      setSelectedId(tracks[0].id);
      return;
    }
    const targetLang = effectiveDefaultLanguage || 'ar';
    const match = tracks.find((t) => t.language === targetLang);
    if (match) {
      didAutoSelectRef.current = true;
      setSelectedId(match.id);
      return;
    }
    // FALLBACK LADDER: targetLang -> 'ar' -> 'en' -> tracks[0].
    const fallback =
      tracks.find((t) => t.language === 'ar') ??
      tracks.find((t) => t.language === 'en') ??
      tracks[0];
    if (fallback) {
      didAutoSelectRef.current = true;
      setSelectedId(fallback.id);
    }
  }, [tracks, effectiveDefaultLanguage, selectedId, useLocal]);

  // String key so parent re-renders that rebuild the `tracks` array don't
  // cancel an in-flight cue download when the selected URI is unchanged.
  const selectedSourceKey = useMemo(() => {
    if (!selectedId) return null;
    const track = tracks.find((t) => t.id === selectedId);
    if (!track) return null;
    return isLocalTrack(track)
      ? `local:${track.localUri}`
      : `remote:${track.url}`;
  }, [tracks, selectedId]);

  useEffect(() => {
    if (!loadCues || !selectedSourceKey) {
      setCues([]);
      return;
    }
    const isLocal = selectedSourceKey.startsWith('local:');
    const uri = selectedSourceKey.slice(selectedSourceKey.indexOf(':') + 1);

    let cancelled = false;
    setLoadingCues(true);

    const load = async () => {
      try {
        const text = isLocal
          ? await new File(uri).text()
          : await WyzieService.fetchSubtitleText(uri);
        if (!cancelled) setCues(parseSubtitleText(text));
      } catch {
        if (!cancelled) setCues([]);
      } finally {
        if (!cancelled) setLoadingCues(false);
      }
    };
    void load();

    return () => {
      cancelled = true;
    };
  }, [loadCues, selectedSourceKey]);

  const selectTrack = useCallback((id: string | null) => {
    // Any manual selection (including explicit "Off") disables auto-select.
    didAutoSelectRef.current = true;
    setSelectedId(id);
    if (id != null && tmdbId) {
      const chosen = tracks.find((t) => t.id === id);
      if (chosen?.language) {
        setTitlePreferredLang(chosen.language);
        saveTitleSubtitlePrefs(tmdbId, { language: chosen.language });
      }
    }
  }, [tmdbId, tracks]);

  const cueAt = useCallback(
    (time: number) => findCueAt(cues, time),
    [cues],
  );

  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === selectedId) ?? null,
    [tracks, selectedId],
  );

  return {
    tracks,
    selectedId,
    selectedTrack,
    selectTrack,
    cueAt,
    loading,
    loadingCues,
    error,
  };
};
