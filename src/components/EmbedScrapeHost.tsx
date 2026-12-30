import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import {
  WebViewScraper,
  type ExtractedStream,
} from '@/src/components/player/WebViewScraper';
import {
  registerEmbedScrapeSlot,
  EMBED_PAGE_LOAD_ALLOWANCE_MS,
  type EmbedScrapeRequest,
} from '@/src/services/EmbedScrapeService';

/**
 * Root-level harness (v2.7.0) that lets the provider engine's embed-server
 * lane drive hidden `WebViewScraper`s — the playback twin of
 * `DownloadResolverHost`. `EmbedScrapeService` holds the queue and the
 * session caches; this component only MOUNTS scrapers on demand.
 *
 * Each `EmbedScrapeSlot` registers ONE single-flight slot resolver with the
 * service (`EMBED_SCRAPE_SLOTS` = 2 → two hidden pages scrape in parallel,
 * same as the Cloudflare solver's small cluster). When a scrape resolves
 * or errors the slot unmounts its WebView so the next request starts clean.
 */

interface SlotState {
  request: EmbedScrapeRequest;
  timeoutSeconds: number;
}

const EmbedScrapeSlot = () => {
  const [job, setJob] = useState<SlotState | null>(null);
  const pendingRef = useRef<{
    resolve: (value: ExtractedStream) => void;
    reject: (reason: unknown) => void;
    deadline?: ReturnType<typeof setTimeout>;
  } | null>(null);

  useEffect(() => {
    const resolver = (
      request: EmbedScrapeRequest,
      timeoutSeconds: number,
    ) =>
      new Promise<ExtractedStream>((resolve, reject) => {
        if (pendingRef.current) {
          // The service tracks busy slots, but never trust a scheduler to
          // a promise that races an unmount — refuse defensively.
          reject(new Error('slot-busy'));
          return;
        }
        // HARD SLOT DEADLINE: the scraper's own give-up timer only arms at
        // onLoadEnd — an embed page that stalls BEFORE load-end (dead
        // domain, black-holed handshake) left this slot busy FOREVER: the
        // service's outer timer rejected the CALLER but the slot promise
        // never settled, so busySlots never released. Two stalled scrapes
        // (an episode's background harvest + the next episode's resolve)
        // bricked the whole embed lane for the session — every later
        // episode then "searched servers" endlessly. This deadline matches
        // the service's outer budget; on fire it rejects the slot promise
        // (the service releases the slot) and unmounts the hidden WebView.
        const deadline = setTimeout(() => {
          const pending = pendingRef.current;
          if (!pending) return;
          pendingRef.current = null;
          setJob(null);
          pending.reject(new Error('slot-deadline'));
        }, timeoutSeconds * 1000 + EMBED_PAGE_LOAD_ALLOWANCE_MS);
        pendingRef.current = { resolve, reject, deadline };
        setJob({ request, timeoutSeconds });
      });

    const unregister = registerEmbedScrapeSlot(resolver);
    return () => {
      unregister();
      if (pendingRef.current) {
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending.deadline) clearTimeout(pending.deadline);
        pending.reject(new Error('slot-unmounted'));
      }
      setJob(null);
    };
  }, []);

  // v1.0.27 — BACKGROUND DISPOSAL: RN timers freeze while the app is
  // backgrounded (PiP included), so a scrape that was mid-flight when the
  // user entered PiP sat half-loaded for the whole session — a
  // full-screen-size Chromium renderer pinned in memory exactly when
  // Android weighs killing the cached process (the return-from-PiP
  // death). Reject the pending job with a transient reason (the engine's
  // caller retries on demand once the app is active again) and unmount
  // the hidden WebView.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      const pending = pendingRef.current;
      if (!pending) return;
      pendingRef.current = null;
      if (pending.deadline) clearTimeout(pending.deadline);
      setJob(null);
      pending.reject(new Error('slot-backgrounded'));
    });
    return () => sub.remove();
  }, []);

  const handleExtracted = useCallback((stream: ExtractedStream) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending?.deadline) clearTimeout(pending.deadline);
    setJob(null);
    pending?.resolve(stream);
  }, []);

  const handleError = useCallback((message: string) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending?.deadline) clearTimeout(pending.deadline);
    setJob(null);
    pending?.reject(new Error(message));
  }, []);

  if (!job) return null;

  const { request } = job;
  return (
    <WebViewScraper
      server={request.server}
      tmdbId={request.tmdbId}
      imdbId={request.imdbId}
      type={request.type}
      season={request.season}
      episode={request.episode}
      title={request.title}
      timeoutSeconds={job.timeoutSeconds}
      onDataExtracted={handleExtracted}
      onError={handleError}
    />
  );
};

export const EmbedScrapeHost = () => (
  <View
    style={styles.hidden}
    pointerEvents="none"
    importantForAccessibility="no-hide-descendants"
    accessibilityElementsHidden
  >
    <EmbedScrapeSlot />
    <EmbedScrapeSlot />
  </View>
);

const styles = StyleSheet.create({
  // Full-size + opacity 0 (not 1x1): embed pages fingerprint the viewport
  // and silently refuse to serve the real video request to tiny windows —
  // same rationale as DownloadResolverHost's wrapper.
  hidden: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0,
  },
});
