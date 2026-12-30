import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions } from 'react-native';
import {
  AudioLines,
  Captions,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Ratio,
  Settings2,
  X,
} from 'lucide-react-native';
import { Box } from '@/components/ui/box';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { Focusable } from '@/src/components/Focusable';
import { SheetFrame } from '@/src/components/player/SheetFrame';
import { useLanguage, t, type StringKey } from '@/src/i18n';
import type {
  EngineQualityOption,
  EngineServerGroup,
} from '@/src/components/player/PlayerCore';
import {
  getAspectLabel,
  VIDEO_ASPECT_OPTIONS,
  type VideoAspect,
} from '@/src/hooks/useVideoAspect';
import type { Variant } from '@/src/utils/hlsVariants';
import { buildUnifiedQualityMenu } from '@/src/utils/unifiedQuality';
import { TV_FOCUS_BORDER_CLASSNAME } from '@/src/utils/tv';

/** Session-only — resets to `1` (Normal) every time a new video is opened,
 * matching the `PlayerCore` state it backs. See the player-controls design
 * notes' "session-only vs per-server vs persisted" table for why. */
export const PLAYBACK_SPEED_OPTIONS = [
  0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2,
] as const;

export type PlaybackSpeed = (typeof PLAYBACK_SPEED_OPTIONS)[number];

export const formatPlaybackSpeed = (speed: number): string =>
  speed === 1 ? t('pv.normal') : `${speed}x`;

/** A single selectable subtitle entry, decoupled from how it's ultimately
 * rendered (drawn by our own `SubtitleOverlay` vs. handed to
 * react-native-video as a native sidecar text track — see
 * `useSubtitleSettings`'s `renderMode`). */
export interface SubtitleTrackOption {
  id: string;
  label: string;
}

const OFFSET_STEP = 0.25;
const OFFSET_MIN = -1000;
const OFFSET_MAX = 1000;

const formatOffset = (seconds: number): string => {
  if (seconds === 0) return t('pv.inSync');
  const sign = seconds > 0 ? '+' : '';
  return `${sign}${seconds}s`;
};

