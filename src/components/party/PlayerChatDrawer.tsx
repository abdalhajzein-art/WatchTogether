import { useEffect, useRef, useState, useCallback } from 'react';
import {
  I18nManager,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
} from 'react-native';
import Reanimated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import {
  KeyboardAvoidingView,
  useKeyboardHandler,
} from 'react-native-keyboard-controller';
import { X } from 'lucide-react-native';
import { Box } from '@/components/ui/box';
import { HStack } from '@/components/ui/hstack';
import { VStack } from '@/components/ui/vstack';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { Icon } from '@/components/ui/icon';
import { Input, InputField } from '@/components/ui/input';
import { Focusable } from '@/src/components/Focusable';
import { usePartyChat } from '@/src/hooks/useWatchParty';
import { t } from '@/src/i18n';
import { TV_FOCUS_BORDER_CLASSNAME } from '@/src/utils/tv';

interface PlayerChatDrawerProps {
  visible: boolean;
  displayName: string;
  onSend: (text: string) => void;
  onClose: () => void;
  /**
   * v1.0.27 — reports the drawer input's focus to the host screen so the
   * ROOM's keyboard flutter guard covers both chat surfaces. Optional:
   * without it the drawer still runs its own local hold below.
   */
  onInputFocusChange?: (focused: boolean) => void;
}

