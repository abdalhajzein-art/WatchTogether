/**
 * Unified Video Quality Model — single source of truth for both
 * `PlayerScreen` (solo player) and `RoomScreen` (watch party room).
 *
 * Fixes the v1.0.12 quality-drawer defects visible in the Lucy report:
 *  1. Duplicate rows across active HLS `variants` + `engineQualities`
 *     + `activeEngineLabel` (e.g. `2160p` AND `4K`, two `720p` rows,
 *     two `Auto` rows).
 *  2. Scrambled sort order (`4K, 720p, 1080p, 360p, 480p`).
 *  3. Missing `ladderHeights` rung expansion in `RoomScreen`.
 *  4. Server jargon (`Vidrock ×5`, `VidFast`, `VidLink`) leaking into
 *     the user-facing quality menu when users only want clean qualities
 *     that switch smoothly.
 *
 * Design rules:
 *  - Every height maps to its canonical bucket (`closestQualityBucket`)
 *    and displays with `qualityLabel` (`4K`, `1440p`, `1080p`, `720p`,
 *    `480p`, `360p`, `240p`, `144p`).
 *  - Active stream HLS `variants` ALWAYS win for any height bucket they
 *    contain, because switching via `selectedVideoTrack` is instant,
 *    zero-remount, and preserves demuxed audio groups.
 *  - Engine links/rungs fill in heights not present in the active HLS
 *    ladder, sorted strictly high -> low.
 *  - At most ONE `Auto` row sits at the top.
 */

import type { EngineQualityOption } from '@/src/components/player/PlayerCore';
import {
  closestQualityBucket,
  qualityLabel,
} from '@/src/providers/quality';
import type { ExtractorLink } from '@/src/providers/types';
import type { Variant } from '@/src/utils/hlsVariants';

const formatBitrateHint = (bps: number): string | undefined => {
  if (!bps || bps <= 0) return undefined;
  const mbps = bps / 1_000_000;
  if (mbps >= 1) return `${mbps.toFixed(1)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
};

const canonicalBucket = (height: number): number => {
  if (!height || height <= 0) return 0;
  return closestQualityBucket(height);
};

export interface BuildEngineQualityOptionsParams {
  links: ExtractorLink[];
  linkIdOf: (link: ExtractorLink) => string;
  includeLadderRungs?: boolean;
  autoLabel: string;
  youtubeLabel: string;
}

/**
 * Builds the sorted, deduplicated `EngineQualityOption[]` list from a
 * provider engine's links. Shared between `PlayerScreen` and `RoomScreen`
 * so both surfaces expose identical quality options (including low rungs
 * from peeked HLS ladders).
 */
export const buildEngineQualityOptions = ({
  links,
  linkIdOf,
  includeLadderRungs = true,
  autoLabel,
  youtubeLabel,
}: BuildEngineQualityOptionsParams): EngineQualityOption[] => {
  const byBucket = new Map<number, EngineQualityOption>();

  const addIfAbsent = (height: number, option: EngineQualityOption): void => {
    const bucket = canonicalBucket(height);
    if (bucket <= 0) return;
    if (byBucket.has(bucket)) return;
    byBucket.set(bucket, {
      ...option,
      label: qualityLabel(bucket),
    });
  };

  // 1. Concrete head qualities (direct links and peeked masters).
  for (const link of links) {
    if (link.type === 'youtube') continue;
    if (link.quality <= 0) continue;
    addIfAbsent(link.quality, {
      id: linkIdOf(link),
      label: qualityLabel(canonicalBucket(link.quality)),
      link,
    });
  }

  // 2. Peeked HLS ladder rungs (pinned on the master playlist so demuxed
  //    audio groups survive).
  if (includeLadderRungs) {
    for (const link of links) {
      if (link.type === 'youtube') continue;
      const heights = link.ladderHeights;
      if (!heights?.length) continue;
      for (const h of heights) {
        if (h <= 0) continue;
        addIfAbsent(h, {
          id: `${linkIdOf(link)}#rung${h}`,
          label: qualityLabel(canonicalBucket(h)),
          link,
          pinHeight: h,
        });
      }
    }
  }

  // Sort strictly high -> low (`4K`, `1440p`, `1080p`, `720p`, ...).
  const out = Array.from(byBucket.entries())
    .sort(([bucketA], [bucketB]) => bucketB - bucketA)
    .map(([, opt]) => opt);

  // Append a single Auto HLS fallback option when an HLS link exists.
  const auto = links.find((l) => l.type === 'hls');
  if (auto) {
    out.push({
      id: `${linkIdOf(auto)}#auto`,
      label: autoLabel,
      link: auto,
    });
  }

  // Preserve matched YouTube identities as explicit manual rows at the end.
  for (const link of links) {
    if (link.type !== 'youtube') continue;
    out.push({
      id: linkIdOf(link),
      label: link.name || youtubeLabel,
      link,
    });
  }

  return out;
};

