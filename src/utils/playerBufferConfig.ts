/**
 * v4.6.3 — the Android buffer config, extracted from PlayerCore so the
 * offline regression gate can pin the LIVE cache law.
 *
 * THE LAW (the «نفس المقطع العشر ثواني يلي كان شغال من ساعة» report):
 * react-native-video's `cacheSizeMB` installs a `CacheDataSource` over the
 * WHOLE HLS pipeline — playlists included — and it has zero playlist
 * awareness. A LIVE media playlist gets written to the disk cache once and
 * then served FROZEN on every later open of the same channel: the player
 * rejoins an hour-old window, plays the few still-cached segments, 404s on
 * the expired ones, and the failure funnel remounts into the same frozen
 * playlist forever. So a live source carries `cacheSizeMB: 0` (the native
 * view's `useCache` gate is `getCacheSize() > 0` — zero means plain HTTP
 * for every live request, playlist included). VOD keeps the cache: its
 * media is immutable, which is exactly what a cache is for.
 */
import type { BufferConfig } from 'react-native-video';

/**
 * Approximates expo-video's old `preferredForwardBufferDuration`
 * (seconds) as ExoPlayer `bufferConfig` (ms-based). `forLive` strips the
 * disk cache from the result — see the module law above.
 *
 * v1.0.9 — THE PAUSE-CUSHION LAW (the «لو أوقفت الفيديو مؤقتاً يقوم
 * بالتحميل للأمام» report). ExoPlayer keeps reading ahead while PAUSED
 * until the buffer holds `maxBufferMs` — that ceiling IS the
 * "pause → download forward" feature. The old law (`min×4`, hard-capped
 * at 5 min) had two flaws the report exposed: (1) any forward-buffer
 * setting above 75s produced min > max — the setting silently lied, and
 * NOBODY could ever buffer more than 5 minutes ahead; (2) one cap for
 * every device, RAM be damned. Now:
 *   max = max(min(min×4, pauseCushionCapMs), min)  — max is never below
 *   min, so an explicit large setting is honored to the byte — with the
 *   cap itself RAM-aware (`getPauseCushionCapSeconds`: 3/5/10 min by
 *   device RAM, since the cushion lives in the LoadControl's in-RAM
 *   allocator). RAM stays bounded: ~45 MB at 1080p for the 3-min
 *   cushion, ~150 MB for the 10-min one on ≥6 GB devices.
 */
export const toAndroidBufferConfig = (
  forwardBufferSeconds: number,
  forLive = false,
  pauseCushionCapSeconds = 300,
): BufferConfig => {
  const minBufferMs = Math.round(forwardBufferSeconds * 1000);
  const pauseCushionCapMs = Math.max(
    50_000,
    Math.round(pauseCushionCapSeconds * 1000),
  );
  return {
    minBufferMs,
    // v1.0.9 — the cushion climbs with the setting (×4), stops at the
    // device's RAM-aware cap, and NEVER inverts below the setting
    // itself (the old `min(min×4, 300s)` cap made every setting above
    // 75s a lie: max < min, and a 600s "forward buffer" still delivered
    // only 5 minutes of pause cushion).
    maxBufferMs: Math.max(
      Math.min(minBufferMs * 4, pauseCushionCapMs),
      minBufferMs,
    ),
    // v2.6.25: 1500/3000 (was 2500/5000) — ExoPlayer waits for THIS many
    // ms of media before it renders the FIRST frame (and after a rebuffer).
    // 2.5s of compulsory buffering before first frame was pure added
    // latency on every link, including healthy ones; 1.5s starts playback
    // visibly sooner, and the forward-buffer window above still protects
    // flaky connections mid-stream.
    bufferForPlaybackMs: 1500,
    // Slightly firmer rebuffer resume cushion (4s vs 3s) prevents rapid
    // stall->play->stall oscillation on variable/congested connections
    // while keeping initial first-frame start fast at 1.5s.
    bufferForPlaybackAfterRebufferMs: 4000,
    // v4.7.0 — keep 10 s BEHIND the playhead in memory: a quick rewind
    // (the ±10 s buttons, a small scrub) then replays from the buffer
    // instead of re-hitting a throttled CDN for bytes it just served.
    backBufferDurationMs: 10_000,
    // VOD only. Live + cache = a frozen broadcast (see the module law).
    cacheSizeMB: forLive ? 0 : 200,
  };
};