export const PlayerChatDrawer = ({
  visible,
  displayName,
  onSend,
  onClose,
  onInputFocusChange,
}: PlayerChatDrawerProps) => {
  const chat = usePartyChat();
  const [draft, setDraft] = useState('');
  // Keeps the newest message in view: the drawer's ScrollView never
  // auto-scrolled, so with the keyboard open (or a long history) new lines
  // arrived OFF-SCREEN — the sender/receiver had to drag manually after
  // every message, which read as "laggy chat".
  const scrollRef = useRef<ScrollView>(null);

  // v1.0.27 — LOCAL FLUTTER HOLD (the player-vs-keyboard thread): mounting
  // the video surface re-dispatches Android window insets, which briefly
  // reports the IME height as 0 right before the real value — at the exact
  // moment playback starts. A zero-height event while THIS input holds
  // focus is ignored (the drawer's avoidance pad never dips), and the JS
  // side holds the commit for a beat: the flutter's re-show cancels it, a
  // real dismiss settles after the hold, and any focus transition voids
  // the pending commit (a gained focus wants the IME back; a blur lets
  // the real close events drive the pad down by themselves). The room
  // screen mirrors this input's focus into its own guard via
  // `onInputFocusChange`, so typing in EITHER surface is protected.
  const kbHeight = useSharedValue(0);
  const kbFocused = useSharedValue(false);
  const hideHoldRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelKeyboardHideHold = useCallback(() => {
    if (hideHoldRef.current) {
      clearTimeout(hideHoldRef.current);
      hideHoldRef.current = null;
    }
  }, []);
  const commitHeldKeyboardHide = useCallback(() => {
    cancelKeyboardHideHold();
    kbHeight.value = 0;
  }, [cancelKeyboardHideHold]);
  const scheduleKeyboardHideHold = useCallback(() => {
    cancelKeyboardHideHold();
    hideHoldRef.current = setTimeout(commitHeldKeyboardHide, 250);
  }, [cancelKeyboardHideHold, commitHeldKeyboardHide]);
  useEffect(() => () => cancelKeyboardHideHold(), [cancelKeyboardHideHold]);
  useKeyboardHandler(
    {
      onStart: (e) => {
        'worklet';
        if (e.height > 0 || !kbFocused.value) kbHeight.value = e.height;
      },
      onMove: (e) => {
        'worklet';
        if (e.height > 0 || !kbFocused.value) kbHeight.value = e.height;
      },
      onEnd: (e) => {
        'worklet';
        if (e.height > 0 || !kbFocused.value) kbHeight.value = e.height;
        if (e.height > 0) {
          runOnJS(cancelKeyboardHideHold)();
        } else if (kbFocused.value) {
          runOnJS(scheduleKeyboardHideHold)();
        }
      },
    },
    [cancelKeyboardHideHold, scheduleKeyboardHideHold],
  );
  const drawerPadStyle = useAnimatedStyle(() => ({
    flex: 1,
    paddingBottom: Platform.OS === 'android' ? kbHeight.value : 0,
  }));
  const handleInputFocus = useCallback(
    (focused: boolean) => {
      kbFocused.value = focused;
      cancelKeyboardHideHold();
      onInputFocusChange?.(focused);
    },
    [cancelKeyboardHideHold, onInputFocusChange],
  );

  // A drawer that closes while the keyboard is up must not leave it up.
  // FIRST-RUN SKIP: this effect also fires on MOUNT with visible=false —
  // and the drawer mounts exactly when the room's source resolves (the
  // PlayerCore embed mounts with it), so an unconditional dismiss here
  // yanked the keyboard out from under a user mid-sentence in the chat
  // composer the instant playback picked up (and again on every failover
  // remount). Only a real open→close transition may dismiss.
  const wasVisibleRef = useRef(false);
  useEffect(() => {
    const was = wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible && was) Keyboard.dismiss();
  }, [visible]);

  // Jump to the newest line whenever the history grows while visible.
  useEffect(() => {
    if (!visible) return;
    // Deferred to the next frame so the (possibly keyboard-reshaped)
    // layout settles before the scroll lands.
    const id = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: false });
    }, 50);
    return () => clearTimeout(id);
  }, [visible, chat.length]);

  const sendDraft = () => {
    const next = draft.trim();
    if (!next) return;
    setDraft('');
    onSend(next);
  };

  if (!visible) return null;

  return (
    <Box style={StyleSheet.absoluteFill} className="z-50">
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose}>
        <Box className="h-full w-full bg-background/70" />
      </Pressable>
      <KeyboardAvoidingView
        behavior="padding"
        // iOS rides the classic KAV; Android uses the held, frame-synced
        // pad below (edge-to-edge + the flutter guard — same policy as the
        // room chat zone).
        enabled={Platform.OS === 'ios'}
        style={{ position: 'absolute', bottom: 0, right: 0, top: 0, width: '45%' }}
      >
      <Reanimated.View style={drawerPadStyle}>
      <Box className="flex-1 bg-card">
        <HStack className="items-center justify-between px-4 py-3">
          <Heading size="md" bold className="text-foreground">
            {t('room.chatTitle')}
          </Heading>
          <Focusable
            onPress={onClose}
            className="rounded-full p-1"
            focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
          >
            <Icon as={X} className="text-foreground" />
          </Focusable>
        </HStack>
        <ScrollView
          ref={scrollRef}
          className="flex-1 px-4"
          // First tap with the keyboard open hits the element, not just
          // the keyboard dismissal (the "needs two taps" lag).
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="on-drag"
        >
          <Text size="sm" className="mb-3 text-muted-foreground">
            {t('room.chatEphemeral')}
          </Text>
          {chat.length === 0 ? (
            <Text size="xs" className="text-muted-foreground">
              {t('room.chatEmpty')}
            </Text>
          ) : (
            chat.map((line, i) => {
              const mine = line.from === displayName;
              return (
                <VStack
                  key={`${line.from}-${i}`}
                  className={`mb-2 max-w-[85%] rounded-2xl border px-3 py-2 ${
                    mine
                      ? 'self-end border-primary/30 bg-primary/15'
                      : 'self-start border-border bg-background/60'
                  }`}
                >
                  <Text
                    size="xs"
                    bold
                    className={mine ? 'text-primary' : 'text-muted-foreground'}
                  >
                    {line.from}
                  </Text>
                  <Text
                    size="md"
                    className={mine ? 'text-primary-foreground' : 'text-foreground'}
                    style={styles.chatText}
                  >
                    {line.text}
                  </Text>
                </VStack>
              );
            })
          )}
        </ScrollView>
        <HStack space="sm" className="items-center px-4 py-3">
          <Box className="flex-1">
            <Input className="rounded-2xl border border-border bg-background/60">
              <InputField
                value={draft}
                onChangeText={setDraft}
                placeholder={t('party.chatPlaceholder')}
                placeholderTextColor="#8c8c8c"
                maxLength={200}
                style={styles.chatInput}
                onFocus={() => handleInputFocus(true)}
                onBlur={() => handleInputFocus(false)}
                // Single-line composer (same reason as the room chat):
                // no growing field pushing the keyboard layout around.
                returnKeyType="send"
                submitBehavior="submit"
                blurOnSubmit={false}
                onSubmitEditing={() => sendDraft()}
              />
            </Input>
          </Box>
          <Focusable
            onPress={sendDraft}
            className="items-center rounded-md bg-primary px-4 py-2"
            focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
          >
            <Text className="font-semibold text-primary-foreground">
              {t('room.chatSend')}
            </Text>
          </Focusable>
        </HStack>
      </Box>
      </Reanimated.View>
      </KeyboardAvoidingView>
    </Box>
  );
};

const styles = StyleSheet.create({
  chatText: {
    // RTL for Arabic chat lines; the EN UI keeps natural left alignment.
    textAlign: I18nManager.isRTL ? 'right' : 'left',
  },
  chatInput: {
    minHeight: 44,
    maxHeight: 44,
    fontSize: 15,
  },
});
