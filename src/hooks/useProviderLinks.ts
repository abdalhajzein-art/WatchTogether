/**
 * React hook over the provider registry — one call gives the UI a live,
 * progressively-updating, quality-sorted list of every playable link for
 * a TMDB item. Used by both the player and the download sheet.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  linkId,
  resolveAllLinks,
  dedupeLinks,
  sortLinks,
  type ProviderProgress,
} from '@/src/providers/registry';
import { clearProbeVerdicts } from '@/src/providers/linkHealth';
import type { ExtractorLink, TmdbMeta } from '@/src/providers/types';
import { getLanguage } from '@/src/i18n';

export interface ProviderLinksState {
  links: ExtractorLink[];
  progress: ProviderProgress[];
  loading: boolean;
  error: string | null;
  /** Total links found (before dedupe). */
  rawCount: number;
  reload: () => void;
  /**
   * v1.0.36 — the walk's ENRICHED ORIGIN, threaded out of the engine:
   * `false` means foreign content (the flat wave — the auto-pick may
   * blind-start its first candidate), `true` the Arabic fleet (the
   * probe-gated world), `null` before the walk settles.
   */
  originArabic: boolean | null;
  /** v1.0.8 — merge externally-discovered links (the player's YouTube
   * rescue) into the live list: deduped, re-sorted, rendered by the
   * sheet immediately. */
  mergeLinks: (extra: ExtractorLink[]) => void;
}

export const useProviderLinks = (meta: TmdbMeta | null): ProviderLinksState => {
  const [links, setLinks] = useState<ExtractorLink[]>([]);
  const [progress, setProgress] = useState<ProviderProgress[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [originArabic, setOriginArabic] = useState<boolean | null>(null);
  const [nonce, setNonce] = useState(0);
  const metaKey = meta
    ? `${meta.tmdbId}:${meta.mediaType}:${meta.season ?? 'x'}:${meta.episode ?? 'x'}`
    : '';
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!meta || !metaKey) {
      setLinks([]);
      setProgress([]);
      setLoading(false);
      setOriginArabic(null);
      return;
    }
    cancelledRef.current = false;
    setLoading(true);
    setError(null);
    setLinks([]);
    setOriginArabic(null);

    // v1.0.36 — RENDER COALESCING: every progressive onLink/onProgress
    // used to re-render the consumer screen immediately; a 150ms
    // trailing batch keeps the list visually live while the JS thread
    // breathes (the «التطبيق ثقيل أثناء البحث» report).
    let latestAll: ExtractorLink[] | null = null;
    let latestProgress: ProviderProgress[] | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      flushTimer = null;
      if (cancelledRef.current) return;
      if (latestAll) setLinks(latestAll);
      if (latestProgress) setProgress(latestProgress);
      latestAll = null;
      latestProgress = null;
    };
    const scheduleFlush = () => {
      if (!flushTimer) flushTimer = setTimeout(flush, 150);
    };

    void resolveAllLinks(meta, {
      userLang: getLanguage() === 'ar' ? 'ar' : 'en',
      onLink: (_link, all) => {
        if (cancelledRef.current) return;
        latestAll = all;
        scheduleFlush();
      },
      onProgress: (p) => {
        if (cancelledRef.current) return;
        latestProgress = p;
        scheduleFlush();
      },
    })
      .then((result) => {
        if (cancelledRef.current) return;
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        setLinks(result.links);
        setProgress(result.progress);
        setOriginArabic(result.originArabic);
        setLoading(false);
        if (!result.links.length) {
          setError('no-sources');
        }
      })
      .catch(() => {
        if (cancelledRef.current) return;
        setLoading(false);
        setError('resolve-failed');
      });

    return () => {
      cancelledRef.current = true;
      if (flushTimer) clearTimeout(flushTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaKey, nonce]);

  /** v2.8.0 — the retry button lands here: a fresh resolution cycle
   * must re-verdict every link from the wire. The probe cache's TTLs
   * already keep stale "dead" timeouts from poisoning a session, but
   * clearing on reload makes "Try again" DETERMINISTIC — the exact
   * button in the "No qualities available" screen now always re-probes
   * honestly (the live-audited retry trap: the same dead-cached URL
   * came back every time until the app was killed). */
  const reload = useCallback(() => {
    clearProbeVerdicts();
    setNonce((n) => n + 1);
  }, []);

  /**
   * v1.0.8 — THE RESCUE'S MERGE SEAM. The player's runYoutubeRescue
   * discovers identities AFTER the walk settled (every walk link died
   * at playback) — and for manual-only content (v1.0.3) they must land
   * in the SHEET as clearly-labelled manual picks, or the human gate
   * has nothing to tap (the سلمى E88 live audit: the player tried the
   * corpse, failed, and the rescue's finds vanished into a ref). This
   * merge keeps them visible; auto-play still never touches them
   * (autoPlayableLinks filters type 'youtube' for Arabic content).
   */
  const mergeLinks = useCallback((extra: ExtractorLink[]) => {
    if (!extra.length) return;
    setLinks((prev) =>
      sortLinks(
        dedupeLinks([...prev, ...extra]),
        getLanguage() === 'ar' ? 'ar' : 'en',
      ),
    );
  }, []);

  return useMemo(
    () => ({
      links: dedupeLinks(links),
      progress,
      loading,
      error,
      rawCount: links.length,
      originArabic,
      reload,
      mergeLinks,
    }),
    [links, progress, loading, error, originArabic, reload, mergeLinks],
  );
};

/** Map an ExtractorLink to the tried/failed id used by the player UI. */
export const providerLinkId = linkId;
