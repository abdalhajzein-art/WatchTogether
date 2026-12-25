/**
 * Silent WhatsApp-style floating heads-up notification popup for incoming
 * watch-party chat messages when the viewer is in PiP or backgrounded.
 *
 * Uses `@notifee/react-native` (already bundled for downloads):
 *  - Dedicated Android channel `w2g-party-chat-silent`
 *  - `importance: AndroidImportance.HIGH` → pops up at the top of the
 *    screen above PiP / other apps instead of hiding in the shade
 *  - `sound: undefined` & `vibration: false` → completely silent
 *  - Tapping the popup brings the app straight back into the room
 */

import notifee, {
  AndroidCategory,
  AndroidImportance,
  AndroidVisibility,
} from '@notifee/react-native';
import { Platform } from 'react-native';

export const PARTY_CHAT_CHANNEL_ID = 'w2g-party-chat-silent';
const PARTY_CHAT_CHANNEL_NAME = 'Room Chat (Silent Popup)';

let chatChannelReady: Promise<void> | null = null;
let globalPipActive = false;

export const setGlobalPipActive = (active: boolean): void => {
  globalPipActive = active;
};

export const isGlobalPipActive = (): boolean => globalPipActive;

export const ensurePartyChatChannel = (): Promise<void> => {
  if (chatChannelReady) return chatChannelReady;
  if (Platform.OS !== 'android') {
    chatChannelReady = Promise.resolve();
    return chatChannelReady;
  }
  chatChannelReady = notifee
    .requestPermission()
    .catch(() => undefined)
    .then(() =>
      notifee.createChannel({
        id: PARTY_CHAT_CHANNEL_ID,
        name: PARTY_CHAT_CHANNEL_NAME,
        // HIGH enables floating heads-up popups over PiP / other apps.
        importance: AndroidImportance.HIGH,
        visibility: AndroidVisibility.PUBLIC,
        // Completely silent — no sound and no vibration.
        vibration: false,
        lights: false,
      }),
    )
    .then(() => undefined)
    .catch((e) => {
      chatChannelReady = null;
      // eslint-disable-next-line no-console
      console.log('[PartyChatNotifier] ensurePartyChatChannel failed', e);
    });
  return chatChannelReady;
};

export interface IncomingPartyChatNotification {
  id?: string;
  sender: string;
  text: string;
  replyToSender?: string;
}

/**
 * Displays a silent floating heads-up notification banner at the top of the
 * screen when a new chat message arrives while the user is in PiP or
 * backgrounded. Safe best-effort — never throws into the party client loop.
 */
export const notifyIncomingPartyChat = async (
  msg: IncomingPartyChatNotification,
): Promise<void> => {
  if (Platform.OS !== 'android') return;
  const sender = msg.sender?.trim();
  const text = msg.text?.trim();
  if (!sender || !text) return;

  try {
    await ensurePartyChatChannel();
    const title = msg.replyToSender
      ? `${sender} ↩ ${msg.replyToSender}`
      : sender;
    await notifee.displayNotification({
      id: `w2g-chat-${msg.id ?? Date.now()}`,
      title,
      body: text,
      android: {
        channelId: PARTY_CHAT_CHANNEL_ID,
        importance: AndroidImportance.HIGH,
        category: AndroidCategory.MESSAGE,
        visibility: AndroidVisibility.PUBLIC,
        // Keep the popup completely silent.
        sound: undefined,
        autoCancel: true,
        smallIcon: 'ic_launcher',
        pressAction: {
          id: 'default',
          launchActivity: 'default',
        },
      },
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.log('[PartyChatNotifier] notify failed', e);
  }
};