export type UnifiedQualityRow =
  | {
      key: string;
      kind: 'auto';
      label: string;
      hint?: string;
      active: boolean;
      target: 'variant' | 'engine';
      engineOption?: EngineQualityOption;
    }
  | {
      key: string;
      kind: 'variant';
      height: number;
      label: string;
      hint?: string;
      active: boolean;
      variant: Variant;
    }
  | {
      key: string;
      kind: 'engine';
      height: number;
      label: string;
      hint?: string;
      active: boolean;
      option: EngineQualityOption;
    };

export interface BuildUnifiedQualityMenuParams {
  variants: Variant[];
  selectedVariantUri: string | null;
  engineQualities: EngineQualityOption[];
  activeEngineLinkId?: string | null;
  activeEnginePinHeight?: number | null;
  activeEngineLabel?: string | null;
  liveSourceQuality?: boolean;
  autoLabel: string;
  adaptiveLabel: string;
}

/**
 * Merges active HLS `variants` and engine qualities into ONE clean,
 * deduplicated, high-to-low quality list with at most ONE Auto row.
 */
export const buildUnifiedQualityMenu = ({
  variants,
  selectedVariantUri,
  engineQualities,
  activeEngineLinkId = null,
  activeEnginePinHeight = null,
  activeEngineLabel = null,
  liveSourceQuality = false,
  autoLabel,
  adaptiveLabel,
}: BuildUnifiedQualityMenuParams): {
  rows: UnifiedQualityRow[];
  activeLabel: string | null;
} => {
  const byBucket = new Map<
    number,
    Extract<UnifiedQualityRow, { kind: 'variant' | 'engine' }>
  >();

  let engineAutoOption: EngineQualityOption | null = null;
  const youtubeRows: Extract<UnifiedQualityRow, { kind: 'engine' }>[] = [];

  // 1. Seed with active stream's live HLS variants (highest priority —
  //    instant switch via selectedVideoTrack, zero reload, preserves audio).
  for (const v of variants) {
    const bucket = canonicalBucket(v.height);
    if (bucket <= 0) continue;
    if (byBucket.has(bucket)) continue;
    byBucket.set(bucket, {
      key: `variant:${bucket}:${v.uri}`,
      kind: 'variant',
      height: bucket,
      label: qualityLabel(bucket),
      hint: formatBitrateHint(v.bandwidth),
      active: selectedVariantUri === v.uri,
      variant: v,
    });
  }

  const hasVariantLadder = variants.length > 1;

  // 2. Merge engine qualities for heights not already covered by the active
  //    stream's live HLS ladder.
  //    IMPORTANT (v1.0.14): When the live player has ALREADY parsed a real
  //    multi-rung HLS manifest (`hasVariantLadder`), it is the authoritative
  //    source of truth for playable heights. Do NOT inject synthetic
  //    `ladderHeights` / engine rungs that are missing from the live manifest
  //    (e.g. a ghost `360p` with no bitrate) — tapping them remounts the
  //    player and restarts playback from 0:00.
  const isEngineOptionActive = (opt: EngineQualityOption): boolean => {
    if (!activeEngineLinkId) return false;
    if (opt.pinHeight && opt.pinHeight > 0) {
      return (
        opt.id === activeEngineLinkId ||
        (activeEnginePinHeight != null &&
          canonicalBucket(activeEnginePinHeight) ===
            canonicalBucket(opt.pinHeight))
      );
    }
    return opt.id === activeEngineLinkId;
  };

  for (const opt of engineQualities) {
    if (opt.link.type === 'youtube') {
      youtubeRows.push({
        key: `engine-yt:${opt.id}`,
        kind: 'engine',
        height: 0,
        label: opt.label,
        active: opt.id === activeEngineLinkId,
        option: opt,
      });
      continue;
    }

    if (opt.id.endsWith('#auto')) {
      if (!engineAutoOption) engineAutoOption = opt;
      continue;
    }

    if (hasVariantLadder) {
      // Live HLS manifest is authoritative — skip non-YouTube engine rungs
      // so no ghost/fake heights appear and every row switches cleanly via
      // selectedVideoTrack with zero remount.
      continue;
    }

    // Even when the live stream exposes only a single real variant (e.g. 720p),
    // never inject synthetic `#rung` guesses (e.g. a phantom 480p) whose tap
    // would reload the stream from 0:00 and bounce straight back to 720p.
    if (variants.length >= 1 && opt.pinHeight != null && opt.pinHeight > 0) {
      continue;
    }

    const rawHeight = opt.pinHeight ?? opt.link.quality;
    const bucket = canonicalBucket(rawHeight);
    if (bucket <= 0) {
      if (!engineAutoOption && opt.link.type === 'hls') {
        engineAutoOption = opt;
      }
      continue;
    }
    if (byBucket.has(bucket)) continue;

    // If we have an active HLS variant selected, an engine row for another
    // height is never active.
    const active =
      selectedVariantUri == null && isEngineOptionActive(opt);

    byBucket.set(bucket, {
      key: `engine:${bucket}:${opt.id}`,
      kind: 'engine',
      height: bucket,
      label: qualityLabel(bucket),
      active,
      option: opt,
    });
  }

  const qualityRows = Array.from(byBucket.entries())
    .sort(([a], [b]) => b - a)
    .map(([, row]) => row);

  const hasAnyActiveConcreteRow = qualityRows.some((r) => r.active);

  const rows: UnifiedQualityRow[] = [];

  // Single unified Auto row at the top when adaptive HLS is available.
  if (hasVariantLadder) {
    rows.push({
      key: 'auto:variant',
      kind: 'auto',
      label: autoLabel,
      hint: adaptiveLabel,
      active: selectedVariantUri == null,
      target: 'variant',
    });
  } else if (engineAutoOption && qualityRows.length > 0) {
    rows.push({
      key: `auto:engine:${engineAutoOption.id}`,
      kind: 'auto',
      label: autoLabel,
      hint: adaptiveLabel,
      active: !hasAnyActiveConcreteRow,
      target: 'engine',
      engineOption: engineAutoOption,
    });
  }

  rows.push(...qualityRows);
  rows.push(...youtubeRows);

  // If the stream is a single known quality with no ladder/engine rows,
  // expose that honest single row.
  if (rows.length === 0 && activeEngineLabel) {
    rows.push({
      key: `active:${activeEngineLabel}`,
      kind: 'auto',
      label: activeEngineLabel,
      active: true,
      target: 'variant',
    });
  }

  // Derive the concise summary label for the main Settings menu row.
  let activeLabel: string | null = null;
  if (selectedVariantUri != null) {
    const found = variants.find((v) => v.uri === selectedVariantUri);
    activeLabel = found ? qualityLabel(canonicalBucket(found.height)) : autoLabel;
  } else if (hasVariantLadder) {
    activeLabel = autoLabel;
  } else if (hasAnyActiveConcreteRow) {
    activeLabel = qualityRows.find((r) => r.active)?.label ?? null;
  } else if (activeEngineLabel) {
    activeLabel = activeEngineLabel;
  } else if (liveSourceQuality) {
    activeLabel = autoLabel;
  }

  return { rows, activeLabel };
};
