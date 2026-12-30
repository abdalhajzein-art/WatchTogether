import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppState,
  BackHandler,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  useWindowDimensions,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useKeyboardHandler } from 'react-native-keyboard-controller';
import { NavigationBar } from 'expo-navigation-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Clapperboard,
  Crown,
  Lock,
  LogOut,
  Reply,
  Send,
  Share2,
  Smile,
  Users,
  Video as VideoIcon,
  VideoOff,
  X,
} from 'lucide-react-native';
import type { ReactVideoSource } from 'react-native-video';
import { useKeepAwake } from 'expo-keep-awake';
import { Box } from '@/components/ui/box';
import { HStack } from '@/components/ui/hstack';
import { VStack } from '@/components/ui/vstack';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { Icon } from '@/components/ui/icon';
import { Image } from '@/components/ui/image';
import { Input, InputField } from '@/components/ui/input';

// Focus-chain ref: gluestack's InputField forwards the ref to the RN
// TextInput at runtime, but its TS prop type mis-declares it as
// TextInputProps (no .focus). This helper bridges the declared type to
// the real instance.
type InputFieldRef = React.ComponentRef<typeof InputField> & {
  focus?: () => void;
};

const SWIPE_REPLY_THRESHOLD = 42;
const SWIPE_REPLY_MAX = 64;

const SwipeableChatRow = memo(function SwipeableChatRow({
  mine,
  onSwipeReply,
  children,
}: {
  mine: boolean;
  onSwipeReply: () => void;
  children: React.ReactNode;
}) {
  const translateX = useSharedValue(0);
  const triggered = useSharedValue(false);
  const onSwipeReplyRef = useRef(onSwipeReply);
  onSwipeReplyRef.current = onSwipeReply;

  const triggerReply = useCallback(() => {
    onSwipeReplyRef.current();
  }, []);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-12, 12])
        .failOffsetY([-10, 10])
        .onStart(() => {
          'worklet';
          triggered.value = false;
        })
        .onUpdate((e) => {
          'worklet';
          const clamped = Math.max(
            -SWIPE_REPLY_MAX,
            Math.min(SWIPE_REPLY_MAX, e.translationX * 0.72),
          );
          translateX.value = clamped;
          if (Math.abs(e.translationX) >= SWIPE_REPLY_THRESHOLD) {
            triggered.value = true;
          }
        })
        .onEnd((e) => {
          'worklet';
          const shouldReply =
            triggered.value || Math.abs(e.translationX) >= SWIPE_REPLY_THRESHOLD;
          translateX.value = withSpring(0, { damping: 20, stiffness: 280 });
          if (shouldReply) {
            runOnJS(triggerReply)();
          }
        })
        .onFinalize(() => {
          'worklet';
          translateX.value = withSpring(0, { damping: 20, stiffness: 280 });
        }),
    [translateX, triggered, triggerReply],
  );

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const iconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateX.value,
      [-SWIPE_REPLY_THRESHOLD, -10, 0, 10, SWIPE_REPLY_THRESHOLD],
      [1, 0.25, 0, 0.25, 1],
      Extrapolation.CLAMP,
    ),
    transform: [
      {
        scale: interpolate(
          translateX.value,
          [-SWIPE_REPLY_THRESHOLD, 0, SWIPE_REPLY_THRESHOLD],
          [1, 0.6, 1],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }));

  return (
    <GestureDetector gesture={panGesture}>
      <Box className="relative justify-center">
        <Reanimated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              ...(mine ? { right: 6 } : { left: 6 }),
              width: 28,
              height: 28,
              borderRadius: 14,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(255,255,255,0.14)',
            },
            iconStyle,
          ]}
        >
          <Icon as={Reply} size="xs" className="text-foreground" />
        </Reanimated.View>
        <Reanimated.View style={rowStyle}>{children}</Reanimated.View>
      </Box>
    </GestureDetector>
  );
});

import { Spinner } from '@/components/ui/spinner';
import { Focusable } from '@/src/components/Focusable';
import { PlayerCore, type EngineQualityOption, type EngineServerGroup } from '@/src/components/player/PlayerCore';
import { RoomContentPicker } from '@/src/components/party/RoomContentPicker';
import { usePartyChat, useWatchParty } from '@/src/hooks/useWatchParty';
import { isGlobalPipActive } from '@/src/services/PartyChatNotifier';
import { TMDBService } from '@/src/services/TMDBService';
import { resolveAllLinks, linkId as engineLinkIdOf } from '@/src/providers/registry';
import { probeFirstHealthy } from '@/src/providers/linkHealth';
import { qualityLabel } from '@/src/providers/quality';
import { buildEngineQualityOptions } from '@/src/utils/unifiedQuality';
import {
  autoPlayableLinks,
  providerDisplayName,
  youtubeManualOnlyContent,
} from '@/src/providers/strategy';
import {
  linkHeaders,
  type ExtractorLink,
  type TmdbMeta,
} from '@/src/providers/types';
import { getLanguage } from '@/src/i18n';
import {
  PARTY_REACTIONS,
  isLobbyContent,
  isPartyReaction,
  isPartyStreamUri,
  predictedHostTime,
  type PartyContent,
} from '@/src/party/protocol';
import { mediaItemFromPartyContent } from '@/src/party/content';
import {
  isChannelPartyContent,
  isYoutubePartyContent,
  liveSourceUriFromContent,
  youtubeSourceUriFromContent,
} from '@/src/party/content';
import {
  youtubeNativeLinkFromUri,
  youtubeProvider,
} from '@/src/providers/arabic/youtube';
import { isYoutubeIdentityUri } from '@/src/utils/youtubeVideoId';
import { isLiveIdentityUri } from '@/src/utils/liveChannelId';
import { liveNativeLinkFromUri } from '@/src/services/LiveTVService';
import {
  cachedSourceToVideoSource,
  loadResolvedSource,
  roomContentKey,
  saveResolvedSource,
} from '@/src/party/roomSourceCache';
import { saveRoomToHistory } from '@/src/party/roomHistory';
import { t, useLanguage } from '@/src/i18n';
import { PARTY_DISPLAY_NAME_MAX } from '@/src/party/displayName';
import { getReleaseDate, getTitle, type Episode, type MediaItem } from '@/src/types';
import { lockPortrait, markFullscreenExit, restoreOrientation, restoreOrientationThen } from '@/src/utils/orientation';
import { useFullscreenOrientation } from '@/src/hooks/useFullscreenOrientation';
import { TV_FOCUS_BORDER_CLASSNAME } from '@/src/utils/tv';
import type { RootStackScreenProps } from '@/src/navigation/types';

const memberCountLabel = (n: number): string =>
  n === 1 ? t('room.online1') : n === 2 ? t('room.online2') : t('room.onlineN', { n });

/**
 * The embedded player is a 3k-line component. A chat line or a keystroke
 * re-renders RoomScreen, but the player's props did not change — memoize
 * it so typing/chatting never re-renders the video surface (the reported
 * "chat makes the room heavy" lag).
 */
const MemoPlayerCore = memo(PlayerCore);

/** A chat line being replied to (the composer shows its banner). */
type ChatReplyTarget = { id?: string; from: string; text: string };

/** What the composer exposes to the room: focus (reply taps use it). */
type ChatComposerHandle = { focus: () => void };

type ChatComposerProps = {
  placeholder: string;
  replyingTo: ChatReplyTarget | null;
  onClearReply: () => void;
  onSend: (text: string, replyTo?: ChatReplyTarget) => void;
  onTyping: (typing: boolean) => void;
  onOpenReactions: () => void;
  inputStyle: StyleProp<TextStyle>;
  bottomInset: number;
  onFocusChange?: (focused: boolean) => void;
};

/**
 * v1.0.21 — CHAT COMPOSER, ISOLATED. The draft text used to live in
 * RoomScreen state: EVERY keystroke re-rendered the whole room screen
 * (header, members row, video card, chat list) on the JS thread — the
 * exact «المؤشر بينزلق و بيخرج من صندوق الكتابة و ارتباكات اللمس
 * أثناء الكتابة» report on mid-range devices. The composer now owns
 * its draft privately: a keystroke re-renders ONLY this small block,
 * the input never unmounts mid-typing, and the cursor keeps its
 * position. The typing throttle (party presence «يكتب الآن…») moved
 * in with it.
 */
const ChatComposer = memo(
  forwardRef<ChatComposerHandle, ChatComposerProps>(function ChatComposer(
    {
      placeholder,
      replyingTo,
      onClearReply,
      onSend,
      onTyping,
      onOpenReactions,
      inputStyle,
      bottomInset,
      onFocusChange,
    },
    ref,
  ) {
    const [draft, setDraft] = useState('');
    const inputRef = useRef<InputFieldRef | null>(null);
    useImperativeHandle(
      ref,
      () => ({ focus: () => inputRef.current?.focus?.() }),
      [],
    );
    const typingActiveRef = useRef(false);
    const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const handleDraftChange = useCallback(
      (text: string) => {
        setDraft(text);
        const hasText = text.trim().length > 0;
        if (hasText && !typingActiveRef.current) {
          typingActiveRef.current = true;
          onTyping(true);
        }
        if (typingTimerRef.current) {
          clearTimeout(typingTimerRef.current);
          typingTimerRef.current = null;
        }
        if (hasText) {
          typingTimerRef.current = setTimeout(() => {
            typingTimerRef.current = null;
            if (typingActiveRef.current) {
              typingActiveRef.current = false;
              onTyping(false);
            }
          }, 2500);
        } else if (typingActiveRef.current) {
          typingActiveRef.current = false;
          onTyping(false);
        }
      },
      [onTyping],
    );

    useEffect(() => {
      return () => {
        if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
        if (typingActiveRef.current) {
          typingActiveRef.current = false;
          onTyping(false);
        }
      };
    }, [onTyping]);

    const sendDraft = useCallback(() => {
      const next = draft.trim();
      if (!next) return;
      const reply = replyingTo ?? undefined;
      // Clear immediately before dispatch so rapid typing/sending never
      // lags or leaves stale characters inside the composer.
      setDraft('');
      onClearReply();
      if (typingTimerRef.current) {
        clearTimeout(typingTimerRef.current);
        typingTimerRef.current = null;
      }
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        onTyping(false);
      }
      onSend(next, reply);
    }, [draft, replyingTo, onClearReply, onSend, onTyping]);

    return (
      <>
        {replyingTo && (
          <HStack className="mx-3 mt-1 items-center justify-between rounded-xl border-r-2 border-primary bg-card/90 px-3 py-1.5">
            <VStack className="min-w-0 flex-1 pr-2">
              <Text size="2xs" bold className="text-primary">
                {t('room.chatReplyPrefix', { from: replyingTo.from })}
              </Text>
              <Text
                size="xs"
                numberOfLines={1}
                className="text-muted-foreground"
              >
                {replyingTo.text}
              </Text>
            </VStack>
            <Pressable onPress={onClearReply} style={{ padding: 4 }}>
              <Icon as={X} size="xs" className="text-muted-foreground" />
            </Pressable>
          </HStack>
        )}
        <HStack
          space="sm"
          className="items-center px-3 pt-2"
          style={{ paddingBottom: Math.max(bottomInset, 10) }}
        >
          <Focusable
            onPress={onOpenReactions}
            className="rounded-full border border-border p-2.5"
            focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
          >
            <Icon as={Smile} size="sm" className="text-muted-foreground" />
          </Focusable>
          <Box className="min-w-0 flex-1">
            <Input className="rounded-2xl border border-border bg-background/60">
              <InputField
                ref={inputRef}
                value={draft}
                onChangeText={handleDraftChange}
                onFocus={() => onFocusChange?.(true)}
                onBlur={() => onFocusChange?.(false)}
                placeholder={placeholder}
                placeholderTextColor="#8c8c8c"
                maxLength={200}
                style={inputStyle}
                // Single-line composer: a growing multiline field made the
                // composer row jump while the keyboard was up (the reported
                // "keyboard and message box misalign" confusion). Enter sends.
                returnKeyType="send"
                submitBehavior="submit"
                blurOnSubmit={false}
                onSubmitEditing={() => sendDraft()}
              />
            </Input>
          </Box>
          <Focusable
            onPress={sendDraft}
            className="rounded-full bg-primary p-2.5"
            focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
          >
            <Icon as={Send} size="sm" className="text-primary-foreground" />
          </Focusable>
        </HStack>
      </>
    );
  }),
);

/**
 * The vertical watch-party room: player on top, chat below — the room's
 * home. The player IS the full PlayerCore (same tools as the standalone
 * fullscreen player: quality, speed, aspect, subtitles, PiP, episodes),
 * embedded in a compact 16:9 box; its maximize button expands the SAME
 * player to fullscreen (no reload, no re-scraping — the instance just
 * grows), and PiP works from the small surface directly. Hosts pick a
 * title from inside the room; guests follow the host's clock.
 */
