import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Per-title subtitle preferences persisted across episodes of the same
 * series AND across Solo Player -> Watch Room handoffs.
 *
 * Keyed by TMDB id so moving from S1E7 -> S1E8 or moving a currently
 * playing movie/episode into a Watch Room keeps both the chosen subtitle
 * language and the calibrated sync offset.
 */
export interface TitleSubtitlePrefs {
  language?: string;
  offsetSeconds?: number;
  updatedAt: number;
}

const STORAGE_PREFIX = 'w2g.titleSubPrefs:';
const memoryCache = new Map<number, TitleSubtitlePrefs>();

export const getTitleSubtitlePrefsSync = (
  tmdbId: number | undefined | null,
): TitleSubtitlePrefs | null => {
  if (!tmdbId || tmdbId <= 0) return null;
  return memoryCache.get(tmdbId) ?? null;
};

export const loadTitleSubtitlePrefs = async (
  tmdbId: number | undefined | null,
): Promise<TitleSubtitlePrefs | null> => {
  if (!tmdbId || tmdbId <= 0) return null;
  const cached = memoryCache.get(tmdbId);
  if (cached) return cached;
  try {
    const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}${tmdbId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TitleSubtitlePrefs;
    if (parsed && typeof parsed === 'object') {
      memoryCache.set(tmdbId, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage read failures.
  }
  return null;
};

export const saveTitleSubtitlePrefs = (
  tmdbId: number | undefined | null,
  patch: Partial<Omit<TitleSubtitlePrefs, 'updatedAt'>>,
): void => {
  if (!tmdbId || tmdbId <= 0) return;
  const prev = memoryCache.get(tmdbId);
  const next: TitleSubtitlePrefs = {
    ...prev,
    ...patch,
    updatedAt: Date.now(),
  };
  memoryCache.set(tmdbId, next);
  AsyncStorage.setItem(`${STORAGE_PREFIX}${tmdbId}`, JSON.stringify(next)).catch(
    () => {},
  );
};
