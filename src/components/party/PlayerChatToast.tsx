import { useEffect, useRef, useState } from 'react';
import { Box } from '@/components/ui/box';
import { Text } from '@/components/ui/text';
import { Focusable } from '@/src/components/Focusable';
import { usePartyChat } from '@/src/hooks/useWatchParty';
import type { PartyChatLine } from '@/src/party/protocol';
import { TV_FOCUS_BORDER_CLASSNAME } from '@/src/utils/tv';

interface PlayerChatToastProps {
  /** "X joined" notice from the room context (wins over a chat line). */
  joinNotice?: string | null;
  /** True while the full chat drawer is open — no duplicate toast. */
  paused?: boolean;
  onOpen: () => void;
}

/**
 * Latest-chat toast. It owns its own chat subscription (the separate
 * PartyChatContext) so PlayerCore never re-renders on an incoming line.
 */
export const PlayerChatToast = ({
  joinNotice,
  paused,
  onOpen,
}: PlayerChatToastProps) => {
  const chat = usePartyChat();
  const [line, setLine] = useState<PartyChatLine | null>(null);
  const prevLen = useRef(0);

  useEffect(() => {
    if (paused) {
      setLine(null);
      prevLen.current = chat.length;
      return;
    }
    if (chat.length <= prevLen.current) {
      prevLen.current = chat.length;
      return;
    }
    prevLen.current = chat.length;
    const next = chat[chat.length - 1];
    if (!next) return;
    setLine(next);
    const id = setTimeout(() => setLine(null), 4000);
    return () => clearTimeout(id);
  }, [chat, paused]);

  const shown = joinNotice
    ? { from: joinNotice, text: 'joined' }
    : line;
  if (!shown) return null;

  return (
    <Box className="absolute bottom-16 right-4 z-20 max-w-xs">
      <Focusable
        onPress={onOpen}
        className="rounded-lg border border-border bg-card/95 px-3 py-2"
        focusedClassName={TV_FOCUS_BORDER_CLASSNAME}
      >
        <Text size="xs" bold className="text-primary">
          {shown.from}
        </Text>
        <Text size="sm" className="text-foreground" numberOfLines={2}>
          {shown.text}
        </Text>
      </Focusable>
    </Box>
  );
};
