import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { GameModeSelector } from './GameModeSelector';
import { getSafeAvatarValue, getSafeDisplayName } from '../utils/identity';
import { sendFriendRequest } from '../../services/friends';

type GameSplitLayoutProps = {
  gameTitle: string;
  gameSubtitle: string;
  footerText: string;
  gameContent?: ReactNode;
};

type Participant = { id: string; username: string; avatar: string; avatar_url?: string; bio?: string };
type ChatMessage = { id: string; senderId: string | 'system'; text: string };

function makeId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`;
}

function randomAvatar() {
  const avatars = ['😎', '🧢', '🎮', '🌙', '🔥', '✨', '🧑‍💻', '🤖', '🌟', '🎯'];
  return avatars[Math.floor(Math.random() * avatars.length)];
}

export function GameSplitLayout({ gameTitle, gameSubtitle, footerText, gameContent }: GameSplitLayoutProps) {
  const [step, setStep] = useState<'mode' | 'game'>('mode');
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [responseText, setResponseText] = useState('');
  const [socketClient, setSocketClient] = useState<Socket | null>(null);
  const [isMobileChatOpen, setIsMobileChatOpen] = useState(false);
  const [mobileUnreadCount, setMobileUnreadCount] = useState(0);
  const [isOpponentTyping, setIsOpponentTyping] = useState(false);
  const [isPlayerInfoOpen, setIsPlayerInfoOpen] = useState(false);
  const [sendingFriendRequest, setSendingFriendRequest] = useState(false);
  const [friendRequestSent, setFriendRequestSent] = useState(false);
  const [isMyTurn] = useState(true);
  const desktopChatListRef = useRef<HTMLDivElement | null>(null);
  const mobileChatListRef = useRef<HTMLDivElement | null>(null);
  const roomIdRef = useRef<string | null>(null);
  const typingHideTimerRef = useRef<number | null>(null);
  const mobileChatOpenRef = useRef(false);

  const slug = useMemo(() => gameTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-'), [gameTitle]);
  const roomId = useMemo(() => `game-${slug}`, [slug]);

  const self = useMemo<Participant>(() => {
    const key = `gameUserId-${slug}`;
    const existingId = sessionStorage.getItem(key);
    const id = existingId ?? makeId('user');
    if (!existingId) sessionStorage.setItem(key, id);
    const fallbackName = `Guest_${id.slice(-4)}`;
    const username = getSafeDisplayName(localStorage.getItem('authProfileUsername'), fallbackName);
    const avatar = getSafeAvatarValue(localStorage.getItem('todUserAvatar'), randomAvatar());
    const avatar_url = localStorage.getItem('authProfilePhoto')?.trim() || '';
    const bio = localStorage.getItem('authProfileBio')?.trim() || '';
    localStorage.setItem('authProfileUsername', username);
    localStorage.setItem('todUserAvatar', avatar);
    return { id, username, avatar, avatar_url, bio };
  }, [slug]);

  const opponent = useMemo<Participant>(
    () => ({
      id: `${roomId}-opponent`,
      username: 'Opponent',
      avatar: '👤',
    }),
    [roomId],
  );

  const appendChatMessage = (message: ChatMessage) => {
    setChat((prev) => (!prev.some((m) => m.id === message.id) ? [...prev, message] : prev));
  };

  const emitTyping = () => {
    if (!roomIdRef.current || !socketClient) return;
    socketClient.emit('typing', { roomId: roomIdRef.current });
  };

  const sendChatMessage = () => {
    if (!responseText.trim() || !socketClient) return;
    const message: ChatMessage = { id: makeId('chat'), senderId: self.id, text: responseText.trim() };
    setResponseText('');
    appendChatMessage(message);
    socketClient.emit('sendMessage', { roomId, message });
  };

  useEffect(() => {
    const host = window.location.hostname;
    const socket = io(`http://${host}:4001`, { transports: ['websocket'] });
    setSocketClient(socket);
    roomIdRef.current = roomId;

    socket.on('connect', () => {
      socket.emit('registerUser', self);
      socket.emit('joinRoom', { roomId });
    });

    socket.on('receiveMessage', (msg: ChatMessage) => {
      if (!mobileChatOpenRef.current && msg.senderId !== self.id) {
        setMobileUnreadCount((prev) => prev + 1);
      }
      appendChatMessage(msg);
    });

    socket.on('typing', ({ roomId: incomingRoomId, userId }: { roomId?: string; userId?: string }) => {
      if (!incomingRoomId || incomingRoomId !== roomIdRef.current) return;
      if (!userId || userId === self.id) return;
      setIsOpponentTyping(true);
      if (typingHideTimerRef.current) window.clearTimeout(typingHideTimerRef.current);
      typingHideTimerRef.current = window.setTimeout(() => setIsOpponentTyping(false), 2500);
    });

    return () => {
      if (typingHideTimerRef.current) window.clearTimeout(typingHideTimerRef.current);
      socket.disconnect();
    };
  }, [roomId, self]);

  useEffect(() => {
    mobileChatOpenRef.current = isMobileChatOpen;
    if (isMobileChatOpen) setMobileUnreadCount(0);
  }, [isMobileChatOpen]);

  useEffect(() => {
    const scrollDesktop = desktopChatListRef.current;
    if (scrollDesktop) scrollDesktop.scrollTop = scrollDesktop.scrollHeight;
    const scrollMobile = mobileChatListRef.current;
    if (scrollMobile) scrollMobile.scrollTop = scrollMobile.scrollHeight;
  }, [chat, isMobileChatOpen]);

  const renderAvatar = (participant: Participant) => (
    <div className="w-8 h-8 rounded-full bg-gray-700 border border-gray-600 flex items-center justify-center text-sm font-bold text-white">
      {participant.avatar}
    </div>
  );

  if (step === 'mode') {
    return (
      <GameModeSelector
        gameTitle={gameTitle}
        onSelect={() => {
          setStep('game');
        }}
      />
    );
  }

  return (
    <div className="w-full h-[calc(100dvh-7.5rem)] lg:h-full lg:min-h-[560px] overflow-hidden grid grid-cols-1 lg:grid-cols-[30%_70%] gap-3">
      <section className="hidden lg:flex order-2 lg:order-1 h-full min-h-0 rounded-2xl border border-gray-800 bg-gradient-to-b from-gray-950/80 to-gray-900/60 p-4 flex-col overflow-hidden">
        <div className="shrink-0 pb-3 border-b border-gray-800/80">
          <h3 className="font-semibold tracking-wide">Chat</h3>
          <p className="text-xs text-gray-500">Live conversation</p>
        </div>
        <div ref={desktopChatListRef} className="flex-1 min-h-0 overflow-y-auto py-3 space-y-2.5 pr-1">
          {chat.length === 0 && <p className="text-sm text-gray-500 text-center">Game chat will appear here.</p>}
          {chat.map((message) => (
            <div key={message.id} className={`flex items-end gap-2 ${message.senderId === self.id ? 'justify-end' : 'justify-start'}`}>
              {message.senderId !== self.id && renderAvatar(opponent)}
              <div
                className={`w-fit max-w-[70%] text-sm rounded-2xl px-3.5 py-2.5 leading-relaxed whitespace-pre-line transition-all duration-200 ${
                  message.senderId === self.id
                    ? 'bg-pink-500/25 border border-pink-400/45 shadow-[0_0_12px_rgba(236,72,153,0.18)] text-right'
                    : 'bg-blue-500/25 border border-blue-400/45 shadow-[0_0_12px_rgba(59,130,246,0.18)] text-left'
                }`}
              >
                {message.text}
              </div>
            </div>
          ))}
        </div>
        <div className="shrink-0 pt-3 border-t border-gray-800/80">
          {isOpponentTyping && <p className="text-xs text-gray-400 mb-2">Opponent is typing...</p>}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              className="w-10 h-10 rounded-xl bg-gray-900 border border-gray-700 hover:border-pink-500/40 transition-colors"
              aria-label="emoji"
            >
              😊
            </button>
            <input
              type="text"
              value={responseText}
              onChange={(e) => {
                setResponseText(e.target.value);
                emitTyping();
              }}
              placeholder="Type a message..."
              className="flex-1 bg-gray-900/90 border border-gray-700 rounded-xl px-3.5 py-2.5 text-base focus:outline-none focus:border-pink-500/70 focus:shadow-[0_0_0_3px_rgba(236,72,153,0.16)] transition-all"
            />
            <button
              type="button"
              onClick={sendChatMessage}
              disabled={!responseText.trim()}
              className="w-11 h-11 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 disabled:opacity-50 transition-all shadow-[0_0_12px_rgba(236,72,153,0.25)] flex items-center justify-center text-base"
              aria-label="Send message"
            >
              →
            </button>
          </div>
        </div>
      </section>

      <section className="order-1 lg:order-2 rounded-2xl border border-gray-800 bg-gradient-to-b from-gray-950/80 to-gray-900/60 p-3 md:p-5 flex flex-col min-h-[320px] lg:min-h-0">
        <div className="grid grid-cols-2 gap-2 md:gap-3">
          <div
            className={`bg-gray-900/75 rounded-xl px-2.5 md:px-3.5 py-2 md:py-2.5 min-h-[64px] md:min-h-[72px] flex items-center gap-2 md:gap-3 transition-all duration-300 ${
              isMyTurn
                ? 'border-2 border-blue-400 shadow-[0_0_18px_rgba(59,130,246,0.32)]'
                : 'border border-gray-700'
            }`}
          >
            {self.avatar_url ? (
              <img src={self.avatar_url} alt={self.username} className="w-9 h-9 md:w-11 md:h-11 rounded-full object-cover border border-gray-600" />
            ) : (
              <div className="w-9 h-9 md:w-11 md:h-11 rounded-full bg-gray-700 flex items-center justify-center">{self.avatar}</div>
            )}
            <div>
              <p className="text-sm md:text-base font-semibold leading-tight">{self.username}</p>
            </div>
          </div>
          <div
            className={`bg-gray-900/75 rounded-xl px-2.5 md:px-3.5 py-2 md:py-2.5 min-h-[64px] md:min-h-[72px] flex items-center gap-2 md:gap-3 transition-all duration-300 ${
              !isMyTurn
                ? 'border-2 border-pink-400 shadow-[0_0_18px_rgba(236,72,153,0.32)]'
                : 'border border-gray-700'
            }`}
          >
            {opponent.avatar_url ? (
              <img src={opponent.avatar_url} alt={opponent.username} className="w-9 h-9 md:w-11 md:h-11 rounded-full object-cover border border-gray-600" />
            ) : (
              <div className="w-9 h-9 md:w-11 md:h-11 rounded-full bg-gray-700 flex items-center justify-center">{opponent.avatar}</div>
            )}
            <div>
              <button
                type="button"
                onClick={() => setIsPlayerInfoOpen(true)}
                className="mb-1 w-5 h-5 rounded-full border border-gray-600 text-[11px] text-gray-300 flex items-center justify-center hover:border-pink-400/60 transition-colors"
                aria-label="Player info"
              >
                i
              </button>
              <p className="text-sm md:text-base font-semibold leading-tight">{opponent.username}</p>
            </div>
          </div>
        </div>

        <div className="mt-2.5 md:mt-3 flex-1 min-h-0 overflow-y-auto space-y-3">
          <div className="bg-gray-900/70 border border-gray-700 rounded-2xl p-3.5 md:p-4.5 space-y-3.5">
            {gameContent ?? (
              <div className="text-center">
                <h2 className="text-2xl font-bold mb-2">{gameTitle}</h2>
                <p className="text-gray-400">{gameSubtitle}</p>
              </div>
            )}
          </div>
          <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-center text-sm text-blue-200">
            {footerText}
          </div>
        </div>
      </section>

      <button
        type="button"
        onClick={() => setIsMobileChatOpen(true)}
        className="lg:hidden fixed right-4 bottom-20 z-40 w-12 h-12 rounded-full bg-gradient-to-r from-pink-600 to-purple-600 text-white shadow-[0_0_18px_rgba(236,72,153,0.45)] flex items-center justify-center"
        aria-label="Open chat"
      >
        💬
        {mobileUnreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-pink-500 text-[10px] font-bold flex items-center justify-center border border-gray-950">
            {mobileUnreadCount > 9 ? '9+' : mobileUnreadCount}
          </span>
        )}
      </button>

      {isMobileChatOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end">
          <div className="w-full h-[88dvh] bg-gradient-to-b from-gray-950 to-gray-900 border-t border-gray-800 rounded-t-2xl p-3 flex flex-col animate-[fadeIn_.2s_ease-out]">
            <div className="pb-3 border-b border-gray-800/80 flex items-center justify-between">
              <div>
                <h3 className="font-semibold">Chat</h3>
                <p className="text-xs text-gray-500">Live conversation</p>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileChatOpen(false)}
                className="w-9 h-9 rounded-lg bg-gray-900 border border-gray-700 hover:border-pink-500/50 transition-colors"
                aria-label="Close chat"
              >
                ✕
              </button>
            </div>
            <div ref={mobileChatListRef} className="flex-1 min-h-0 overflow-y-auto py-3 space-y-2.5">
              {chat.length === 0 && <p className="text-sm text-gray-500 text-center">Game chat will appear here.</p>}
              {chat.map((message) => (
                <div key={message.id} className={`flex items-end gap-2 ${message.senderId === self.id ? 'justify-end' : 'justify-start'}`}>
                  {message.senderId !== self.id && renderAvatar(opponent)}
                  <div
                    className={`w-fit max-w-[70%] text-sm rounded-2xl px-3.5 py-2.5 leading-relaxed whitespace-pre-line transition-all duration-200 ${
                      message.senderId === self.id
                        ? 'bg-pink-500/25 border border-pink-400/45 shadow-[0_0_12px_rgba(236,72,153,0.18)] text-right'
                        : 'bg-blue-500/25 border border-blue-400/45 shadow-[0_0_12px_rgba(59,130,246,0.18)] text-left'
                    }`}
                  >
                    {message.text}
                  </div>
                </div>
              ))}
            </div>
            <div className="pt-3 border-t border-gray-800/80">
              {isOpponentTyping && <p className="text-xs text-gray-400 mb-2">Opponent is typing...</p>}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  className="w-10 h-10 rounded-xl bg-gray-900 border border-gray-700 hover:border-pink-500/40 transition-colors"
                  aria-label="emoji"
                >
                  😊
                </button>
                <input
                  type="text"
                  value={responseText}
                  onChange={(e) => {
                    setResponseText(e.target.value);
                    emitTyping();
                  }}
                  placeholder="Type a message..."
                  className="flex-1 bg-gray-900/90 border border-gray-700 rounded-xl px-3.5 py-2.5 text-base focus:outline-none focus:border-pink-500/70 focus:shadow-[0_0_0_3px_rgba(236,72,153,0.16)] transition-all"
                />
                <button
                  type="button"
                  onClick={sendChatMessage}
                  disabled={!responseText.trim()}
                  className="w-11 h-11 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 disabled:opacity-50 transition-all shadow-[0_0_12px_rgba(236,72,153,0.25)] flex items-center justify-center text-base"
                  aria-label="Send message"
                >
                  →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isPlayerInfoOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-gray-800 bg-gray-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold">Player Info</h4>
              <button
                type="button"
                onClick={() => setIsPlayerInfoOpen(false)}
                className="w-8 h-8 rounded-lg bg-gray-800 border border-gray-700 hover:border-pink-500/50 transition-colors"
                aria-label="Close player info"
              >
                ✕
              </button>
            </div>
            <div className="flex items-center gap-3">
              {opponent.avatar_url ? (
                <img src={opponent.avatar_url} alt={opponent.username} className="w-8 h-8 rounded-full object-cover border border-gray-700" />
              ) : (
                renderAvatar(opponent)
              )}
              <div>
                <p className="font-semibold">{opponent.username}</p>
                <p className="text-xs text-gray-400">{opponent.bio || 'No bio set'}</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3">
              <button
                type="button"
                disabled={sendingFriendRequest}
                onClick={() => {
                  // eslint-disable-next-line no-console
                  console.log('GAME OPPONENT:', opponent);
                  if (!opponent.id || opponent.id.includes('-opponent')) return;
                  setSendingFriendRequest(true);
                  void sendFriendRequest(opponent.id).then(({ error }) => {
                    setSendingFriendRequest(false);
                    if (!error) {
                      setFriendRequestSent(true);
                      window.setTimeout(() => setFriendRequestSent(false), 3000);
                      setIsPlayerInfoOpen(false);
                      return;
                    }
                    // eslint-disable-next-line no-console
                    console.error(error);
                  });
                }}
                className="rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-3 py-2 text-sm transition-all duration-300 ease-in-out active:scale-95"
              >
                {sendingFriendRequest ? 'Sending...' : friendRequestSent ? 'Request Sent ✅' : 'Send Friend Request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