const formatBitrate = (bps: number): string => {
  if (!bps) return '';
  const mbps = bps / 1_000_000;
  if (mbps >= 1) return `${mbps.toFixed(1)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
};

type SettingsCategory =
  | 'quality'
  | 'aspect'
  | 'speed'
  | 'audio'
  | 'subtitles';

/** Category headers — i18n keys, resolved at render time. */
const CATEGORY_LABELS: Record<SettingsCategory, StringKey> = {
  quality: 'pv.qualityFull',
  aspect: 'pv.aspect',
  speed: 'pv.speedFull',
  audio: 'pv.audio',
  subtitles: 'pv.subtitles',
};

/** One distinct quality offered by the provider engine (see PlayerCore). */
export type { EngineQualityOption };
export type { EngineServerGroup };

export interface AudioTrackOption {
  index: number;
  label: string;
}

interface PlayerSettingsDrawerProps {
  visible: boolean;
  onClose: () => void;
  /**
   * Sheet mode (the room's compact vertical player): instead of the
   * right-sidebar shell crammed into the small 16:9 box, the settings
   * open as a free-floating draggable bottom sheet over the whole room —
   * see `SheetFrame`.
   */
  sheet?: boolean;
  /** Distinct qualities from the provider engine, merged into the quality
   *  menu below the current stream's own ladder. */
  engineQualities?: EngineQualityOption[];
  /** v2.7.0 — the same engine results grouped per SERVER: renders as a
   *  one-tap chips row at the top of the quality submenu (the requested
   *  server navigation). Tapping a chip selects that server's best link
   *  through the same position-preserving path as a quality row. */
  engineServers?: EngineServerGroup[];
  /** linkId of the engine link currently playing. */
  activeEngineLinkId?: string | null;
  /** Optional height currently pinned on the active HLS master playlist. */
  activeEnginePinHeight?: number | null;
  /** Hide server chips by default so users only see clean qualities. */
  showServerChips?: boolean;
  onSelectEngineQuality?: (option: EngineQualityOption) => void;
  /** Label of the engine quality being watched (e.g. "1080p"), shown as
   *  the quality row's value when the stream has no in-player ladder. */
  activeEngineLabel?: string | null;
  audioTracks?: AudioTrackOption[];
  selectedAudioIndex?: number | null;
  onSelectAudio?: (index: number) => void;
  variants: Variant[];
  /** v4.6.4 — a LIVE channel whose source offers no ladder (a single-
   *  rendition feed — the common case for community FTA restreams). The
   *  quality row STAYS visible with an honest value, and the submenu
   *  explains that the broadcaster, not the app, decides the quality.
   *  Never hide the control a user is looking for. */
  liveSourceQuality?: boolean;
  /** `null` means "Auto" (master ABR). */
  selectedVariantUri: string | null;
  onSelectQuality: (variant: Variant | null) => void;
  aspect: VideoAspect;
  onSelectAspect: (next: VideoAspect) => void;
  playbackRate: PlaybackSpeed;
  onSelectSpeed: (next: PlaybackSpeed) => void;
  subtitleTracks: SubtitleTrackOption[];
  selectedSubtitleId: string | null;
  subtitlesLoading?: boolean;
  subtitlesError?: string | null;
  onSelectSubtitle: (id: string | null) => void;
  /** Current subtitle sync offset in seconds. Only meaningful (and shown)
   * once a track is selected. */
  subtitleOffsetSeconds: number;
  /**
   * Sync steppers callback. Component mode shifts cue lookup; native mode
   * rewrites the local VTT sidecar timestamps in `PlayerCore`.
   */
  onChangeSubtitleOffset?: (next: number) => void;
  /** Watch-party room: adds the "quality is local to your device" note to
   *  the quality submenu — every member (host or guest) picks their own
   *  quality without affecting anyone else. */
  partyMode?: boolean;
}

/**
 * Right-sidebar settings drawer — same shell as `PlayerEpisodeDrawer`
 * (`w-[45%]`, full height, scrim backdrop, no enter/exit animation).
 * Consolidates what used to be four separate bottom sheets (quality,
 * aspect, speed, subtitles) into one grouped main menu with per-category
 * drill-down submenus, all sharing this single sidebar shell. See the
 * player-controls design notes for how to add a new category here instead
 * of a new standalone sheet.
 *
 * Picking an option returns to the main menu (drawer stays open) rather
 * than closing outright, since settings are grouped together here — the
 * user can tweak more than one before dismissing via the scrim or the
 * header `X`, both of which reset back to the main menu on close so the
 * drawer never reopens deep in a submenu.
 */
export const PlayerSettingsDrawer = ({
  visible,
  onClose,
  sheet = false,
  engineQualities = [],
  engineServers = [],
  activeEngineLinkId,
  activeEnginePinHeight = null,
  showServerChips = false,
  onSelectEngineQuality,
  liveSourceQuality = false,
  activeEngineLabel = null,
  audioTracks = [],
  selectedAudioIndex,
  onSelectAudio,
  variants,
  selectedVariantUri,
  onSelectQuality,
  aspect,
  onSelectAspect,
  playbackRate,
  onSelectSpeed,
  subtitleTracks,
  selectedSubtitleId,
  subtitlesLoading,
  subtitlesError,
  onSelectSubtitle,
  subtitleOffsetSeconds,
  onChangeSubtitleOffset,
  partyMode = false,
}: PlayerSettingsDrawerProps) => {
  const { tt } = useLanguage();
  const [activeCategory, setActiveCategory] =
    useState<SettingsCategory | null>(null);
  const [manualOffsetSign, setManualOffsetSign] = useState<1 | -1>(
    subtitleOffsetSeconds < 0 ? -1 : 1,
  );
  const [manualOffsetText, setManualOffsetText] = useState(
    subtitleOffsetSeconds !== 0 ? String(Math.abs(subtitleOffsetSeconds)) : '',
  );

  const applyManualOffset = () => {
    if (!onChangeSubtitleOffset) return;
    const cleaned = manualOffsetText.trim().replace(',', '.');
    const parsed = Number.parseFloat(cleaned);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(OFFSET_MAX, Math.max(OFFSET_MIN, parsed * manualOffsetSign));
    const rounded = Math.round(clamped * 100) / 100;
    onChangeSubtitleOffset(rounded);
    setManualOffsetText(rounded === 0 ? '' : String(Math.abs(rounded)));
  };

  // Portrait phones get the bottom sheet, NOT the right sidebar: the
  // sidebar is `w-[45%]` of a narrow portrait window (~185dp), which
  // crushed the menu labels character-by-character ("S/o/u/r/c/e") — the
  // reported overlap. Landscape keeps the classic sidebar (45% of a wide
  // window is roomy); portrait uses the same draggable bottom sheet the
  // room's compact player already uses, full-width and comfortable.
  const { width, height } = useWindowDimensions();
  const useSheet = sheet || width < height;

  if (!visible) return null;

  const handleClose = () => {
    setActiveCategory(null);
    onClose();
  };

  const bumpOffset = (dir: -1 | 1) => {
    if (!onChangeSubtitleOffset) return;
    const next =
      Math.round((subtitleOffsetSeconds + dir * OFFSET_STEP) * 100) / 100;
    onChangeSubtitleOffset(Math.min(OFFSET_MAX, Math.max(OFFSET_MIN, next)));
  };

  // The quality row's value: the pinned variant, the engine quality being
  // watched, or Auto (ABR) when there is a real ladder to be adaptive over.
  // Unknown stays unknown — never a lying label. v4.6.4 — a ladder-less
  // LIVE source shows "Auto": that IS the truth (the player adapts to the
  // one rendition the broadcaster streams).
  const unifiedQuality = buildUnifiedQualityMenu({
    variants,
    selectedVariantUri,
    engineQualities,
    activeEngineLinkId,
    activeEnginePinHeight,
    activeEngineLabel,
    liveSourceQuality,
    autoLabel: tt('pv.auto'),
    adaptiveLabel: tt('pv.adaptive'),
  });
  const qualityValue =
    unifiedQuality.activeLabel ??
    (liveSourceQuality ? tt('pv.auto') : tt('pv.unknown'));
  // The row shows whenever there is anything to say: a unified choice list,
  // a single quality being watched, or a live channel whose source decides
  // the quality (honesty beats hiding).
  const showQualityRow =
    unifiedQuality.rows.length > 0 ||
    variants.length > 0 ||
    engineQualities.length > 0 ||
    !!activeEngineLabel ||
    liveSourceQuality;
  const singleQuality =
    variants.length === 1 && unifiedQuality.rows.length <= 1
      ? variants[0]
      : null;
  const subtitleValue =
    selectedSubtitleId == null
      ? tt('pv.off')
      : subtitleTracks.find((t) => t.id === selectedSubtitleId)?.label ??
        tt('pv.on');
  const audioValue =
    selectedAudioIndex == null
      ? audioTracks[0]?.label ?? tt('pv.defaultTrack')
      : audioTracks.find((t) => t.index === selectedAudioIndex)?.label ??
        tt('pv.defaultTrack');

  // The panel body — shared by the fullscreen right-sidebar shell and the
  // compact room's bottom-sheet mode (`sheet`).
  const content = (
    <>
      <HStack className="items-center justify-between px-4 py-3">
          <HStack space="sm" className="items-center">
            {activeCategory != null && (
              <Focusable
                onPress={() => setActiveCategory(null)}
                className="rounded-full p-1"
                focusedClassName={`bg-primary/20 ${TV_FOCUS_BORDER_CLASSNAME}`}
              >
                <Icon as={ChevronLeft} className="text-foreground" />
              </Focusable>
            )}
            <Heading size="md" className="text-foreground">
              {activeCategory != null
                ? tt(CATEGORY_LABELS[activeCategory])
                : tt('pv.settings')}
            </Heading>
          </HStack>
          <Focusable
            onPress={handleClose}
            className="rounded-full p-1"
            focusedClassName={`bg-primary ${TV_FOCUS_BORDER_CLASSNAME}`}
          >
            <Icon as={X} className="text-foreground" />
          </Focusable>
        </HStack>

        <ScrollView className="flex-1 px-4 pb-6">
          {activeCategory == null && (
            <VStack space="lg">
              <SettingsSection title={tt('pv.video')}>
                {showQualityRow && (
                  <SettingsMenuRow
                    icon={Settings2}
                    label={tt('pv.quality')}
                    value={qualityValue}
                    onPress={() => setActiveCategory('quality')}
                  />
                )}
                <SettingsMenuRow
                  icon={Ratio}
                  label={tt('pv.aspect')}
                  value={getAspectLabel(aspect)}
                  onPress={() => setActiveCategory('aspect')}
                />
              </SettingsSection>

              <SettingsSection title={tt('pv.audioSubtitles')}>
                {onSelectAudio && audioTracks.length > 1 && (
                  <SettingsMenuRow
                    icon={AudioLines}
                    label={tt('pv.audio')}
                    value={audioValue}
                    onPress={() => setActiveCategory('audio')}
                  />
                )}
                <SettingsMenuRow
                  icon={Captions}
                  label={tt('pv.subtitles')}
                  value={subtitleValue}
                  onPress={() => setActiveCategory('subtitles')}
                />
              </SettingsSection>

              <SettingsSection title={tt('pv.playback')}>
                <SettingsMenuRow
                  icon={Gauge}
                  label={tt('pv.speed')}
                  value={formatPlaybackSpeed(playbackRate)}
                  onPress={() => setActiveCategory('speed')}
                />
              </SettingsSection>
            </VStack>
          )}

          {activeCategory === 'audio' && (
            <VStack space="xs">
              {audioTracks.map((track, idx) => (
                <OptionRow
                  key={track.index}
                  label={track.label}
                  active={
                    selectedAudioIndex == null
                      ? idx === 0
                      : track.index === selectedAudioIndex
                  }
                  hasTVPreferredFocus={idx === 0}
                  onPress={() => {
                    onSelectAudio?.(track.index);
                    setActiveCategory(null);
                  }}
                />
              ))}
            </VStack>
          )}

          {activeCategory === 'quality' && (
            <VStack space="xs">
              {partyMode && (
                <Text size="xs" className="mb-2 px-2 text-muted-foreground">
                  {tt('pv.qualityRoomNote')}
                </Text>
              )}
              {/* Server chips hidden by default so users only see clean,
                  unified qualities without internal provider jargon. */}
              {showServerChips &&
                engineServers.length > 0 &&
                onSelectEngineQuality && (
                  <Box className="mb-3">
                    <Text
                      size="2xs"
                      bold
                      className="mb-2 px-2 uppercase tracking-wide text-muted-foreground"
                    >
                      {tt('pv.servers')}
                    </Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ paddingHorizontal: 4, gap: 8 }}
                    >
                      {engineServers.map((group) => (
                        <ServerChip
                          key={group.key}
                          name={group.name}
                          count={group.count}
                          active={group.active}
                          onPress={() => {
                            onSelectEngineQuality(group.best);
                            setActiveCategory(null);
                          }}
                        />
                      ))}
                    </ScrollView>
                  </Box>
                )}
              {unifiedQuality.rows.map((row, idx) => (
                <OptionRow
                  key={row.key}
                  label={row.label}
                  hint={row.hint}
                  active={row.active}
                  hasTVPreferredFocus={idx === 0}
                  onPress={() => {
                    if (row.kind === 'auto') {
                      if (row.target === 'engine' && row.engineOption) {
                        onSelectEngineQuality?.(row.engineOption);
                      } else {
                        onSelectQuality(null);
                      }
                    } else if (row.kind === 'variant') {
                      onSelectQuality(row.variant);
                    } else {
                      onSelectEngineQuality?.(row.option);
                    }
                    setActiveCategory(null);
                  }}
                />
              ))}
              {singleQuality && unifiedQuality.rows.length <= 1 && (
                <Text size="xs" className="px-3 pb-1 text-muted-foreground">
                  {liveSourceQuality
                    ? tt('pv.sourceDecides')
                    : tt('pv.singleQualityHint')}
                </Text>
              )}
              {unifiedQuality.rows.length === 0 && liveSourceQuality && (
                <Text
                  size="xs"
                  className="px-3 pb-2 pt-2 text-muted-foreground"
                >
                  {tt('pv.sourceDecides')}
                </Text>
              )}
            </VStack>
          )}

          {activeCategory === 'aspect' && (
            <VStack space="xs">
              {VIDEO_ASPECT_OPTIONS.map((opt, idx) => (
                <OptionRow
                  key={opt.value}
                  label={tt(opt.labelKey)}
                  hint={tt(opt.hintKey)}
                  active={aspect === opt.value}
                  hasTVPreferredFocus={idx === 0}
                  onPress={() => {
                    onSelectAspect(opt.value);
                    setActiveCategory(null);
                  }}
                />
              ))}
            </VStack>
          )}

          {activeCategory === 'speed' && (
            <VStack space="xs">
              {PLAYBACK_SPEED_OPTIONS.map((speed, idx) => (
                <OptionRow
                  key={speed}
                  label={formatPlaybackSpeed(speed)}
                  active={playbackRate === speed}
                  hasTVPreferredFocus={idx === 0}
                  onPress={() => {
                    onSelectSpeed(speed);
                    setActiveCategory(null);
                  }}
                />
              ))}
            </VStack>
          )}

          {activeCategory === 'subtitles' && (
            <VStack space="xs">
              {/* Sync lives above the track list — it's a property of
                  whatever track is already selected, not another track
                  option, so it reads better as its own section up top
                  rather than tacked on after the list. */}
              {selectedSubtitleId != null && (
                <Box className="mb-3 border-b border-border pb-3">
                  <HStack className="items-center justify-between">
                    <Text size="sm" className="text-muted-foreground">
                      {tt('pv.subtitleSync')}
                    </Text>
                    {onChangeSubtitleOffset && subtitleOffsetSeconds !== 0 && (
                      <Pressable
                        onPress={() => {
                          onChangeSubtitleOffset(0);
                          setManualOffsetText('');
                        }}
                      >
                        <Text size="xs" className="text-primary">
                          {tt('pv.reset')}
                        </Text>
                      </Pressable>
                    )}
                  </HStack>
                  {onChangeSubtitleOffset ? (
                    <VStack space="sm" className="mt-2">
                      <HStack
                        space="md"
                        className="items-center justify-center"
                      >
                        <Button
                          size="sm"
                          variant="outline"
                          onPress={() => bumpOffset(-1)}
                          isDisabled={subtitleOffsetSeconds <= OFFSET_MIN}
                        >
                          <ButtonText>-{OFFSET_STEP}s</ButtonText>
                        </Button>
                        <Text className="min-w-20 text-center text-foreground">
                          {formatOffset(subtitleOffsetSeconds)}
                        </Text>
                        <Button
                          size="sm"
                          variant="outline"
                          onPress={() => bumpOffset(1)}
                          isDisabled={subtitleOffsetSeconds >= OFFSET_MAX}
                        >
                          <ButtonText>+{OFFSET_STEP}s</ButtonText>
                        </Button>
                      </HStack>
                      <HStack space="xs" className="items-center justify-center">
                        <Pressable
                          onPress={() => setManualOffsetSign((s) => (s === 1 ? -1 : 1))}
                          className={`h-9 w-11 items-center justify-center rounded-md border ${
                            manualOffsetSign === -1
                              ? 'border-destructive bg-destructive/20'
                              : 'border-primary bg-primary/20'
                          }`}
                        >
                          <Text bold className="text-foreground">
                            {manualOffsetSign === -1 ? '−' : '+'}
                          </Text>
                        </Pressable>
                        <TextInput
                          value={manualOffsetText}
                          onChangeText={(txt) =>
                            setManualOffsetText(txt.replace(/[^0-9.,]/g, ''))
                          }
                          placeholder="17"
                          placeholderTextColor="#7a7a7a"
                          keyboardType="decimal-pad"
                          returnKeyType="done"
                          onSubmitEditing={applyManualOffset}
                          style={{
                            height: 36,
                            minWidth: 74,
                            paddingHorizontal: 10,
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: 'rgba(255,255,255,0.2)',
                            backgroundColor: 'rgba(0,0,0,0.35)',
                            color: '#ffffff',
                            textAlign: 'center',
                            fontSize: 13,
                          }}
                        />
                        <Button size="sm" onPress={applyManualOffset}>
                          <ButtonText>{tt('pv.applyOffset')}</ButtonText>
                        </Button>
                      </HStack>
                    </VStack>
                  ) : (
                    <Text size="xs" className="mt-1 text-muted-foreground">
                      {tt('pv.syncUnavailable')}
                    </Text>
                  )}
                </Box>
              )}

              {subtitlesLoading ? (
                <Text className="py-2 text-muted-foreground">
                  {tt('pv.loadingTracks')}
                </Text>
              ) : null}
              {subtitlesError ? (
                <Text size="sm" className="py-2 text-muted-foreground">
                  {subtitlesError}
                </Text>
              ) : null}
              <OptionRow
                label={tt('pv.off')}
                active={selectedSubtitleId == null}
                hasTVPreferredFocus
                onPress={() => {
                  onSelectSubtitle(null);
                  setActiveCategory(null);
                }}
              />
              {subtitleTracks.map((track) => (
                <OptionRow
                  key={track.id}
                  label={track.label}
                  active={selectedSubtitleId === track.id}
                  onPress={() => {
                    onSelectSubtitle(track.id);
                    setActiveCategory(null);
                  }}
                />
              ))}
              {!subtitlesLoading && !subtitlesError && !subtitleTracks.length ? (
                <Text size="sm" className="py-2 text-muted-foreground">
                  {tt('pv.noSubtitles')}
                </Text>
              ) : null}
            </VStack>
          )}
        </ScrollView>
    </>
  );

  // Portrait or compact (room) mode: a draggable bottom sheet floating
  // over the whole surface — a 45% sidebar is too narrow in portrait
  // (see `useSheet` above) and the small 16:9 player box can't fit this
  // menu comfortably either.
  if (useSheet) {
    return (
      <SheetFrame visible={visible} onClose={handleClose}>
        <Box className="w-full flex-1 bg-card px-1">{content}</Box>
      </SheetFrame>
    );
  }

  // Standalone fullscreen player: right sidebar with a scrim backdrop.
  return (
    <Box style={StyleSheet.absoluteFill} className="z-50">
      {/* Scrim: closes the drawer (back to the main menu) on tap. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={handleClose}>
        <Box className="h-full w-full bg-background/70" />
      </Pressable>

      <Box className="absolute bottom-0 right-0 top-0 w-[45%] bg-card">
        {content}
      </Box>
    </Box>
  );
};

const ServerChip = ({
  name,
  count,
  active = false,
  onPress,
}: {
  name: string;
  count: number;
  active?: boolean;
  onPress: () => void;
}) => (
  <Focusable
    onPress={onPress}
    className={`rounded-full border px-3.5 py-2 ${
      active
        ? 'border-primary bg-primary/20'
        : 'border-border bg-background/40'
    }`}
    focusedClassName={`border-primary bg-primary/10 ${TV_FOCUS_BORDER_CLASSNAME}`}
  >
    <HStack className="items-center" space="xs">
      <Text
        size="sm"
        className={active ? 'font-semibold text-primary' : 'text-foreground'}
      >
        {name}
      </Text>
      {count > 1 ? (
        <Text size="2xs" className="text-muted-foreground">
          ×{count}
        </Text>
      ) : null}
    </HStack>
  </Focusable>
);

const SettingsSection = ({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) => (
  <VStack space="xs">
    <Text
      size="2xs"
      bold
      className="px-2 uppercase tracking-wide text-muted-foreground"
    >
      {title}
    </Text>
    <VStack className="overflow-hidden rounded-xl bg-background/40">
      {children}
    </VStack>
  </VStack>
);

const SettingsMenuRow = ({
  icon,
  label,
  value,
  onPress,
}: {
  icon: typeof Settings2;
  label: string;
  value: string;
  onPress: () => void;
}) => (
  <Focusable
    onPress={onPress}
    className="flex-row items-center px-3 py-3"
    focusedClassName={`bg-primary/10 ${TV_FOCUS_BORDER_CLASSNAME}`}
  >
    <Icon as={icon} size="sm" className="text-muted-foreground" />
    <Text className="ml-3 flex-1 text-foreground">{label}</Text>
    <Text
      size="sm"
      className="mr-1 text-muted-foreground"
      numberOfLines={1}
    >
      {value}
    </Text>
    <Icon as={ChevronRight} size="sm" className="text-muted-foreground" />
  </Focusable>
);

const OptionRow = ({
  label,
  hint,
  active = false,
  hasTVPreferredFocus,
  onPress,
}: {
  label: string;
  hint?: string;
  active?: boolean;
  hasTVPreferredFocus?: boolean;
  onPress: () => void;
}) => (
  <Focusable
    onPress={onPress}
    hasTVPreferredFocus={hasTVPreferredFocus}
    className={`rounded-md px-3 py-3 ${active ? 'bg-primary/20' : ''}`}
    focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
  >
    <HStack className="items-center justify-between">
      <Text
        className={
          active ? 'font-semibold text-foreground' : 'text-muted-foreground'
        }
      >
        {label}
      </Text>
      {!!hint && (
        <Text size="xs" className="text-muted-foreground">
          {hint}
        </Text>
      )}
    </HStack>
  </Focusable>
);