export const RoomScreen = ({
  route,
  navigation,
}: RootStackScreenProps<'Room'>) => {
  useKeepAwake('w2g-room');
  const { tt } = useLanguage();
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const {
    enabled,
    room,
    role,
    displayName,
    setDisplayName,
    send: sendParty,
    joinRoom,
    leaveRoom,
    endRoom,
    grantControl,
    canControl,
    roomPassword,
    hostNotice,
    memberId,
    getRoomClock,
    // v4.7.0 — room clocks ride server timestamps; readers convert
    // device time through the measured skew (see FirebasePartyClient).
    getServerSkewMs,
    error: partyError,
  } = useWatchParty();
  // Chat is its own context: a new line must re-render the chat list, not the
  // 3k-line PlayerCore sitting above it (the old "heavy chat" lag).
  const chat = usePartyChat();

  const roomNameParam = route.params?.roomName?.trim();
  const roomPasswordParam = route.params?.roomPassword?.trim();
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  // Guest entry (deep link / shared invite): their name + the room's
  // password (prefilled when the invite link carries it).
  const [entryName, setEntryName] = useState(displayName);
  const [entryPassword, setEntryPassword] = useState(roomPasswordParam ?? '');
  // Focus chain for the guest-entry form: name ↦ password (the name
  // field's `next` return key focuses this ref).
  const passwordFieldRef = useRef<InputFieldRef>(null);

  useEffect(() => {
    setEntryName(displayName);
  }, [displayName]);

  /** Arrived via link with no room yet — show the entry sheet. */
  const needsEntry = !!roomNameParam && !room;

  const submitEntry = useCallback(async () => {
    if (!roomNameParam || joining) return;
    const name = entryName.trim();
    if (!name) {
      setJoinError(t('room.err.nameFirst'));
      return;
    }
    const password = entryPassword.trim();
    if (!password) {
      setJoinError(t('room.err.enterPass'));
      return;
    }
    setJoining(true);
    setJoinError(null);
    try {
      await setDisplayName(name);
      // The PASSWORD identifies the room — no room name needed.
      await joinRoom(password);
    } catch (e) {
      setJoinError(
        e instanceof Error ? e.message : t('room.err.joinRoom'),
      );
    } finally {
      setJoining(false);
    }
  }, [
    roomNameParam,
    joining,
    entryName,
    entryPassword,
    setDisplayName,
    joinRoom,
  ]);

  const content = room?.content;
  const lobby = isLobbyContent(content);
  const type: 'movie' | 'tv' = content?.mediaType === 'tv' ? 'tv' : 'movie';
  const season = content?.season;
  const episode = content?.episode;

  const [item, setItem] = useState<MediaItem | null>(null);
  const [source, setSource] = useState<ReactVideoSource | null>(null);
  // Mirror of `source` for async closures (the cache-adopt effect reads it
  // after an await, where the `source` state may be stale).
  const sourceRef = useRef<ReactVideoSource | null>(null);
  const setSourceTracked = useCallback((s: ReactVideoSource | null) => {
    sourceRef.current = s;
    setSource(s);
  }, []);
  const [noSource, setNoSource] = useState(false);
  const [tryingName, setTryingName] = useState<string | null>(null);
  const resolvedRef = useRef(false);
  const [imdbId, setImdbId] = useState<string | null>(null);

  // ------------------------------------------------- provider engine state
  // Every member resolves their OWN stream from the SAME unified engine the
  // solo player uses (all providers, one quality-sorted list). The room
  // only syncs the clock — each member's source and quality stay their own.
  const [engineLinks, setEngineLinks] = useState<ExtractorLink[]>([]);
  const [activeLinkId, setActiveLinkId] = useState<string | null>(null);
  const triedLinkIdsRef = useRef<Set<string>>(new Set());

  const [pickerOpen, setPickerOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false);
  // v1.0.21 — the draft text moved INTO ChatComposer: a keystroke used to
  // re-render this whole screen (the «المؤشر بينزلق» / touch-lag report).
  const composerInputRef = useRef<ChatComposerHandle | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatReplyTarget | null>(null);
  const [activeActionMsg, setActiveActionMsg] = useState<ChatReplyTarget | null>(
    null,
  );
  const QUICK_REACTIONS = useMemo(
    () => ['❤️', '😂', '😮', '👍', '😢', '🔥'],
    [],
  );
  const [fullscreen, setFullscreen] = useState(false);

  // Position to hand to the next PlayerCore mount (link failover or
  // content change) so playback continues instead of restarting.
  const resumeRef = useRef(0);
  // Generation counter for async resolution. A content switch must be able
  // to invalidate an older TMDB/resolver await still in flight — otherwise
  // the old movie's item/links could land on the new room and park the guest
  // on a dead source until they left and rejoined (the reported bug).
  const contentGenRef = useRef(0);

  // ---------------------------------------------------------------- content

  const resetPlayback = useCallback(() => {
    contentGenRef.current += 1;
    resolvedRef.current = false;
    setSourceTracked(null);
    setNoSource(false);
    setTryingName(null);
    setImdbId(null);
    setEngineLinks([]);
    setActiveLinkId(null);
    triedLinkIdsRef.current = new Set();
    rescuedLinksRef.current = [];
    youtubeRescueDoneRef.current = false;
    // v3.3.0 — the new-episode position carry-over: `playerResumeFrom`
    // is Math.max(resumeRef, roomClock), and the protocol already parks
    // the room clock at 0 on an episode/title switch — but resumeRef
    // survived every reset, so the FIRST mount of the NEW episode
    // inherited the OLD episode's position exactly (the reported room
    // bug: every new episode started where the previous one was). A
    // fresh episode starts from ZERO; only link FAILOVER keeps position
    // (tryNextLink re-populates resumeRef on failure).
    resumeRef.current = 0;
  }, []);

  // v4.5.0 — content identity that DISTINGUISHES YouTube uploads (all
  // tmdbId 0; `roomContentKey` carries the videoId) — the applyContent and
  // cache-adopt effects key off this, so switching from one YouTube video
  // to another genuinely re-runs them.
  // v1.0.27 — RETRY NONCE: the no-stream card's Retry used to reset every
  // flag but never re-ran the content applier (the identity effect keyed on
  // contentKey alone) — for YouTube content the engine walk early-returns,
  // so Retry left the room spinning on "Finding stream…" forever. The nonce
  // re-keys the identity effect so applyContent/applyYoutubeContent re-run
  // and PlayerCore remounts fresh.
  const [retryNonce, setRetryNonce] = useState(0);
  const contentKey = content ? roomContentKey(content) : 'lobby';
  // v1.0.35 — the failover remount key reads these (see the player mount):
  // direct media links swap INSIDE PlayerCore; identity sources remount.
  const playerSourceUri =
    source && typeof source === 'object' && typeof source.uri === 'string'
      ? source.uri
      : '';
  const playerSourceIsIdentity =
    isYoutubeIdentityUri(playerSourceUri) ||
    isLiveIdentityUri(playerSourceUri);
  useEffect(() => {
    if (!content) return;
    void applyContent(content);
    // Re-run when the actual title/episode identity changes, or when the
    // user hits Retry on the no-stream card (the nonce re-keys the effect
    // without touching the identity itself).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey, retryNonce]);

  // INSTANT RE-ENTRY (the reported room bug): a member who backed out of
  // the Room screen and returned used to sit through the whole
  // "Finding stream…" resolution again — guests re-buffered from zero to
  // catch up, and a HOST's fresh resolution re-published a new source to
  // the room, visibly stuttering every guest's playback. If a fresh
  // cached source exists for THIS content, adopt it immediately: no
  // resolver run, no publish, and the room clock's position makes the
  // player land exactly where everyone is.
  useEffect(() => {
    if (!content || lobby) return;
    let cancelled = false;
    void (async () => {
      const cached = await loadResolvedSource(content);
      if (cancelled || !cached) return;
      // Somebody resolved in the meantime (this screen, a fast engine
      // cycle, or a guest following the host's source message).
      if (resolvedRef.current || sourceRef.current) return;
      finish(cachedSourceToVideoSource(cached));
    })();
    return () => {
      cancelled = true;
    };
    // `finish` is content/server-keyed; contentKey covers identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey, lobby]);

  // Remember the room on the Rooms tab's previous-rooms list — every
  // device keeps its OWN history (host or guest) with the password it
  // used to get in, so the entry can re-enter.
  useEffect(() => {
    if (!room) return;
    if (!roomPassword) return;
    void saveRoomToHistory(
      room.name || room.code,
      room.content,
      role === 'host',
      roomPassword,
      room.locked,
    );
  }, [room?.code, contentKey, role, roomPassword]);

  // ------------------------------------------------------------- resolution

  const finish = useCallback(
    (s: ReactVideoSource) => {
      if (resolvedRef.current) return;
      resolvedRef.current = true;
      setSourceTracked(s);
      setTryingName(null);
      // Cache the resolved URI for instant re-entry: a member who backs
      // out of the Room screen and returns must NOT go through "Finding
      // stream…" again (guests re-buffer, hosts re-publish and tear every
      // guest's playback down). See roomSourceCache.ts.
      const uri = typeof s.uri === 'string' ? s.uri : null;
      if (content && uri) {
        const headers =
          (typeof s === 'object' && s && 'headers' in s
            ? (s.headers ?? {})
            : {}) as Record<string, string>;
        void saveResolvedSource(content, activeLinkId ?? 'engine', {
          uri,
          kind: s.type === 'm3u8' || uri.includes('.m3u8') ? 'hls' : 'file',
          ...(headers && Object.keys(headers).length ? { headers } : {}),
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [content, activeLinkId],
  );

  /** Play a specific engine link (auto-pick, failover, or drawer pick). */
  const playEngineLink = useCallback(
    (link: ExtractorLink, pinHeight?: number) => {
      setActiveLinkId(engineLinkIdOf(link));
      resolvedRef.current = false;
      setNoSource(false);
      finish({
        uri: link.url,
        type: link.type === 'hls' ? 'm3u8' : undefined,
        headers: linkHeaders(link),
        ...(pinHeight && pinHeight > 0 ? { pinHeight } : {}),
      } as ReactVideoSource);
    },
    [finish],
  );

  /** v4.5.0 — a YouTube upload as room content: NO TMDB item exists and
   *  the provider engine must NOT run — the content itself carries the
   *  videoId that is the room's whole source. Build the tiny
   *  `w2g-youtube://` identity link directly (host and guests alike,
   *  every member derives it from the same content message) and start it
   *  through the same playEngineLink the engine uses, so the quality
   *  drawer chips, the failover contracts and the host's source publish
   * all behave exactly like a scraped link. */
  const applyYoutubeContent = useCallback(
    (next: PartyContent) => {
      resetPlayback();
      const uri = youtubeSourceUriFromContent(next);
      const link = uri ? youtubeNativeLinkFromUri(uri) : null;
      if (!link) {
        setNoSource(true);
        return;
      }
      // A minimal synthetic MediaItem so PlayerCore mounts (it needs an
      // item for its subtitle/watch-next plumbing; id 0 queries nothing
      // useful and nothing else consumes it here).
      const synthetic: MediaItem = {
        id: 0,
        title: next.title,
        overview: '',
        poster_path: null,
        backdrop_path: null,
        release_date: undefined,
        media_type: 'movie',
      };
      setItem(synthetic);
      setEngineLinks([link]);
      playEngineLink(link);
    },
    [resetPlayback, playEngineLink],
  );

  /** v4.6.0 — a live TV channel as room content: same law as the
   *  YouTube lane — NO TMDB item, NO provider engine run. The content
   * carries the channel identity; every member (host and guests)
   * derives the same `w2g-live://channel/<id>` link and plays it
   * through the one native player, which resolves its own feed. */
  const applyChannelContent = useCallback(
    (next: PartyContent) => {
      resetPlayback();
      const uri = liveSourceUriFromContent(next);
      const link = uri ? liveNativeLinkFromUri(uri) : null;
      if (!link) {
        setNoSource(true);
        return;
      }
      // A minimal synthetic MediaItem so PlayerCore mounts (the same
      // id-0 shape the YouTube lane uses; the channel's logo rides as
      // the poster).
      const synthetic: MediaItem = {
        id: 0,
        title: next.title,
        overview: '',
        poster_path: next.posterPath ?? null,
        backdrop_path: null,
        release_date: undefined,
        media_type: 'movie',
      };
      setItem(synthetic);
      setEngineLinks([link]);
      playEngineLink(link);
    },
    [resetPlayback, playEngineLink],
  );

  /** Content application dispatcher — the content effect below runs it on
   *  every identity change (movie/tv episodes, v4.5.0 YouTube picks AND
   *  v4.6.0 live channel picks). */
  const applyContent = useCallback(
    async (next: PartyContent) => {
      if (isLobbyContent(next)) {
        setItem(null);
        resetPlayback();
        return;
      }
      if (isChannelPartyContent(next)) {
        applyChannelContent(next);
        return;
      }
      if (isYoutubePartyContent(next)) {
        applyYoutubeContent(next);
        return;
      }
      resetPlayback();
      // Drop the OLD item before the async TMDB fetch: the engine-resolve
      // effect runs the moment `source` clears, and while it waited it used
      // to resolve the previous title against the new room content — the
      // guest then kept the dead old stream until they left and rejoined.
      setItem(null);
      const gen = contentGenRef.current;
      try {
        const media = await mediaItemFromPartyContent(next);
        // A newer content/episode switch landed while this fetch was out —
        // its result must not clobber the new room.
        if (gen !== contentGenRef.current) return;
        setItem(media);
        if (next.mediaType === 'tv') {
          TMDBService.getTVExternalIds(next.tmdbId)
            .then((res) => {
              if (gen === contentGenRef.current) setImdbId(res.imdb_id ?? null);
            })
            .catch(() => {});
        } else {
          TMDBService.getMovieExternalIds(next.tmdbId)
            .then((res) => {
              if (gen === contentGenRef.current) setImdbId(res.imdb_id ?? null);
            })
            .catch(() => {});
        }
      } catch {
        if (gen !== contentGenRef.current) return;
        setNoSource(true);
      }
    },
    [resetPlayback, applyChannelContent, applyYoutubeContent],
  );

  /**
   * v4.3.0 — THE SAME UPLOAD ON EVERY SCREEN.
   *
   * Direct media links must stay per-device (IP-bound Dailymotion/HLS
   * tokens). A YouTube videoId has no such binding: the host publishes the
   * tiny identity URI and guests adopt it verbatim, then resolve their own
   * native URL. This removes the
   * last watch-party mismatch where two devices could independently rank
   * two different full-episode uploads of the same title. The clock stays
   * the ONLY continuously synced playback state.
   */
  const hostYoutubeUri =
    role === 'guest' &&
    isYoutubeIdentityUri(room?.source?.uri) &&
    isYoutubePartyContent(content)
      ? (() => {
          // The host's `source` can arrive AFTER a newer content message (the
          // poll is eventually consistent). Only adopt an identity that
          // belongs to THIS content — a stale previous-video URI must never
          // yank the guest back to the old upload ("تعذر التشغيل" until
          // they left and rejoined).
          const expected = youtubeSourceUriFromContent(content);
          const uri = room?.source?.uri;
          return expected && uri === expected ? uri : null;
        })()
      : null;
  // v1.0.27 — ENGINE-RESCUE PARITY (the surviving mismatch): for ENGINE
  // content every member runs its own provider walk, and two devices can
  // rank two different rescued YouTube uploads of the same title — the
  // room clock then assumes a shared video that isn't shared ("we're not
  // at the same scene"). When the host's PUBLISHED source is a YouTube
  // identity, the same-upload law below applies to engine content too:
  // a guest with no source yet, or sitting on a DIFFERENT YouTube
  // identity, adopts the host's exact videoId once per (content, uri).
  // A guest with a healthy direct (non-identity) link keeps it.
  const hostEngineYoutubeUri =
    role === 'guest' &&
    !lobby &&
    !isYoutubePartyContent(content) &&
    !isChannelPartyContent(content) &&
    isYoutubeIdentityUri(room?.source?.uri)
      ? (room?.source?.uri ?? null)
      : null;
  const hostUploadUri = hostYoutubeUri ?? hostEngineYoutubeUri;
  // Adopt ONCE per (content, host upload). A later manual pick or failover
  // must not be yanked back to the host's upload forever.
  const adoptedHostYoutubeKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hostUploadUri) return;
    const key = `${contentKey}:${hostUploadUri}`;
    if (adoptedHostYoutubeKeyRef.current === key) return;
    const guestUri =
      typeof sourceRef.current?.uri === 'string'
        ? sourceRef.current.uri
        : null;
    // A native direct file is device-bound and already plays this episode —
    // keep it. Only an absent source or a DIFFERENT YouTube upload is
    // replaced with the host's exact videoId.
    if (guestUri && !isYoutubeIdentityUri(guestUri)) return;
    // Already on the host's exact upload (a re-assert after a remount, or
    // the engine walk landed the same videoId): nothing to adopt.
    if (guestUri === hostUploadUri) {
      adoptedHostYoutubeKeyRef.current = key;
      return;
    }
    const link = youtubeNativeLinkFromUri(hostUploadUri);
    if (!link) return;
    const id = engineLinkIdOf(link);
    adoptedHostYoutubeKeyRef.current = key;
    if (activeLinkId === id) return;
    const clock = getRoomClock();
    resumeRef.current = clock
      ? Math.max(
          0,
          // v4.7.0 timeline: the clock's updatedAt is the DATABASE's time —
          // predict through the measured skew like every other reader, so
          // a drifted guest adopts the host's YouTube upload at the same
          // second the host is on (the raw Date.now() here used to mount a
          // skewed guest a few seconds off until the first follow-seek).
          predictedHostTime(clock, Date.now() + getServerSkewMs()),
        )
      : resumeRef.current;
    triedLinkIdsRef.current.delete(id);
    setEngineLinks((prev) =>
      prev.some((candidate) => engineLinkIdOf(candidate) === id)
        ? prev
        : [...prev, link],
    );
    playEngineLink(link);
  }, [
    hostUploadUri,
    contentKey,
    activeLinkId,
    getRoomClock,
    getServerSkewMs,
    playEngineLink,
  ]);

  /**
   * v4.6.0 — THE SAME CHANNEL ON EVERY SCREEN. The live twin of the
   * adoption law above: the host's channel switch publishes a fresh
   * `w2g-live://channel/<id>` identity; every guest adopts it ONCE
   * per (content, channel) and resolves their own feed. No clock
   * position is carried — a live broadcast rejoins at the live edge.
   */
  const hostLiveUri =
    role === 'guest' && isChannelPartyContent(content)
      ? (() => {
          const expected = liveSourceUriFromContent(content);
          const uri = room?.source?.uri;
          return expected && uri === expected ? uri : null;
        })()
      : null;
  const adoptedHostLiveKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hostLiveUri) return;
    const key = `${contentKey}:${hostLiveUri}`;
    if (adoptedHostLiveKeyRef.current === key) return;
    const guestUri =
      typeof sourceRef.current?.uri === 'string'
        ? sourceRef.current.uri
        : null;
    // A native direct file is device-bound and already playing — keep it.
    // Only an absent source or a DIFFERENT live identity is replaced with
    // the host's exact channel.
    if (guestUri && !isLiveIdentityUri(guestUri)) return;
    const link = liveNativeLinkFromUri(hostLiveUri);
    if (!link) return;
    const id = engineLinkIdOf(link);
    adoptedHostLiveKeyRef.current = key;
    if (activeLinkId === id) return;
    triedLinkIdsRef.current.delete(id);
    resumeRef.current = 0; // live: rejoin at the edge, never a stale clock
    setEngineLinks((prev) =>
      prev.some((candidate) => engineLinkIdOf(candidate) === id)
        ? prev
        : [...prev, link],
    );
    playEngineLink(link);
  }, [hostLiveUri, contentKey, activeLinkId, playEngineLink]);

  /**
   * v1.0.21 — THE HOST'S ENGINE SOURCE ON DESPAIR (the «حلقة تشتغل عندي
   * ومو عند ضيفي» asymmetry, the episode-switch report). For engine
   * content every member runs its OWN provider walk — two devices can
   * land different links, or one lands none. When THIS member's walk
   * dies completely (the honest no-stream card) while the host is
   * already playing a direct source for the same content, adopt the
   * host's exact URL ONCE: a device-bound URL will error and the honest
   * card returns untouched; a shared-CDN URL plays and the room is
   * whole again — no «ماعم بتشغل عندي» chat exchange needed.
   */
  const hostEngineSourceUri =
    !lobby &&
    !isYoutubePartyContent(content) &&
    !isChannelPartyContent(content) &&
    typeof room?.source?.uri === 'string' &&
    isPartyStreamUri(room.source.uri) &&
    !isYoutubeIdentityUri(room.source.uri) &&
    !isLiveIdentityUri(room.source.uri)
      ? room.source.uri
      : null;
  const adoptedHostEngineKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!noSource || !hostEngineSourceUri) return;
    const key = `${contentKey}:${hostEngineSourceUri}`;
    if (adoptedHostEngineKeyRef.current === key) return;
    const src = room?.source;
    if (!src) return;
    adoptedHostEngineKeyRef.current = key;
    const headers: Record<string, string> = {};
    if (src.referer) headers.Referer = src.referer;
    if (src.origin) headers.Origin = src.origin;
    const clock = getRoomClock();
    resumeRef.current = clock
      ? Math.max(0, predictedHostTime(clock, Date.now() + getServerSkewMs()))
      : 0;
    setNoSource(false);
    finish({
      uri: src.uri,
      type: src.kind === 'hls' ? 'm3u8' : undefined,
      ...(Object.keys(headers).length ? { headers } : {}),
    } as ReactVideoSource);
  }, [
    noSource,
    hostEngineSourceUri,
    contentKey,
    room,
    finish,
    getRoomClock,
    getServerSkewMs,
  ]);

  /**
   * v1.0.21 — HONEST PER-DEVICE STATE, BROADCAST. This member reached
   * the no-stream card (or recovered from it): publish it so the OTHER
   * side's room shows the amber chip instead of discovering the failure
   * through chat (the «اي حضار انا ماعم بتشغل عندي» screenshot).
   */
  useEffect(() => {
    if (lobby || !memberId) return;
    if (noSource) {
      sendParty({
        type: 'playbackFailed',
        failed: true,
        contentKey,
      });
    } else if (source) {
      sendParty({ type: 'playbackFailed', failed: false });
    }
  }, [noSource, source, contentKey, lobby, memberId, sendParty]);

  /** v1.0.21 — other members stuck on THIS content's no-stream card. */
  const peersFailedOnContent = useMemo(
    () =>
      (room?.members ?? []).filter(
        (m) =>
          m.id !== memberId &&
          m.playbackFailed != null &&
          m.playbackFailed.contentKey === contentKey,
      ),
    [room?.members, memberId, contentKey],
  );

  // v4.3.0 — YouTube rescue (parity with the solo player): when the walk
  // exhausts every engine link, one search/match pass emits native-stream
  // identities before the room despairs. Rescued links join the walk as
  // first-class candidates; no /player or PO-token lane is involved.
  const rescuedLinksRef = useRef<ExtractorLink[]>([]);
  const youtubeRescueDoneRef = useRef(false);
  // While the rescue runs, `source` is null and `noSource` false — the
  // engine-resolve effect below would fire a FULL provider run in
  // parallel. This flag gates it for the rescue's lifetime.
  const youtubeRescueActiveRef = useRef(false);
  // The room's content year — declared early because both the YouTube
  // rescue lane and the engine-resolve effect need it (see both below).
  const year = (getReleaseDate(item ?? ({} as MediaItem)) || '').split('-')[0];

  /**
   * v1.0.3 — the room's engine meta (the twin of the solo player's
   * providerMeta): feeds the MANUAL-ONLY YOUTUBE filter in the room's
   * auto-pick and failover walk. Bare by design — enrichment happens
   * inside resolveAllLinks, and a missing originalLanguage means the
   * Arabic fleet (the registry's own routing law), which is exactly the
   * fleet whose YouTube results are manual-only.
   */
  const roomMeta = useMemo<TmdbMeta | null>(() => {
    if (!item) return null;
    return {
      tmdbId: item.id,
      imdbId,
      title: getTitle(item),
      year: year ? Number(year) : null,
      mediaType: type,
      season: type === 'tv' ? season : undefined,
      episode: type === 'tv' ? episode : undefined,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, imdbId, type, season, episode, year]);

  const runYoutubeRescue = useCallback(
    (resumeFromSeconds: number) => {
      // v4.5.0 — YouTube CONTENT is already the YouTube lane: a failed
      // identity link means the native resolver exhausted its streams, and
      // re-searching the video's own title as a «فيلم كامل» query would
      // only surface wrong-content noise. Honest empty state instead.
      // v4.6.0 — channel content follows the same honesty: a dead channel
      // (every feed down, fresh index fetched) has no rescue lane.
      if (isYoutubePartyContent(content) || isChannelPartyContent(content)) {
        setNoSource(true);
        return;
      }
      if (youtubeRescueDoneRef.current || !item) {
        setNoSource(true);
        return;
      }
      youtubeRescueDoneRef.current = true;
      youtubeRescueActiveRef.current = true;
      const gen = contentGenRef.current;
      const meta: TmdbMeta = {
        tmdbId: item.id,
        imdbId,
        title: getTitle(item),
        // The release year anchors YouTube's title scoring (scoreResult's
        // ±1-year confirm) — without it the rescue lane weakens matching
        // exactly where wrong-content risk is highest. The solo player
        // always sends it; the room must too.
        year: year ? Number(year) : null,
        mediaType: type,
        season: type === 'tv' ? season : undefined,
        episode: type === 'tv' ? episode : undefined,
      };
      setSourceTracked(null);
      resolvedRef.current = false;
      void youtubeProvider
        .resolveTmdb(meta, (link) => rescuedLinksRef.current.push(link))
        .catch(() => null)
        .then(() => {
          youtubeRescueActiveRef.current = false;
          // The room moved to another title while this search ran — do not
          // land the old rescue links on the new content.
          if (gen !== contentGenRef.current) return;
          const rescued = rescuedLinksRef.current;
          if (!rescued.length) {
            setNoSource(true);
            return;
          }
          // The rescued identities stay visible for the manual button /
          // drawer chips either way.
          setEngineLinks((prev) => [...prev, ...rescued]);
          // v1.0.3 — MANUAL-ONLY YOUTUBE (the «مسلسل سلمى» fake-upload
          // law): the machine never auto-plays a rescued identity for
          // Arabic-fleet content. The no-stream card below carries a
          // conscious "تجربة يوتيوب" button instead — a human tap is the
          // only gate that can verify content.
          if (youtubeManualOnlyContent(meta)) {
            setNoSource(true);
            return;
          }
          resumeRef.current = Math.max(0, resumeFromSeconds);
          const next = rescued.find(
            (link) => !triedLinkIdsRef.current.has(engineLinkIdOf(link)),
          );
          if (next) playEngineLink(next);
          else setNoSource(true);
        });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [item, imdbId, type, season, episode, playEngineLink, content],
  );

  /** Walk the quality-sorted list to the next link that hasn't failed. */
  const tryNextLink = useCallback(
    (resumeFromSeconds: number) => {
      // v1.0.3 — MANUAL-ONLY YOUTUBE: the room's auto walk never lands on
      // a YouTube identity for Arabic-fleet content (the «مسلسل سلمى»
      // fake law); they stay manual picks (the drawer chips / the
      // no-stream card's YouTube button).
      const pool = roomMeta
        ? autoPlayableLinks(
            [...engineLinks, ...rescuedLinksRef.current],
            roomMeta,
          )
        : [...engineLinks, ...rescuedLinksRef.current];
      const next = pool.find(
        (link) => !triedLinkIdsRef.current.has(engineLinkIdOf(link)),
      );
      if (!next) {
        runYoutubeRescue(resumeFromSeconds);
        return;
      }
      resumeRef.current = Math.max(0, resumeFromSeconds);
      playEngineLink(next);
    },
    [engineLinks, playEngineLink, runYoutubeRescue, roomMeta],
  );

  const retryResolution = useCallback(() => {
    contentGenRef.current += 1;
    resolvedRef.current = false;
    setSourceTracked(null);
    setNoSource(false);
    setEngineLinks([]);
    setActiveLinkId(null);
    triedLinkIdsRef.current = new Set();
    rescuedLinksRef.current = [];
    youtubeRescueDoneRef.current = false;
    resumeRef.current = 0;
    setRetryNonce((n) => n + 1);
  }, []);

  const onPlaybackFailed = useCallback(
    (resumeFrom: number) => {
      if (!resolvedRef.current) return;
      if (activeLinkId) triedLinkIdsRef.current.add(activeLinkId);
      tryNextLink(resumeFrom);
    },
    [activeLinkId, tryNextLink],
  );

  /** Distinct quality options for the room player's drawer — shared
   *  unified builder gives the room exact parity with the solo player
   *  (including peeked HLS ladder low rungs). */
  const engineQualities = useMemo<EngineQualityOption[]>(
    () =>
      buildEngineQualityOptions({
        links: engineLinks,
        linkIdOf: engineLinkIdOf,
        includeLadderRungs: true,
        autoLabel: tt('pv.auto'),
        youtubeLabel: tt('src.youtubeEmbed'),
      }),
    [engineLinks, tt],
  );

  /** v2.7.0 — engine results grouped per SERVER for the room player's
   *  drawer chips (same presentation as the solo player). */
  const engineServers = useMemo<EngineServerGroup[]>(() => {
    const byServer = new Map<string, EngineQualityOption[]>();
    for (const link of engineLinks) {
      const options = byServer.get(link.source) ?? [];
      options.push({
        id: engineLinkIdOf(link),
        label:
          link.type === 'youtube'
            ? tt('src.youtubeEmbed')
            : link.quality > 0
              ? qualityLabel(link.quality)
              : tt('src.autoHls'),
        link,
      });
      byServer.set(link.source, options);
    }
    const groups: EngineServerGroup[] = [];
    for (const [key, options] of byServer) {
      groups.push({
        key,
        name: providerDisplayName(key, options[0].link.sourceName),
        count: options.length,
        active: options.some((o) => o.id === activeLinkId),
        best: options[0],
      });
    }
    return groups;
  }, [engineLinks, activeLinkId, tt]);

  // A quality picked from the room player's drawer: swap to that link,
  // resuming near the current playhead. Purely LOCAL — every member streams
  // their own source, and the room clock is untouched (the position carries
  // over, so the sync never notices the swap).
  const handleSelectEngineQuality = useCallback(
    (option: EngineQualityOption, resumeFromSeconds: number) => {
      const currentUri =
        typeof sourceRef.current?.uri === 'string'
          ? sourceRef.current.uri
          : null;
      const currentPin =
        sourceRef.current && typeof sourceRef.current === 'object'
          ? ((sourceRef.current as { pinHeight?: number }).pinHeight ?? 0)
          : 0;
      const nextPin = option.pinHeight ?? 0;
      if (currentUri === option.link.url && currentPin === nextPin) return;
      // A fresh pick clears the failover memory — otherwise a link that
      // failed once (and was marked tried) could never be picked again.
      triedLinkIdsRef.current = new Set();
      resumeRef.current = Math.max(0, resumeFromSeconds);
      playEngineLink(option.link, nextPin > 0 ? nextPin : undefined);
    },
    [playEngineLink],
  );

  // The provider engine resolves: all providers in parallel, links land
  // progressively, the first (best) one plays. Arabic content works in
  // rooms exactly like the solo player.
  const metaKey = item
    ? `${item.id}:${type}:${season ?? 'x'}:${episode ?? 'x'}:${imdbId ?? ''}`
    : '';
  useEffect(() => {
    if (!item || lobby || source || noSource) return;
    // v4.5.0/v4.6.0 — identity lanes (YouTube uploads, live channels)
    // never touch the provider engine: their content already IS the
    // source link (applyYoutubeContent/applyChannelContent set it).
    if (isYoutubePartyContent(content) || isChannelPartyContent(content)) {
      return;
    }
    // A YouTube rescue pass owns this resolution cycle — the provider
    // engine already ran and its links died; re-running it would race
    // the rescue.
    if (youtubeRescueActiveRef.current) return;
    let cancelled = false;
    setTryingName(null);
    const meta: TmdbMeta = {
      tmdbId: item.id,
      imdbId,
      title: getTitle(item),
      year: year ? Number(year) : null,
      mediaType: type,
      season: type === 'tv' ? season : undefined,
      episode: type === 'tv' ? episode : undefined,
    };
    // v1.0.36 — RENDER COALESCING (the «الغرفة كلها يحدث بها ثقل» report):
    // every progressive onLink used to re-render the whole room screen
    // immediately. A 150ms trailing batch keeps the sheet visually live
    // while the JS thread breathes between renders — the keyboard and
    // chat stay responsive exactly while the player grinds its walk.
    let pendingLinks: ExtractorLink[] | null = null;
    let linksFlushTimer: ReturnType<typeof setTimeout> | null = null;
    const flushEngineLinks = () => {
      linksFlushTimer = null;
      if (cancelled || !pendingLinks) return;
      setEngineLinks(pendingLinks);
      pendingLinks = null;
    };
    void resolveAllLinks(meta, {
      userLang: getLanguage() === 'ar' ? 'ar' : 'en',
      onLink: (link, all) => {
        if (cancelled) return;
        // v1.0.36 — THE INSTANT PICK (the 74s-Lucy report; the live
        // simulation measured the verified link landing at +0.5s while
        // the old pipeline kept the room waiting through probe rounds
        // and wave tiers): the FIRST resolve-verified link — a vidrock
        // HLS master the resolve-time peek actually READ (it carries
        // its ladder) — plays the MOMENT it lands. No probe, no walk-end
        // wait, no tier gate. An ABR master starts at its floor on a
        // challenged network, so «البدء بالمنخفضة» holds intrinsically;
        // if it dies at mount, the player's onError walks the pool
        // (cheap since the v1.0.35 no-remount failover).
        if (
          !resolvedRef.current &&
          !sourceRef.current &&
          link.type !== 'youtube' &&
          link.source === 'vidrock' &&
          (link.ladderMinHeight != null ||
            (link.ladderHeights?.length ?? 0) > 0)
        ) {
          playEngineLink(link);
        }
        pendingLinks = all;
        if (!linksFlushTimer) {
          linksFlushTimer = setTimeout(flushEngineLinks, 150);
        }
      },
    })
      .then((result) => {
        if (cancelled) return;
        // v4.3.0 — rooms consume the engine list as-is: direct media
        // URLs for waves 1–2, or a tiny controlled YouTube video
        // identity for wave 3 (resolved to a native HTTP stream).
        setEngineLinks(result.links);
        if (linksFlushTimer) {
          clearTimeout(linksFlushTimer);
          linksFlushTimer = null;
        }
        if (resolvedRef.current || sourceRef.current) return;
        // v1.0.3 — MANUAL-ONLY YOUTUBE: the room's auto-pick never
        // starts a YouTube identity for Arabic-fleet content (the
        // «مسلسل سلمى» fake-upload law). When the engine's only
        // survivors are YouTube rows, the honest no-stream card shows a
        // conscious "تجربة يوتيوب" button instead.
        const candidates = autoPlayableLinks(result.links, meta).filter(
          (link) => !triedLinkIdsRef.current.has(engineLinkIdOf(link)),
        );
        if (!candidates.length) {
          setNoSource(true);
          return;
        }
        // v1.0.36 — FOREIGN: EMISSION IS TRUST. The walk's enriched
        // origin is threaded out for exactly this decision: foreign
        // content starts the first candidate BLIND — no probe storm
        // (each XHR chain starved the JS thread, which is what made the
        // whole room heavy while the player searched), and the player's
        // own onError owns the dead-candidate walk. The Arabic fleet
        // keeps its proven probe-gated pick (the E88 world).
        if (result.originArabic === false) {
          playEngineLink(candidates[0]);
          return;
        }
        // The room plays by the solo player's gate law: probe before the
        // first auto-pick (the same ranged-GET health probe) instead of
        // mounting the first link blindly — a dead top link used to mean
        // black screen → onError → serial failover for every member.
        // Probe the head of the list; if it is all corpses the plain
        // walk (tryNextLink) still offers every link manually.
        void probeFirstHealthy(candidates, 4)
          .catch(() => null)
          .then((healthy) => {
            if (cancelled) return;
            if (resolvedRef.current || sourceRef.current) return;
            const pick = healthy ?? candidates[0];
            if (pick) {
              if (!healthy) triedLinkIdsRef.current.add(engineLinkIdOf(pick));
              playEngineLink(pick);
            }
          });
      })
      .catch(() => {
        if (!cancelled && !resolvedRef.current) setNoSource(true);
      });
    return () => {
      cancelled = true;
      if (linksFlushTimer) clearTimeout(linksFlushTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaKey, lobby, noSource, source, playEngineLink]);

  // -------------------------------------------------------- fullscreen mode

  // The vertical room is deterministic: always portrait on entry (phones),
  // free rotation restored when leaving the room.
  useEffect(() => {
    void lockPortrait();
    return () => {
      void restoreOrientation();
    };
  }, []);

  // Expanding rotates the video to landscape right away; collapsing locks
  // the vertical room back to portrait — the shared `useFullscreenOrientation`
  // hook (same one the solo player's fullscreen toggle uses) owns the lock,
  // the verified retry, the OEM self-heal listener, and the collapse
  // restore. It replaced this screen's hand-rolled copy of the same dance.
  useFullscreenOrientation(fullscreen);

  // FULLSCREEN = IMMERSIVE: hide the Android navigation bar while the
  // embedded player owns the whole screen (same treatment as the solo
  // PlayerScreen). Leaving the gesture/navigation bar visible overlapped
  // the player's bottom controls and swallowed taps meant for them; it
  // also blocked the "tap the edges to show/hide" fullscreen feel. Restored
  // the moment the room collapses back to its vertical layout.
  const navBarRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    if (navBarRestoreTimerRef.current) {
      clearTimeout(navBarRestoreTimerRef.current);
      navBarRestoreTimerRef.current = null;
    }
    if (fullscreen) {
      NavigationBar.setHidden(true);
      return undefined;
    }
    // Restore navigation bar cleanly when exiting fullscreen back to portrait.
    navBarRestoreTimerRef.current = setTimeout(() => {
      navBarRestoreTimerRef.current = null;
      NavigationBar.setHidden(false);
    }, 180);
    return () => {
      if (navBarRestoreTimerRef.current) {
        clearTimeout(navBarRestoreTimerRef.current);
        navBarRestoreTimerRef.current = null;
      }
    };
  }, [fullscreen]);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    return () => {
      NavigationBar.setHidden(false);
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    // The keyboard has no business being open over an expanded player.
    Keyboard.dismiss();
    setFullscreen((f) => !f);
  }, []);

  // The HARDWARE back button collapses an expanded (landscape) room
  // player back to the vertical room instead of leaving the room
  // outright — one press = minimize, a second press = leave (the RN
  // default pop, which the leave dialog/host hand-off flow intercepts
  // on its own). Mirrors the solo player's orientation-aware back.
  useEffect(() => {
    if (!fullscreen) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setFullscreen(false);
      return true;
    });
    return () => sub.remove();
  }, [fullscreen]);

  const displayTitle = useMemo(() => {
    if (lobby || !content) return '';
    return season != null && episode != null
      ? `${content.title} — S${season} E${episode}`
      : content.title;
  }, [lobby, content, season, episode]);

  /** Where the embedded player should start: the live room clock. */
  const playerResumeFrom = useMemo(() => {
    // REF-READ (perf): the live clock no longer lives in `room` STATE (that
    // re-rendered every room-UI consumer at ~1 Hz during playback) — it is
    // kept fresh in a context ref. This memo still only recomputes per
    // PlayerCore mount (content/server change), not per tick.
    const clock = getRoomClock();
    if (!clock) return resumeRef.current;
    // v4.7.0 — SERVER timeline: the clock's stamp is the database's time;
    // "now" converts through the measured skew so a device with a drifted
    // clock rejoins the room at the REAL second everyone is watching.
    return Math.max(
      resumeRef.current,
      predictedHostTime(clock, Date.now() + getServerSkewMs()),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, activeLinkId]);

  // ------------------------------------------------------------------- chat

  const chatData = useMemo(() => [...chat].reverse(), [chat]);

  // v4.7.1 — THE «حدث خطأ غير متوقع» ROOT-CAUSE FIX. This useCallback
  // used to live below the early returns (`!enabled` / `needsEntry` /
  // `!room`), so the hook count changed whenever the branch changed —
  // React throws "Rendered more/fewer hooks than during the previous
  // render" and the error boundary swallowed the WHOLE room screen:
  //   • a guest joining from the entry sheet (room null → set),
  //   • a room dying while the screen was open (room set → null),
  //   • create/join commits landing after the first render (slow
  //     networks — the field's exact report).
  // Hooks must run in the SAME order on EVERY render; the chat row is
  // declared here, above every conditional return, keeping the count
  // stable across all branches (it has no deps, so nothing else moves).
  const toggleMessageReaction = useCallback(
    (messageId: string | undefined, emoji: string) => {
      if (!messageId) return;
      sendParty({ type: 'messageReaction', messageId, emoji });
    },
    [sendParty],
  );

  const renderChatLine = useCallback(
    ({ item: line }: { item: (typeof chat)[number] }) => {
      const mine = line.from === displayName;
      const time = line.at
        ? new Date(line.at).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })
        : null;
      const reactionEntries = Object.entries(line.reactions ?? {});
      const groupedReactions = reactionEntries.reduce<
        Record<string, { count: number; mine: boolean }>
      >((acc, [uid, emoji]) => {
        if (!emoji) return acc;
        if (!acc[emoji]) acc[emoji] = { count: 0, mine: false };
        acc[emoji].count += 1;
        if (uid === memberId) acc[emoji].mine = true;
        return acc;
      }, {});
      const reactionList = Object.entries(groupedReactions);
      const isSelected =
        activeActionMsg != null &&
        ((line.id && activeActionMsg.id === line.id) ||
          (!line.id &&
            activeActionMsg.from === line.from &&
            activeActionMsg.text === line.text));
      return (
        <VStack className={`mb-2 max-w-[86%] ${mine ? 'self-end' : 'self-start'}`}>
          {isSelected && (
            <HStack
              space="xs"
              className={`mb-1 items-center rounded-full border border-border bg-card px-2 py-1 ${
                mine ? 'self-end' : 'self-start'
              }`}
            >
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => {
                    toggleMessageReaction(line.id, emoji);
                    setActiveActionMsg(null);
                  }}
                  style={{ paddingHorizontal: 5, paddingVertical: 2 }}
                >
                  <Text size="md">{emoji}</Text>
                </Pressable>
              ))}
              <Pressable
                onPress={() => {
                  setReplyingTo({
                    id: line.id,
                    from: line.from,
                    text: line.text,
                  });
                  setActiveActionMsg(null);
                  composerInputRef.current?.focus?.();
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.12)',
                }}
              >
                <Text size="xs" bold className="text-foreground">
                  {tt('room.chatReply')}
                </Text>
              </Pressable>
            </HStack>
          )}
          <SwipeableChatRow
            mine={mine}
            onSwipeReply={() => {
              setReplyingTo({
                id: line.id,
                from: line.from,
                text: line.text,
              });
              setActiveActionMsg(null);
              composerInputRef.current?.focus?.();
            }}
          >
          <Pressable
            onLongPress={() =>
              setActiveActionMsg(
                isSelected
                  ? null
                  : { id: line.id, from: line.from, text: line.text },
              )
            }
            delayLongPress={220}
            onPress={() => {
              if (isSelected) setActiveActionMsg(null);
            }}
          >
            <VStack
              style={{
                borderRadius: 16,
                borderBottomRightRadius: mine ? 6 : 16,
                borderBottomLeftRadius: mine ? 16 : 6,
                borderWidth: 1,
                borderColor: mine
                  ? 'rgba(229, 9, 20, 0.42)'
                  : 'rgba(255, 255, 255, 0.12)',
                backgroundColor: mine
                  ? 'rgba(229, 9, 20, 0.20)'
                  : 'rgba(255, 255, 255, 0.08)',
                paddingHorizontal: 14,
                paddingVertical: 8,
                minWidth: 68,
              }}
            >
              {/* v1.0.34 — EVERY bubble carries its sender (the «المرسل
                  ليس له اسم في الرسالة» report): own rows used to render
                  nameless, so every bubble in a solo session was anonymous.
                  Own rows now read «أنت» in the sender color; everyone
                  else keeps their display name as before. */}
              <Text
                size="2xs"
                bold
                className={`mb-0.5 ${
                  mine ? 'text-primary/80' : 'text-muted-foreground'
                }`}
              >
                {mine ? tt('room.you') : line.from}
              </Text>
              {line.replyTo ? (
                <Box className="my-1 rounded-lg border-r-2 border-primary/70 bg-black/30 px-2 py-1">
                  <Text size="2xs" bold className="text-primary">
                    {line.replyTo.from}
                  </Text>
                  <Text
                    size="xs"
                    numberOfLines={1}
                    className="text-muted-foreground"
                    style={styles.chatText}
                  >
                    {line.replyTo.text}
                  </Text>
                </Box>
              ) : null}
              <Text
                size="md"
                className="text-white"
                style={styles.chatText}
              >
                {line.text}
              </Text>
              {time ? (
                <Text
                  size="2xs"
                  style={{
                    color: 'rgba(255,255,255,0.5)',
                    textAlign: mine ? 'right' : 'left',
                    marginTop: 2,
                  }}
                >
                  {time}
                </Text>
              ) : null}
            </VStack>
          </Pressable>
          </SwipeableChatRow>
          {reactionList.length > 0 && (
            <HStack
              space="xs"
              className={`mt-1 flex-wrap ${mine ? 'self-end' : 'self-start'}`}
            >
              {reactionList.map(([emoji, info]) => (
                <Pressable
                  key={emoji}
                  onPress={() => toggleMessageReaction(line.id, emoji)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 3,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: info.mine
                      ? 'rgba(229,9,20,0.75)'
                      : 'rgba(255,255,255,0.18)',
                    backgroundColor: info.mine
                      ? 'rgba(229,9,20,0.22)'
                      : 'rgba(24,24,27,0.8)',
                  }}
                >
                  <Text size="xs">{emoji}</Text>
                  {info.count > 1 && (
                    <Text size="2xs" className="text-foreground">
                      {info.count}
                    </Text>
                  )}
                </Pressable>
              ))}
            </HStack>
          )}
        </VStack>
      );
    },
    [
      displayName,
      memberId,
      activeActionMsg,
      QUICK_REACTIONS,
      toggleMessageReaction,
    ],
  );

  // KEYBOARD-AWARE CHAT ZONE (Android 15 edge-to-edge). Under edge-to-edge
  // the window does NOT resize for the keyboard, so the chat zone is
  // RESHAPED via `paddingBottom = keyboardHeight` — the composer row rides
  // the keyboard's top edge. iOS keeps the classic KeyboardAvoidingView
  // `padding` behavior (it works there).
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  // v1.0.27 — FLUTTER GUARD, generation 3 (the cut hidden thread between
  // the player and the keyboard): attaching the video surface re-dispatches
  // Android window insets, which makes the IME metrics briefly read
  // "0 -> real height" while the user is mid-typing — at the exact moment
  // playback starts. A zero-height event must therefore NEVER be applied
  // while a chat input holds focus: the worklet below ignores it (the
  // visuals never dip), and the JS side HOLDS the commit for a beat
  // (KEYBOARD_HIDE_HOLD_MS) — the flutter's re-show lands inside that
  // window and cancels it, so neither the pad, the upper-block lift nor
  // the measurement freeze ever see the phantom zero. A REAL dismiss
  // commits after the hold (back button keeps input focus on Android),
  // and a focus transition voids any pending commit: a gained focus means
  // the IME is wanted again, a full blur means the real close events
  // drive the values down by themselves.
  const roomComposerFocusedRef = useRef(false);
  const chatDrawerFocusedRef = useRef(false);
  // Combined mirror (room composer OR player chat drawer) — the layout
  // guards below and the flutter hold both read it.
  const composerFocusedRef = useRef(false);
  // Frame-synced UI-thread keyboard metrics via WindowInsetsAnimationCompat
  // (react-native-keyboard-controller): eliminates useNativeDriver:false jank
  // and keeps composer & upper block locked 1:1 with every keyboard frame.
  const kbHeight = useSharedValue(0);
  const kbProgress = useSharedValue(0);
  const kbFocused = useSharedValue(false);
  const KEYBOARD_HIDE_HOLD_MS = 250;
  const keyboardHideHoldRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncKeyboardHeight = useCallback((h: number) => {
    const rounded = Math.round(h);
    setKeyboardHeight((prev) => (prev === rounded ? prev : rounded));
  }, []);
  const cancelKeyboardHideHold = useCallback(() => {
    if (keyboardHideHoldRef.current) {
      clearTimeout(keyboardHideHoldRef.current);
      keyboardHideHoldRef.current = null;
    }
  }, []);
  // The hold expired with no re-show: this was a real dismiss — settle.
  // v1.0.35 — ANIMATED DOWN, never snapped: zeroing the shared values in
  // one frame tore the whole layout down instantly (the close-side
  // double-exposure flash the field recording caught — both layouts
  // composited for a frame). The dismiss now eases out over 200ms.
  const commitHeldKeyboardHide = useCallback(() => {
    cancelKeyboardHideHold();
    kbProgress.value = withTiming(0, { duration: 200 });
    kbHeight.value = withTiming(0, { duration: 200 });
    syncKeyboardHeight(0);
  }, [cancelKeyboardHideHold, syncKeyboardHeight]);
  const scheduleKeyboardHideHold = useCallback(() => {
    cancelKeyboardHideHold();
    keyboardHideHoldRef.current = setTimeout(
      commitHeldKeyboardHide,
      KEYBOARD_HIDE_HOLD_MS,
    );
  }, [cancelKeyboardHideHold, commitHeldKeyboardHide]);
  useEffect(
    () => () => {
      cancelKeyboardHideHold();
    },
    [cancelKeyboardHideHold],
  );
  // v1.0.35 — THE SNAP GUARD (the «ومضة عند فتح الكيبورد» report): IMEs
  // that don't drive WindowInsetsAnimationCompat (several OEM and third-
  // party Arabic keyboards) deliver the whole open/close as ONE progress
  // event — the frame-synced styles then landed as a one-frame hard cut
  // (open) or an instant teardown (close, the double-exposure flash). A
  // single event whose progress jumps more than a third of the range is
  // eased by OUR timing instead; small deltas keep the native 1:1 sync.
  const applyKbFrame = (height: number, progress: number) => {
    'worklet';
    if (Math.abs(progress - kbProgress.value) > 0.35) {
      kbProgress.value = withTiming(progress, { duration: 200 });
      kbHeight.value = withTiming(height, { duration: 200 });
    } else {
      kbProgress.value = progress;
      kbHeight.value = height;
    }
  };
  useKeyboardHandler(
    {
      onStart: (e) => {
        'worklet';
        // A zero while a chat input holds focus is the surface-attach
        // flutter — HOLD the last real metrics, never fall for it.
        if (e.height > 0 || !kbFocused.value) {
          applyKbFrame(e.height, e.progress);
        }
      },
      onMove: (e) => {
        'worklet';
        if (e.height > 0 || !kbFocused.value) {
          applyKbFrame(e.height, e.progress);
        }
      },
      onEnd: (e) => {
        'worklet';
        if (e.height > 0 || !kbFocused.value) {
          applyKbFrame(e.height, e.progress);
        }
        if (e.height > 0) {
          runOnJS(syncKeyboardHeight)(e.height);
          runOnJS(cancelKeyboardHideHold)();
        } else if (kbFocused.value) {
          runOnJS(scheduleKeyboardHideHold)();
        } else {
          runOnJS(syncKeyboardHeight)(0);
        }
      },
    },
    [syncKeyboardHeight, cancelKeyboardHideHold, scheduleKeyboardHideHold],
  );

  // UPPER-BLOCK LIFT ON KEYBOARD (the reported "chat gets squeezed" bug,
  // re-tuned after feedback that the full collapse hid the whole movie):
  // the upper block (header + player + content bar) rises as ONE unit,
  // but by EXACTLY the header strip's height — the header slides fully
  // out of view (clipped by the wrapper) and "drags" the player + content
  // bar up into its place, so the movie STAYS VISIBLE while typing
  // instead of disappearing off-screen. The wrapper gives up exactly that
  // much layout space and the chat zone below absorbs it. The wrapper
  // shrinks its height (JS driver — a layout property) while an inner,
  // FIXED-height layer slides up by the same amount, so the motion reads
  // as one clean block slide. The inner content keeps its measured height
  // the whole time — the <Video> surface never re-layouts, never reloads,
  // never stutters; playback (and the room clock) simply continue, which
  // is exactly what a watch party needs: typing a message must not
  // interrupt the movie. When the keyboard closes, the block eases back
  // down and everything is exactly where it was.
  const [upperBlockHeight, setUpperBlockHeight] = useState<number | null>(null);
  // Natural height of the header strip (its status-bar padding included).
  // Measured via onLayout — transforms do NOT affect onLayout, so this
  // stays the natural value even while the block is slid up.
  const [headerHeight, setHeaderHeight] = useState<number | null>(null);
  const [contentBarHeight, setContentBarHeight] = useState<number>(0);
  const [resolvingSeconds, setResolvingSeconds] = useState(0);
  // Cooldown guard after exiting PiP so transient mid-expansion window
  // metrics never overwrite the real portrait layout heights.
  const pipActivePrevRef = useRef(isGlobalPipActive());
  const pipLayoutCooldownUntilRef = useRef(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && pipActivePrevRef.current) {
        pipLayoutCooldownUntilRef.current = Date.now() + 550;
      }
      pipActivePrevRef.current = isGlobalPipActive();
    });
    return () => sub.remove();
  }, []);
  const keyboardOverlayActive =
    keyboardHeight > 0 &&
    !fullscreen &&
    upperBlockHeight != null &&
    (headerHeight ?? 0) > 0;
  const lastGoodBottomInsetRef = useRef(0);
  const lastGoodTopInsetRef = useRef(0);
  const isPortraitWindow = winHeight >= winWidth;
  const inPipWindow = isGlobalPipActive();
  const inPipCooldown = Date.now() < pipLayoutCooldownUntilRef.current;
  if (fullscreen && !isPortraitWindow && !inPipWindow) {
    lastGoodBottomInsetRef.current = 0;
  } else if (!inPipWindow && !inPipCooldown && isPortraitWindow) {
    if (insets.bottom > 0) lastGoodBottomInsetRef.current = insets.bottom;
    if (insets.top > 0) lastGoodTopInsetRef.current = insets.top;
  }
  const composerBottomInset =
    fullscreen && !isPortraitWindow
      ? insets.bottom
      : insets.bottom > 0
        ? insets.bottom
        : lastGoodBottomInsetRef.current;
  const headerTopInset =
    insets.top > 0 ? insets.top : lastGoodTopInsetRef.current;
  const headerLift = Math.max(0, (headerHeight ?? 0) - headerTopInset);
  const upperBlockOuterStyle = useAnimatedStyle(() => ({
    overflow: 'hidden',
    zIndex: 10,
    transform: [{ translateY: -headerLift * kbProgress.value }],
  }), [headerLift]);
  const upperBlockInnerStyle = useAnimatedStyle(() => ({}), []);
  const headerAnimStyle = useAnimatedStyle(() => ({
    opacity: 1 - kbProgress.value * 0.9,
  }), []);
  const contentBarAnimStyle = useAnimatedStyle(() => ({
    opacity: 1 - kbProgress.value,
    transform: [{ translateY: -Math.min(contentBarHeight, 80) * kbProgress.value * 0.35 }],
  }), [contentBarHeight]);
  const chatLiftInset = composerBottomInset;
  const chatPadStyle = useAnimatedStyle(() => {
    const rawLift = Platform.OS === 'android' ? kbHeight.value : 0;
    // v1.0.34 — THE FLUSH LAW (the «المسافة بين الكيبورد وصندوق الكتابة»
    // report). The clip wrapper (chatClipStyle) already lifts the whole
    // chat zone by the (headerLift + contentBarHeight) strip it reclaims
    // from the fading upper block — the pad used to lift by the FULL
    // keyboard height ON TOP of it, so the composer floated above the
    // keyboard's top edge by exactly that reclaimed strip (the black
    // band in the field report). The pad now subtracts BOTH the
    // composer's own bottom inset and the reclaimed strip, so the sum
    // of the two transforms is exactly the keyboard height and the
    // input row lands flush on the keyboard's top edge:
    //   input bottom = screenBottom − paddingBottom(inset) − [kb − (inset+strip)] − strip = kbTop.
    const strip =
      (chatLiftInset + headerLift + contentBarHeight) * kbProgress.value;
    const flushLift = Math.max(0, rawLift - strip);
    return {
      flex: 1,
      transform: [{ translateY: -flushLift }],
    };
  }, [chatLiftInset, headerLift, contentBarHeight]);
  const chatClipStyle = useAnimatedStyle(() => ({
    flex: 1,
    overflow: 'hidden',
    zIndex: 20,
    transform: [
      {
        translateY: -(headerLift + contentBarHeight) * kbProgress.value,
      },
    ],
  }), [headerLift, contentBarHeight]);

  // v1.0.26 — STABLE composer plumbing (cont.): the focus mirror feeds the
  // keyboard flutter guard, and the PiP-return inset floor keeps the
  // composer above the Android navigation bar even when safe-area values
  // arrive stale after the PiP window expands back (the reported nav-bar
  // covering the writing box). The floor remembers the last healthy
  // portrait bottom inset and uses it whenever the live one collapses
  // while PiP is off.
  // v1.0.27 — the focus mirror is now COMBINED over both chat surfaces:
  // the room composer and the player chat drawer. Either one holding
  // focus means the IME is wanted, so the flutter hold protects typing
  // wherever it happens, and any focus transition voids a pending held
  // commit (a gained focus wants the IME back; a full blur lets the real
  // close events drive the values down by themselves).
  const applyComposerFocusMirror = useCallback(() => {
    const combined =
      roomComposerFocusedRef.current || chatDrawerFocusedRef.current;
    composerFocusedRef.current = combined;
    kbFocused.value = combined;
    cancelKeyboardHideHold();
  }, [cancelKeyboardHideHold]);
  const handleComposerFocusChange = useCallback(
    (focused: boolean) => {
      roomComposerFocusedRef.current = focused;
      applyComposerFocusMirror();
    },
    [applyComposerFocusMirror],
  );
  const handleChatDrawerFocusChange = useCallback(
    (focused: boolean) => {
      chatDrawerFocusedRef.current = focused;
      applyComposerFocusMirror();
    },
    [applyComposerFocusMirror],
  );

  const typingMembers = useMemo(
    () =>
      (room?.members ?? []).filter(
        (m) => m.id !== memberId && m.typing === true,
      ),
    [room?.members, memberId],
  );

  // v1.0.21 — STABLE composer plumbing: the isolated ChatComposer gets
  // identity-stable callbacks so memo() actually holds (typing must not
  // re-render the room, the room must not re-render the composer).
  const sendChatText = useCallback(
    (text: string, replyTo?: ChatReplyTarget) => {
      sendParty({
        type: 'chat',
        text,
        ...(replyTo ? { replyTo } : {}),
      });
    },
    [sendParty],
  );
  const sendTypingState = useCallback(
    (typing: boolean) => {
      sendParty({ type: 'typing', typing });
    },
    [sendParty],
  );
  const clearReplyingTo = useCallback(() => setReplyingTo(null), []);
  const openReactionSheet = useCallback(() => {
    // The emoji sheet overlays the composer — close the text keyboard so
    // the two IMEs never fight.
    Keyboard.dismiss();
    setReactionPickerOpen(true);
  }, []);

  const sendReaction = useCallback(
    (emoji: string) => {
      if (!isPartyReaction(emoji)) return;
      sendParty({ type: 'reaction', emoji });
      setReactionPickerOpen(false);
    },
    [sendParty],
  );

  // ------------------------------------------------------------------ room

  const openPicker = useCallback(() => {
    // Any modal/sheet opening must clear the keyboard first — a keyboard
    // left open behind a native Modal stays visible after the modal
    // closes (the reported "keyboard open when it shouldn't be").
    Keyboard.dismiss();
    // A guest the host GRANTED control may pick too (the permission is
    // the same one that lets them play/pause/seek); everyone else only
    // gets the read-only room, so no browse state is broadcast.
    if (role === 'host' || canControl) sendParty({ type: 'browse' });
    setPickerOpen(true);
  }, [role, canControl, sendParty]);

  const onPickContent = useCallback(
    (next: PartyContent) => {
      setPickerOpen(false);
      if (role === 'host' || canControl) {
        sendParty({ type: 'content', content: next });
      }
    },
    [role, canControl, sendParty],
  );

  const onShare = useCallback(async () => {
    if (!room) return;
    // The invite carries the password — it IS the room's identity; the
    // recipient only types their own name.
    const link = `watchtogether://party/${encodeURIComponent(room.name || room.code)}${
      roomPassword ? `?p=${encodeURIComponent(roomPassword)}` : ''
    }`;
    try {
      await Share.share({
        message: t('room.shareMsg', {
          name: room.name,
          password: roomPassword ?? '',
          link,
        }),
      });
    } catch {
      // ignored
    }
  }, [room, roomPassword]);

  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);

  /** The member who'd inherit the host seat if the host leaves normally
   *  (the longest-standing other member). */
  const hostHeir = useMemo(() => {
    if (!room) return null;
    return room.members.find((m) => m.id !== room.hostId) ?? null;
  }, [room]);

  // Navigation on THIS screen is guarded: async leave/end chains resolve
  // after the screen may already be popping (hardware back racing the
  // dialog buttons, or the `ended` broadcast arriving mid-navigation), and
  // an unguarded second pop crashes / pops the wrong screen.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // ATOMIC exit guard: exactly ONE goBack per screen instance. Two
  // independent paths used to fire for a single room death — the silent
  // room-gone timer (below) AND handleEndForEveryone's
  // `endRoom().finally(exitRoomScreen)` — and endRoom() internally emits
  // `ended`, which nulls the room in the context and arms the timer TOO.
  // Both goBacks executed within the 250ms window → double pop → the
  // crash reported on "خروج وإنهاء للجميع" (and the crash itself
  // interrupted the history-entry cleanup, leaving the ended room stuck
  // in "غرفي"). A one-shot flag makes the second call a no-op.
  const exitedRef = useRef(false);
  const exitRoomScreen = useCallback(() => {
    if (exitedRef.current || !mountedRef.current) return;
    exitedRef.current = true;
    Keyboard.dismiss();
    // v1.0.27 — the portrait restore below must be the LAST orientation
    // word: the still-attached fullscreen self-heal used to see this very
    // portrait lock and re-lock landscape mid-exit — the two locks flapped
    // across the pop + player-release frames (a rotation relayout storm
    // exactly where Android is re-attaching the surface). Suppress the
    // heal for the exit window.
    markFullscreenExit();
    // Restore the immersive-mode chrome BEFORE the pop, not only in the
    // unmount cleanup: leaving from the FULLSCREEN player used to pop
    // with the Android navigation bar still hidden — it re-appeared a
    // beat AFTER the tabs were already revealed, re-flowing the tab bar
    // and every insets consumer underneath (part of the reported
    // "Home re-draws its dimensions after ending a room"). The fullscreen
    // effect's cleanup repeats the call harmlessly.
    if (Platform.OS === 'android') {
      try {
        void NavigationBar.setHidden(false);
      } catch {
        // Not fatal — the fullscreen effect's cleanup repeats the call.
      }
    }
    // POP ONLY AFTER PORTRAIT METRICS SETTLE: every leave/end can start
    // from the FULLSCREEN (landscape) embedded player — a direct goBack()
    // popped the screen while the window still had landscape metrics, so
    // the Main stack underneath rendered at LANDSCAPE dimensions for a
    // few frames before the unmount portrait-restore flipped it back —
    // the reported "Home re-draws its dimensions for split seconds after
    // ending a room". Same treatment the solo player already uses
    // (restoreOrientationThen). On an already-portrait exit the wait is a
    // single orientation poll (~ms) — imperceptible.
    void restoreOrientationThen(() => {
      if (!mountedRef.current) return;
      navigation.goBack();
    });
  }, [navigation]);

  // BACK = TEMPORARY EXIT (the reported "the room gets deleted when I go
  // back without ending it"): popping this screen — hardware back,
  // swipe-back gesture, the header chevron, or the dialog's "Exit and keep
  // the room" — must NOT tear the room down. The watch-party client lives
  // in the app-level context, so the room simply KEEPS RUNNING in the
  // background: presence heartbeats continue, the host's PartySessionBar
  // appears above the tab bar, the Rooms tab shows the active-room card
  // (one tap = navigate('Room', {}) — the cached source makes re-entry
  // instant, see the INSTANT RE-ENTRY effect), and the saved active-room
  // record even offers to restore the session after the app is killed.
  // This was the app's ORIGINAL design (roomHistory.keepOutCurrentRoom,
  // PartySessionBar, activeRoom persistence all exist for exactly this
  // flow — see also the "host who pressed back — temporary exit" note on
  // the Rooms tab); the v2.6.9 unmount auto-leave defeated it: a host who
  // was alone had their room DELETED on every back-press, which is the
  // bug fixed here.
  //
  // Cleanup of actually-dead rooms does NOT depend on that auto-leave:
  // the context's global `ended` broadcast erases the history entry and
  // the active-room record on every connected device, and the Rooms tab
  // sweeps stale entries (and their nodes) via peek-on-focus. A guest who
  // never explicitly leaves simply goes silent on their member entry —
  // PRESENCE_TIMEOUT_MS sweeps it without keeping the room alive (room
  // liveness is the HOST's heartbeat, not any member's).
  //
  // The one thing a temporary exit OWES the room: a HOST who steps out
  // mid-broadcast takes the room's clock source with them (their
  // PlayerCore unmounts — heartbeats stop). The broadcast must NOT die
  // with them: the guests did not step out ("what did the guests do
  // wrong?"). While the broadcast is LIVE, the host publishes ONE final
  // LIVE clock on the way out — the exact extrapolated position, a fresh
  // `updatedAt`, still playing — and the context client's away-host
  // extrapolation (FirebasePartyClient.heartbeatPresence, built for
  // exactly this: "no pause while the host is away, no catch-up jump
  // when they return") keeps advancing that clock every ≤8 s for the
  // whole absence. Guests keep watching seamlessly, and when the host
  // returns the room is wherever the movie really is — playerResumeFrom's
  // predictedHostTime rejoins them right there: no jump, no rewind, no
  // pause. A host who steps out PAUSED leaves the clock parked exactly
  // where they paused it (their own pause is the room's state), and the
  // lobby/browse state has no live clock to hand over. Never on an
  // explicit leave/end — those flows own the room's fate already.
  const leftRef = useRef(false);
  // `role` at MOUNT is stale for members who joined after mount or were
  // handed the host seat later — carry the live value into the cleanup.
  const liveRoleRef = useRef(role);
  liveRoleRef.current = role;
  const publishHostLiveClockOnStepOut = useCallback(() => {
    if (liveRoleRef.current !== 'host') return;
    const clock = getRoomClock();
    // No live broadcast to keep alive (lobby / browsing / never pressed
    // play), or the host's own PAUSE is the room's state — park as-is.
    if (!clock || clock.paused) return;
    // LIVE broadcast: one final publish at the exact live position (the
    // last DB write is ≤ a couple of seconds stale; predictedHostTime
    // closes that gap — through the SERVER timeline, v4.7.0). The write
    // refreshes `updatedAt`, so every reader — the guest players' follow
    // logic, a joining guest's resume point, the returning host's
    // playerResumeFrom — extrapolates the CORRECT position from this
    // instant, until the away-host extrapolation takes over (~12 s later,
    // then every ≤8 s).
    sendParty({
      type: 'play',
      positionSeconds: predictedHostTime(
        clock,
        Date.now() + getServerSkewMs(),
      ),
    });
  }, [sendParty, getRoomClock, getServerSkewMs]);
  useEffect(() => {
    return () => {
      Keyboard.dismiss();
      // Explicit exit paths (leave dialog / end-for-everyone / the room
      // dying) settle the room themselves — the one-shot flags below keep
      // exactly one room-exit call per screen mount (the v2.6.10/2.6.11
      // crash chain). Everything else is a TEMPORARY EXIT: no leave — if
      // the broadcast was LIVE, one final live-clock publish hands it to
      // the room so the guests' stream keeps running until the host is
      // back; if it was paused, it stays parked where the host left it.
      if (leftRef.current || exitedRef.current) return;
      publishHostLiveClockOnStepOut();
    };
    // sendParty/getRoomClock identities are stable (context useCallback
    // with no deps); liveRoleRef carries the live role into the cleanup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // PiP DISMISSAL = the BACK BUTTON's TEMPORARY EXIT (the reported gap:
  // closing the floating window must never pause the broadcast — "اغلاقي
  // لل pip يكون على حساب نفسي فقط"). PlayerCore detects the dismissal
  // (the native pause landing while the app is backgrounded, right after
  // the PiP-exit callback) and calls this. A HOST first hands the room ONE
  // final LIVE clock — the same step-out publish the back button's unmount
  // performs, here EXPLICITLY because exitRoomScreen's one-shot `exitedRef`
  // would otherwise make the unmount cleanup skip it — then everyone takes
  // the exact back-button path: the screen pops, presence keeps running in
  // the app-level client, the away-host extrapolation keeps the clock
  // advancing for the guests, the session bar + Rooms card offer one-tap
  // return, and playerResumeFrom rejoins at the live moment. A GUEST just
  // pops (their player never owned the clock); an already-PAUSED room
  // stays parked (publishHostLiveClockOnStepOut checks clock.paused — the
  // host's explicit pause IS the room's state); a lobby has no live clock
  // to hand over and exits silently.
  const handlePipDismissalExit = useCallback(() => {
    // Drop fullscreen FIRST — a no-op when already windowed — then the
    // host's final live-clock handover, then the deferred pop below. (The
    // self-heal ignores PiP transitions and the exit window:
    // useFullscreenOrientation's guards read exactly this pair.)
    setFullscreen(false);
    publishHostLiveClockOnStepOut();
    requestAnimationFrame(() => {
      exitRoomScreen();
    });
  }, [fullscreen, publishHostLiveClockOnStepOut, exitRoomScreen]);

  // The room died while this screen was showing it (host ended it, the
  // node vanished, `ended` broadcast). The old flow flipped `room` to null
  // and rendered the "The room has ended" card for a moment until the
  // caller's goBack landed — a self-dismissing screen with a Back button
  // nobody needed to press. Instead: leave silently the moment the room
  // is gone. We were IN a room (roomRef saw it) — that's the only case
  // where null means "ended", not "still joining".
  const wasInRoomRef = useRef(false);
  useEffect(() => {
    if (room) {
      wasInRoomRef.current = true;
      return;
    }
    if (!wasInRoomRef.current) return;
    wasInRoomRef.current = false;
    const timer = setTimeout(exitRoomScreen, 250);
    return () => clearTimeout(timer);
  }, [room, exitRoomScreen]);

  const handleLeave = useCallback(() => {
    // The keyboard must not outlive the room UI.
    Keyboard.dismiss();
    // Hosts choose explicitly: end the room for everyone, or hand it
    // over to the next member. Guests simply step out.
    if (role === 'host') {
      setLeaveDialogOpen(true);
      return;
    }
    // GUESTS: navigate FIRST, settle the room in the background. The old
    // leaveRoom().finally(goBack) order kept this screen mounted across the
    // whole REST hand-off — and the room flipping null mid-await re-rendered
    // a tearing-down tree (player unmount + dialog unmount + chat unmount)
    // while later continuations still touched it. Getting the user OUT of
    // the screen before the room state starts churning is the deterministic
    // crash fix; the background leave is idempotent (client one-shot).
    leftRef.current = true;
    exitRoomScreen();
    void leaveRoom().catch(() => {});
  }, [role, leaveRoom, exitRoomScreen]);

  const handleEndForEveryone = useCallback(() => {
    setLeaveDialogOpen(false);
    // END-FOR-EVERYONE: navigate IMMEDIATELY; the node deletion + history
    // sweep continue in the background. The old await-then-navigate order
    // held this screen open through endRoom()'s 'ended' emit — which nulls
    // the room in the context and unmounts the player WHILE endRoom's own
    // REST calls were still in flight — then the goBack raced the state
    // churn. That teardown storm is the crash on "خروج وإنهاء للجميع".
    //
    // THE v2.6.10 REGRESSION THIS REPAIRS: this handler ALSO set
    // `exitedRef.current = true` BEFORE calling exitRoomScreen() — which
    // made exitRoomScreen() itself a NO-OP (its one-shot guard returns
    // immediately), so NO navigation ever happened. The screen stayed
    // mounted through the whole endRoom() teardown (player unmounting
    // mid-flight, 'ended' flipping room state under a live tree), the
    // user was stranded on a dead "room ended" card, and the teardown
    // storm crashed the app. exitRoomScreen() sets the flag ITSELF,
    // atomically, right before goBack() — the silent room-gone timer
    // below then can't double-pop either (it checks the same flag).
    leftRef.current = true;
    exitRoomScreen();
    void endRoom().catch(() => {});
  }, [endRoom, exitRoomScreen]);

  const handleLeaveWithTransfer = useCallback(() => {
    setLeaveDialogOpen(false);
    // Same navigate-first order as the guest leave above.
    leftRef.current = true;
    exitRoomScreen();
    void leaveRoom().catch(() => {});
  }, [leaveRoom, exitRoomScreen]);

  // Host picks episodes via PlayerCore's drawer → party episode switch.
  const handleSelectEpisode = useCallback(
    (_season: number, ep: Episode) => {
      // v4.7.2 — reset the local player NOW, not when the content echo
      // arrives. Until the echo lands (poll latency + network RTT), the
      // OUTGOING player stays mounted and its 2 s heartbeats keep writing
      // the OLD episode's position over the clock the 'episode' message
      // just parked at 0 — the next mount then inherited the stale number:
      // the new episode started where the old one was, or past its end
      // entirely (the video loaded but never started). Unmounting the old
      // player in the same commit stops the beats at their source; the
      // echo's applyContent re-runs resetPlayback harmlessly.
      resetPlayback();
      sendParty({ type: 'episode', season: _season, episode: ep.episode_number });
    },
    [resetPlayback, sendParty],
  );

  // --------------------------------------------------------------- joining

  if (!enabled) {
    return (
      <Box className="flex-1 items-center justify-center bg-background px-8">
        <Icon as={Users} size="xl" className="mb-3 text-muted-foreground" />
        <Text bold className="text-foreground">
          {tt('rooms.disabledShort')}
        </Text>
        <Text size="sm" className="mt-2 text-center text-muted-foreground">
          {tt('rooms.disabledHint')}
        </Text>
        <Focusable
          onPress={() => navigation.goBack()}
          className="mt-5 rounded-md border border-border px-5 py-2"
          focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
        >
          <Text className="text-foreground">{tt('room.back')}</Text>
        </Focusable>
      </Box>
    );
  }

  if (needsEntry) {
    return (
      <Box className="flex-1 justify-center bg-background px-6">
        <VStack space="md">
          <HStack space="sm" className="items-center">
            <Icon as={Lock} className="text-primary" />
            <VStack className="min-w-0 flex-1">
              <Text bold size="lg" className="text-foreground" numberOfLines={1}>
                {tt('room.roomQuote', { name: roomNameParam })}
              </Text>
              <Text size="xs" className="text-muted-foreground">
                {tt('room.enterCreds')}
              </Text>
            </VStack>
          </HStack>
          <VStack space="xs">
            <Text size="sm" className="text-muted-foreground">
              {tt('rooms.yourName')}
            </Text>
            <Input>
              <InputField
                value={entryName}
                onChangeText={setEntryName}
                placeholder={tt('rooms.nameHint')}
                autoCorrect={false}
                maxLength={PARTY_DISPLAY_NAME_MAX}
                editable={!joining}
                // Form chain (no "Done" key anywhere — see the chat input
                // note): name → password → join. `next` moves focus to the
                // password field; the password field's `go` submits.
                returnKeyType="next"
                onSubmitEditing={() => passwordFieldRef.current?.focus?.()}
              />
            </Input>
          </VStack>
          <VStack space="xs">
            <Text size="sm" className="text-muted-foreground">
              {tt('room.passwordLabel')}
            </Text>
            <Input>
              <InputField
                ref={passwordFieldRef}
                value={entryPassword}
                onChangeText={setEntryPassword}
                placeholder={tt('rooms.passHostHint')}
                secureTextEntry
                autoCorrect={false}
                maxLength={64}
                editable={!joining}
                returnKeyType="go"
                onSubmitEditing={() => void submitEntry()}
              />
            </Input>
          </VStack>
          {!!joinError && (
            <Text size="sm" className="text-destructive">
              {joinError}
            </Text>
          )}
          <HStack space="sm" className="justify-end">
            <Focusable
              onPress={() => navigation.goBack()}
              className="rounded-md border border-border px-4 py-2"
              focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
            >
              <Text className="text-foreground">{tt('rooms.cancel')}</Text>
            </Focusable>
            <Focusable
              onPress={() => void submitEntry()}
              className="flex-row items-center gap-2 rounded-md bg-primary px-4 py-2"
              focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
            >
              {joining ? <Spinner size="small" color="#ffffff" /> : null}
              <Text bold className="text-primary-foreground">
                {joining ? tt('rooms.joining') : tt('rooms.enter')}
              </Text>
            </Focusable>
          </HStack>
        </VStack>
      </Box>
    );
  }

  if (!room) {
    return (
      <Box className="flex-1 items-center justify-center bg-background px-8">
        <Icon as={Users} size="xl" className="mb-3 text-muted-foreground" />
        <Text bold className="text-foreground">
          {joinError ? joinError : tt('room.ended')}
        </Text>
        <Text size="sm" className="mt-2 text-center text-muted-foreground">
          {joinError
            ? tt('room.err.checkName')
            : tt('room.err.hostClosed')}
        </Text>
        <Focusable
          onPress={() => navigation.goBack()}
          className="mt-5 rounded-md border border-border px-5 py-2"
          focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
        >
          <Text className="text-foreground">{tt('room.back')}</Text>
        </Focusable>
      </Box>
    );
  }

  // ------------------------------------------------------------ main render

  const resolving =
    !lobby && !source && !noSource && (tryingName != null || item != null);
  useEffect(() => {
    if (!resolving) {
      setResolvingSeconds(0);
      return undefined;
    }
    const started = Date.now();
    const id = setInterval(() => {
      setResolvingSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [resolving, contentKey]);
  const waitingForHost = role === 'guest' && (lobby || room.browsing);
  const poster = content?.posterPath
    ? // v4.5.0 — YouTube content carries an ABSOLUTE ytimg thumbnail, not
      // a TMDB path; render those verbatim.
      (/^https?:\/\//i.test(content.posterPath)
        ? content.posterPath
        : TMDBService.getImageUrl(content.posterPath, 'w500'))
    : null;

  return (
    <Box className="flex-1 bg-background">
      {!fullscreen && headerTopInset > 0 && (
        <Box
          pointerEvents="none"
          className="bg-background"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: headerTopInset,
            zIndex: 30,
          }}
        />
      )}
      <VStack className="flex-1">
      {/* ---------------- collapsible upper block ------------------------ */}
      {/* While the chat keyboard is open, the header slides fully out of
          view and pulls the player + content bar up into its place
          (`blockSlideUp` = exactly the header-strip height) — the movie
          stays visible while typing. The wrapper below shrinks its layout
          height by the same amount in the same animation, handing exactly
          that strip of space to the chat. In fullscreen the wrappers
          become plain flex:1 — the player keeps the SAME tree position in
          both states, so expanding never reloads the video. */}
      <Reanimated.View
        style={fullscreen ? styles.upperFlex : upperBlockOuterStyle}
        // box-none while lifted: the block is display-only during typing —
        // the transparent Pressable rendered after the content catches
        // every tap on the visible video strip as "close the keyboard".
        pointerEvents={keyboardOverlayActive ? 'box-none' : 'auto'}
      >
        <Reanimated.View
          style={fullscreen ? styles.upperFlex : upperBlockInnerStyle}
          onLayout={(e) => {
            // Measure the NATURAL block height only (portrait, keyboard
            // closed — the inner height is pinned otherwise anyway).
            if (
              !fullscreen &&
              !isGlobalPipActive() &&
              Date.now() >= pipLayoutCooldownUntilRef.current
            ) {
              // Ignore stale landscape measurements fired mid-rotation back to portrait.
              if (winHeight < winWidth) return;
              const h = e.nativeEvent.layout.height;
              // Never accept a measurement while the keyboard is open OR a
              // chat input holds focus — not an update, not even a
              // first-time latch: a first latch landing mid-typing used to
              // snap the block up under the user's thumbs at the exact
              // moment playback mounted the video surface (the focus leg
              // covers the flutter window before the height re-latches).
              if (keyboardHeight > 0 || composerFocusedRef.current) return;
              setUpperBlockHeight((prev) =>
                prev === h || h < 120 ? prev : h,
              );
            }
          }}
        >
        {/* header: leave · room name · share (hidden while the embedded
            player is expanded — the player owns the whole screen then). */}
        {!fullscreen && (
        <Reanimated.View style={headerAnimStyle}>
        <HStack
          space="sm"
          className="items-center justify-between px-4 pb-1"
          style={{ paddingTop: Math.max(headerTopInset, 12) }}
          onLayout={(e) => {
            // Natural header-strip height — the exact distance the whole
            // block lifts while the chat keyboard is open (see
            // `headerHeight` above).
            if (
              isGlobalPipActive() ||
              Date.now() < pipLayoutCooldownUntilRef.current ||
              keyboardHeight > 0 ||
              composerFocusedRef.current
            ) {
              return;
            }
            if (winHeight < winWidth) return;
            const h = e.nativeEvent.layout.height;
            setHeaderHeight((prev) =>
              prev === h || h < 28 ? prev : h,
            );
          }}
        >
        <Focusable
          onPress={handleLeave}
          className="flex-row items-center rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5"
          focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
        >
          <Icon as={LogOut} size="sm" className="text-destructive" />
          <Text size="sm" bold className="text-destructive">
            {tt('room.leave')}
          </Text>
        </Focusable>
        <VStack className="items-center">
          <HStack space="xs" className="items-center">
            {room.locked ? (
              <Icon as={Lock} size="sm" className="text-muted-foreground" />
            ) : null}
            <Heading size="xl" bold className="max-w-56 text-foreground" numberOfLines={1}>
              {room.name || room.code}
            </Heading>
          </HStack>
          <Text size="2xs" className="text-muted-foreground">
            {role === 'host' ? tt('room.youHost') : tt('room.youGuest')} ·{' '}
            {memberCountLabel(room.members.length)}
          </Text>
        </VStack>
        <HStack space="xs" className="items-center">
          <Focusable
            onPress={() => {
              // The keyboard must not leak under the members sheet.
              Keyboard.dismiss();
              setMembersOpen(true);
            }}
            className="rounded-md border border-border px-3 py-2"
            focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
          >
            <HStack space="xs" className="items-center">
              <Icon as={Users} size="sm" className="text-foreground" />
              <Text size="xs" bold className="text-foreground">
                {room.members.length}
              </Text>
            </HStack>
          </Focusable>
          <Focusable
            onPress={() => {
              Keyboard.dismiss();
              void onShare();
            }}
            className="rounded-md border border-border px-3 py-2"
            focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
          >
            <Icon as={Share2} size="sm" className="text-foreground" />
          </Focusable>
        </HStack>
      </HStack>
        </Reanimated.View>
        )}

        {/* ---------------------------- player zone ------------------------ */}
        {/* Same PlayerCore instance in both states — expanding just grows
            the box (header/chat unmount), so the video never reloads. */}
        <Box
          className={
            fullscreen
              ? 'w-full flex-1 overflow-hidden bg-black'
              : 'w-full overflow-hidden bg-black'
          }
          style={fullscreen ? undefined : styles.playerBox}
        >
          {source && item ? (
            <MemoPlayerCore
              // v1.0.35 — NO-REMOUNT FAILOVER (the «التطبيق ثقيل + يحاول
              // كثيراً» report): every failover candidate used to remount
              // the WHOLE player — surface teardown, buffer loss, drawer
              // rebuild, subtitle loss — one full native churn per dead
              // candidate, exactly while the walk was grinding through
              // them. PlayerCore accepts a new `source` prop natively
              // (the inner <Video> remounts on its own uri key: fresh
              // connection), so a DIRECT-link swap keeps this component
              // alive. Identity sources (the host's YouTube videoId
              // adoption / live channels) still remount — their resolve
              // funnel owns mount-scoped state — and a content switch
              // always remounts.
              key={`${contentKey}-${
                playerSourceIsIdentity
                  ? `${activeLinkId ?? 'auto'}-${playerSourceUri}`
                  : 'direct'
              }`}
              source={source}
              title={displayTitle || getTitle(item)}
              {...(season != null && episode != null
                ? { subtitle: `S${season} E${episode}` }
                : {})}
              item={item}
              season={season}
              episode={episode}
              imdbId={imdbId}
              resumeFrom={playerResumeFrom > 1 ? playerResumeFrom : undefined}
              onBack={fullscreen ? toggleFullscreen : undefined}
              onLeaveParty={handleLeave}
              onPipDismissalExit={handlePipDismissalExit}
              onChatInputFocusChange={handleChatDrawerFocusChange}
              onSelectEpisode={
                type === 'tv' && (role === 'host' || canControl)
                  ? handleSelectEpisode
                  : undefined
              }
              engineQualities={engineQualities}
              engineServers={engineServers}
              activeEngineLinkId={activeLinkId}
              onSelectEngineQuality={handleSelectEngineQuality}
              onPlaybackFailed={onPlaybackFailed}
              compact={!fullscreen}
              fullscreen={fullscreen}
              onToggleFullscreen={toggleFullscreen}
            />
          ) : waitingForHost ? (
            <VStack className="flex-1 items-center justify-center px-6">
              <Spinner size="large" color="#E50914" />
              <Text bold className="mt-3 text-foreground">
                {room.browsing ? tt('room.browsing') : tt('room.waitingHost')}
              </Text>
              <Text size="xs" className="mt-1 text-center text-muted-foreground">
                {tt('room.autoStart')}
              </Text>
            </VStack>
          ) : noSource ? (
            <VStack className="flex-1 items-center justify-center px-6">
              <Icon as={VideoOff} size="xl" className="text-muted-foreground" />
              <Text bold className="mt-3 text-foreground">
                {tt('room.noStream')}
              </Text>
              {/* v1.0.3 — MANUAL-ONLY YOUTUBE: when the engine's only
                  survivors are YouTube identities (the «مسلسل سلمى»
                  fake-upload law), the machine refused to auto-play
                  them. Offer them as a CONSCIOUS pick with an honest
                  "verify the content" warning — a human tap is the only
                  gate that can tell a bait upload from the real episode. */}
              {engineLinks.some((l) => l.type === 'youtube') && (
                <Text size="xs" className="mt-2 text-center text-muted-foreground">
                  {tt('room.ytManualHint')}
                </Text>
              )}
              <HStack space="sm" className="mt-4">
                <Focusable
                  onPress={retryResolution}
                  className="rounded-md bg-primary px-4 py-2"
                  focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                >
                  <Text bold className="text-primary-foreground">
                    {tt('room.retry')}
                  </Text>
                </Focusable>
                {(role === 'host' || canControl) && (
                  <Focusable
                    onPress={openPicker}
                    className="rounded-md border border-border px-4 py-2"
                    focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                  >
                    <Text className="text-foreground">{tt('room.pickOther')}</Text>
                  </Focusable>
                )}
              </HStack>
              {engineLinks.some((l) => l.type === 'youtube') && (
                <Focusable
                  onPress={() => {
                    // A conscious YouTube pick: play the first rescued
                    // identity on THIS device (per-device source law).
                    const pick = engineLinks.find(
                      (l) =>
                        l.type === 'youtube' &&
                        !triedLinkIdsRef.current.has(engineLinkIdOf(l)),
                    );
                    if (!pick) return;
                    triedLinkIdsRef.current.delete(engineLinkIdOf(pick));
                    playEngineLink(pick);
                  }}
                  className="mt-3 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2"
                  focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                >
                  <Text size="sm" bold className="text-destructive">
                    {tt('room.ytManualButton', {
                      n: engineLinks.filter((l) => l.type === 'youtube').length,
                    })}
                  </Text>
                </Focusable>
              )}
            </VStack>
          ) : lobby ? (
            <VStack className="flex-1 items-center justify-center px-6">
              <Focusable
                onPress={role === 'host' || canControl ? openPicker : undefined}
                className="mb-3 rounded-full bg-background/60 p-5"
                focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
              >
                <Icon
                  as={role === 'host' || canControl ? Clapperboard : VideoIcon}
                  size="xl"
                  className={
                    role === 'host' || canControl
                      ? 'text-foreground'
                      : 'text-muted-foreground'
                  }
                />
              </Focusable>
              <Text bold size="lg" className="text-foreground">
                {tt('room.noVideo')}
              </Text>
              <Text size="sm" className="mt-1 text-center text-muted-foreground">
                {role === 'host' || canControl
                  ? tt('room.hostPickHint')
                  : tt('room.guestPickHint')}
              </Text>
            </VStack>
          ) : resolving ? (
            <VStack className="flex-1 items-center justify-center px-6">
              <Spinner size="large" color="#E50914" />
              <Text className="mt-3 text-center text-muted-foreground">
                {tryingName ? tt('room.tryingVia', { server: tryingName }) : tt('room.findingStream')}
                {resolvingSeconds >= 3 ? ` · ${resolvingSeconds}s` : ''}
              </Text>
              {engineQualities.length > 0 && (
                <Text size="xs" className="mt-1 text-muted-foreground">
                  {tt('src.qualitiesReady', { n: String(engineQualities.length) })}
                </Text>
              )}
              {resolvingSeconds >= 10 && (
                <HStack space="sm" className="mt-3">
                  <Focusable
                    onPress={retryResolution}
                    className="rounded-md bg-primary/90 px-3 py-1.5"
                    focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                  >
                    <Text size="xs" bold className="text-primary-foreground">
                      {tt('room.retry')}
                    </Text>
                  </Focusable>
                  {(role === 'host' || canControl) && (
                    <Focusable
                      onPress={openPicker}
                      className="rounded-md border border-border bg-background/80 px-3 py-1.5"
                      focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                    >
                      <Text size="xs" className="text-foreground">
                        {tt('room.pickOther')}
                      </Text>
                    </Focusable>
                  )}
                </HStack>
              )}
            </VStack>
          ) : null}
        </Box>

        {/* -------------------------- content bar -------------------------- */}
        {!fullscreen && (
        <Reanimated.View
          style={contentBarAnimStyle}
          onLayout={(e) => {
            if (isGlobalPipActive() || keyboardHeight > 0 || composerFocusedRef.current) return;
            const h = e.nativeEvent.layout.height;
            if (h > 0) setContentBarHeight((prev) => (prev === h ? prev : h));
          }}
        >
        <HStack space="sm" className="items-center px-3 py-2">
          <Box className="h-12 w-9 overflow-hidden rounded bg-muted">
            {poster ? (
              <Image
                source={{ uri: poster }}
                alt={content?.title ?? ''}
                resizeMode="cover"
                className="h-full w-full"
              />
            ) : null}
          </Box>
          <VStack className="min-w-0 flex-1">
            <Text bold numberOfLines={1} className="text-foreground">
              {lobby
                ? tt('room.newChatRoom')
                : (content?.title ?? '—')}
            </Text>
            {!lobby && (
              <Text size="xs" className="text-muted-foreground">
                {isChannelPartyContent(content)
                  ? tt('tv.channel')
                  : isYoutubePartyContent(content)
                    ? tt('yt.videoLabel')
                    : type === 'tv' && season != null && episode != null
                      ? tt('room.seasonEpisode', { s: season, e: episode })
                      : type === 'tv'
                        ? tt('media.tv')
                        : tt('media.movie')}
                {' · ' +
                  (engineQualities.find((q) => q.id === activeLinkId)
                    ?.label ?? '')}
              </Text>
            )}
          </VStack>
          {(role === 'host' || canControl) && (
            <Focusable
              onPress={openPicker}
              className="rounded-md border border-border px-3 py-1"
              focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
            >
              <Text size="xs" className="text-foreground">
                {lobby ? tt('room.pick') : tt('room.change')}
              </Text>
            </Focusable>
          )}
        </HStack>
        </Reanimated.View>
        )}
        </Reanimated.View>
        {/* Display-only mini-player while typing: the video keeps playing
            behind this transparent catcher, and tapping anywhere on the
            visible block — the natural "close the keyboard" gesture —
            dismisses the keyboard and eases the header back down, instead
            of firing player controls or the content picker mid-typing.
            v1.0.34 — ALWAYS MOUNTED (the «رمشة في الشاشة» report): this
            catcher used to MOUNT mid-transition, the instant the JS
            keyboardHeight state landed — one full-screen view popping in
            over the frame-synced animation read as a blink. It now
            exists permanently and only its pointer events flip, so the
            transition itself mounts nothing. */}
        <Pressable
          style={StyleSheet.absoluteFill}
          pointerEvents={keyboardOverlayActive ? 'auto' : 'none'}
          onPress={() => {
            if (!isGlobalPipActive()) Keyboard.dismiss();
          }}
        />
      </Reanimated.View>

        {/* ----------------------------- chat ------------------------------ */}
        {/* While the keyboard is open, the upper block above shrinks by
            exactly the header strip — this zone (flex-1) absorbs that
            freed strip, so the chat list is never squeezed between the
            player and the keyboard. */}
        {!fullscreen && (
        <KeyboardAvoidingView
          className="flex-1"
          // iOS ONLY — Android is handled by the manual `paddingBottom`
          // below (edge-to-edge broke KAV's height behavior; see the
          // comment in the keyboardHeight block above). `enabled: false`
          // keeps Android on the exact, deterministic reshape path.
          enabled={Platform.OS === 'ios'}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={0}
        >
        <Reanimated.View style={chatClipStyle}>
        <Reanimated.View style={chatPadStyle}>
        <VStack
          className="flex-1 border-t border-border bg-background"
          // KEYBOARD-AWARE ZONE — the wrapper Animated.View above carries
          // the eased bottom pad (chatPad) that rides the keyboard's top
          // edge; this VStack itself stays a plain flex column so the
          // pad is applied exactly once. iOS relies on the KAV wrapper
          // instead (double padding there would push the composer too
          // far up).
        >
          {/* v1.0.21 — PEER FAILURE CHIP: another member is stuck on THIS
              content's no-stream card. The host sees it instantly and can
              switch source — no «شغّالة عندي؟» chat archaeology needed. */}
          {peersFailedOnContent.length > 0 && (
            <HStack
              space="xs"
              className="mx-3 mt-2 items-center rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5"
            >
              <Icon as={AlertTriangle} size="xs" className="text-amber-400" />
              <Text size="xs" className="flex-1 text-amber-300">
                {tt('room.peerFailed', {
                  names: peersFailedOnContent
                    .map((m) => m.displayName)
                    .join('، '),
                })}
              </Text>
            </HStack>
          )}
          {chat.length === 0 ? (
            <VStack className="flex-1 items-center justify-center px-6">
              <Icon
                as={Users}
                size="xl"
                className="text-muted-foreground"
              />
              <Text bold className="mt-2 text-foreground">
                {tt('room.noMessages')}
              </Text>
              <Text size="xs" className="mt-1 text-muted-foreground">
                {tt('room.beFirst')}
              </Text>
            </VStack>
          ) : (
            <FlatList
              inverted
              data={chatData}
              keyExtractor={(line, index) =>
                `${line.at ?? 0}-${line.from}-${index}`
              }
              renderItem={renderChatLine}
              maxToRenderPerBatch={12}
              windowSize={9}
              initialNumToRender={15}
              removeClippedSubviews={false}
              keyboardDismissMode="none"
              // First tap with the keyboard open goes THROUGH to the
              // element instead of only dismissing the keyboard — without
              // this every button under an open keyboard needs TWO
              // taps, which reads as "laggy touch".
              keyboardShouldPersistTaps="always"
              contentContainerStyle={{
                paddingHorizontal: 12,
                paddingVertical: 10,
              }}
            />
          )}
          {typingMembers.length > 0 && (
            <Box className="px-4 pb-1 pt-1">
              <Text size="xs" className="text-muted-foreground">
                {tt('room.typingNow', {
                  names: typingMembers.map((m) => m.displayName).join('، '),
                })}
              </Text>
            </Box>
          )}
          {/* v1.0.21 — the isolated composer: keystrokes stay inside it
              (no whole-room re-render per character, no cursor slip). */}
          <ChatComposer
            ref={composerInputRef}
            placeholder={tt('room.chatPlaceholder')}
            replyingTo={replyingTo}
            onClearReply={clearReplyingTo}
            onSend={sendChatText}
            onTyping={sendTypingState}
            onOpenReactions={openReactionSheet}
            onFocusChange={handleComposerFocusChange}
            inputStyle={styles.chatInput}
            bottomInset={composerBottomInset}
          />
        </VStack>
        </Reanimated.View>
        </Reanimated.View>
        </KeyboardAvoidingView>
        )}
      </VStack>

      {(partyError || hostNotice) && (
        <Box
          className="absolute inset-x-0 top-3 z-50 items-center px-4"
          pointerEvents="none"
        >
          <Box
            className={`rounded-full border px-3.5 py-1.5 ${
              partyError
                ? 'border-amber-500/40 bg-zinc-900/90'
                : 'border-primary/40 bg-zinc-900/90'
            }`}
          >
            <Text size="xs" className={partyError ? 'text-amber-200' : 'text-white'}>
              {partyError ?? hostNotice}
            </Text>
          </Box>
        </Box>
      )}

      <RoomContentPicker
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={onPickContent}
      />

      {reactionPickerOpen && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setReactionPickerOpen(false)}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            className="bg-black/60"
            onPress={() => setReactionPickerOpen(false)}
          >
            <VStack
              className="absolute inset-x-6 bottom-24 rounded-2xl bg-card p-4"
              space="md"
            >
              <HStack className="items-center justify-between">
                <Text bold className="text-foreground">
                  {tt('room.sendReaction')}
                </Text>
                <Focusable
                  onPress={() => setReactionPickerOpen(false)}
                  className="rounded-full p-1"
                >
                  <Icon as={X} size="sm" className="text-muted-foreground" />
                </Focusable>
              </HStack>
              <HStack space="sm" className="flex-wrap">
                {PARTY_REACTIONS.map((emoji) => (
                  <Focusable
                    key={emoji}
                    onPress={() => sendReaction(emoji)}
                    className="rounded-full bg-background/60 p-3"
                    focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                  >
                    <Text size="lg">{emoji}</Text>
                  </Focusable>
                ))}
              </HStack>
            </VStack>
          </Pressable>
        </Modal>
      )}

      {/* ------------------------- members sheet ------------------------ */}
      <Modal
        visible={membersOpen}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setMembersOpen(false)}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          className="bg-black/70"
          onPress={() => setMembersOpen(false)}
        >
          <Box className="flex-1 items-center justify-center px-6">
            <Box className="w-full max-w-md rounded-2xl bg-card p-5">
              <HStack className="mb-4 items-center justify-between">
                <Heading size="lg" bold className="text-foreground">
                  {tt('room.membersWith', { n: room.members.length })}
                </Heading>
                <Focusable
                  onPress={() => setMembersOpen(false)}
                  className="rounded-full p-1"
                >
                  <Icon as={X} size="sm" className="text-muted-foreground" />
                </Focusable>
              </HStack>
              <VStack space="sm" className="max-h-96">
                <ScrollView>
                  {room.members.map((member) => {
                    const isMe = member.id === memberId;
                    const isHost = member.id === room.hostId;
                    return (
                      <HStack
                        key={member.id}
                        space="sm"
                        className="items-center rounded-xl border border-border px-3 py-2.5"
                      >
                        <VStack className="min-w-0 flex-1">
                          <Text bold numberOfLines={1} className="text-foreground">
                            {member.displayName}
                            {isMe ? tt('room.youSuffix') : ''}
                          </Text>
                          <HStack space="xs" className="mt-0.5 items-center">
                            {isHost ? (
                              <HStack space="xs" className="items-center">
                                <Icon as={Crown} size="xs" className="text-primary" />
                                <Text size="xs" className="text-primary">
                                  {tt('rooms.host')}
                                </Text>
                              </HStack>
                            ) : member.canControl ? (
                              <Text size="xs" className="text-muted-foreground">
                                {tt('room.canControl')}
                              </Text>
                            ) : (
                              <Text size="xs" className="text-muted-foreground">
                                {tt('room.followsOnly')}
                              </Text>
                            )}
                          </HStack>
                        </VStack>
                        {role === 'host' && !isHost && (
                          <Focusable
                            onPress={() =>
                              grantControl(member.id, !member.canControl)
                            }
                            className="rounded-md border border-border px-3 py-1.5"
                            focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                          >
                            <Text size="xs" bold className="text-primary">
                              {member.canControl ? tt('room.revokeControl') : tt('room.grantControl')}
                            </Text>
                          </Focusable>
                        )}
                      </HStack>
                    );
                  })}
                </ScrollView>
              </VStack>
            </Box>
          </Box>
        </Pressable>
      </Modal>

      {/* -------------------- host leave dialog ------------------------- */}
      <Modal
        visible={leaveDialogOpen}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setLeaveDialogOpen(false)}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          className="bg-black/70"
          onPress={() => setLeaveDialogOpen(false)}
        >
          <Box className="flex-1 items-center justify-center px-6">
            <Box className="w-full max-w-md rounded-2xl bg-card p-5">
              <Heading size="lg" bold className="mb-2 text-foreground">
                {tt('room.leaveDialogTitle')}
              </Heading>
              {/* A LEAVE dialog offers leave outcomes only. The temporary
                  exit (keep the room running in the background) is the BACK
                  button's job — hardware back, gesture, or the Rooms-tab
                  card — and offering it here too just duplicated that path
                  (the reported "why is there a temporary-exit option when
                  back does the same thing?"). A solo host has no hand-off
                  target, so the dialog is a plain destructive confirmation
                  whose hint redirects to the back button instead. */}
              <Text size="sm" className="mb-4 text-muted-foreground">
                {hostHeir
                  ? tt('room.leaveHostHint')
                  : tt('room.leaveSoloHint')}
              </Text>
              <VStack space="sm">
                <Focusable
                  onPress={handleEndForEveryone}
                  className="items-center rounded-xl bg-destructive px-4 py-3"
                  focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                >
                  <VStack className="items-center">
                    <Text bold className="text-white">
                      {tt('room.endForEveryone')}
                    </Text>
                    <Text size="xs" className="text-white/80">
                      {tt('room.endDetail')}
                    </Text>
                  </VStack>
                </Focusable>
                {hostHeir && (
                  <Focusable
                    onPress={handleLeaveWithTransfer}
                    className="items-center rounded-xl border border-border px-4 py-3"
                    focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                  >
                    <VStack className="items-center">
                      <Text bold className="text-foreground">
                        {tt('room.leaveTransfer')}
                      </Text>
                      <Text size="xs" className="text-muted-foreground">
                        {tt('room.transferDetail', { name: hostHeir.displayName })}
                      </Text>
                    </VStack>
                  </Focusable>
                )}
                <Focusable
                  onPress={() => setLeaveDialogOpen(false)}
                  className="items-center rounded-xl border border-border px-4 py-3"
                  focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
                >
                  <Text bold className="text-foreground">
                    {tt('rooms.cancel')}
                  </Text>
                </Focusable>
              </VStack>
            </Box>
          </Box>
        </Pressable>
      </Modal>
    </Box>
  );
};

const styles = StyleSheet.create({
  playerBox: {
    aspectRatio: 16 / 9,
  },
  chatText: {
    textAlign: 'right',
  },
  chatInput: {
    minHeight: 44,
    maxHeight: 44,
    fontSize: 15,
  },
  /** Fullscreen upper block: the wrappers become plain flex containers
   *  (no animated height) so the player box inside can grow to flex-1
   *  without any transition artifacts. */
  upperFlex: {
    flex: 1,
  },
});
