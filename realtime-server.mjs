import http from "node:http";
import { Server } from "socket.io";
import { createClient } from "@supabase/supabase-js";

const PORT = Number(process.env.RT_PORT || 4001);
const ALLOWED_ORIGINS = (process.env.RT_ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/** Allow private LAN origins so two phones/PCs can use the same Wi‑Fi (dev). Set RT_ALLOW_LAN=0 to disable. */
function isPrivateLanOrigin(origin) {
  if (process.env.RT_ALLOW_LAN === "0") return false;
  try {
    const hostname = new URL(origin).hostname;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
    return false;
  } catch {
    return false;
  }
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (/^https?:\/\/localhost(:\d+)?$/i.test(origin)) return true;
  if (/^https?:\/\/127\.0\.0\.1(:\d+)?$/i.test(origin)) return true;
  if (isPrivateLanOrigin(origin)) return true;
  return false;
}

const io = new Server(http.createServer(), {
  cors: {
    origin: (origin, callback) => {
      return callback(null, isAllowedOrigin(origin));
    },
    credentials: true,
    methods: ["GET", "POST"],
  },
});

const onlineUsers = new Map(); // userId -> { user, socketId, socketIds:Set<string> }
const socketToUserId = new Map(); // socketId -> userId
const queue = new Map(); // userId -> matchmaking entry
const rooms = new Map(); // roomId -> room
const roomChats = new Map(); // roomId -> chat messages
const createdRooms = new Map(); // roomCode -> { roomCode, roomPassword, gameType, hostUserId, extra, createdAt }
const friendPrivateChats = new Map(); // friendRoomId -> private chat messages
/** Play-with-friend lobby (max 2 players) before game starts — roomId is 6-char code */
const friendPlayRooms = new Map();
const FRIEND_LOBBY_GAME_TYPES = new Set([
  "truth_or_dare",
  "quiz_battle",
  "would_you_rather",
  "rapid_fire",
  "mind_match",
  "emoji_guess",
  "guess_the_number",
  "tic_tac_toe",
]);
const pendingFriendRequests = new Map(); // requestId -> { requestId, fromUserId, toUserId, createdAt }
const friendsByUser = new Map(); // userId -> Set<friendUserId>
const knownUsers = new Map(); // userId -> latest user profile snapshot
const lastMatched = new Map(); // userId -> Map<otherUserId, timestamp>
const rematchRequestsByRoom = new Map(); // roomId -> { gameType: string, requestedUserIds: Set<string> }
const rematchBypassPairs = new Map(); // pairKey -> expiresAt
/** Persist friend lobby players so rematch can restart after typed game state is cleaned up */
const friendPlayRematchSnapshots = new Map();
/** After quiz/wyr/etc. cleanup the typed room is gone but sockets stay — keep pair ids for chat & access checks */
const roomParticipantChatAccess = new Map();
const REMATCH_COOLDOWN_MS = 35000;
const MATCH_RETRY_INTERVAL_MS = 2000;
const REMATCH_BYPASS_TTL_MS = 15000;
const CHAT_RETENTION_MS = 5 * 60 * 1000;
const DISCONNECT_GRACE_MS = Number(process.env.DISCONNECT_GRACE_MS || 45000);
const CONCRETE_MOODS = ["Funny", "Friendly", "Flirty", "Spicy"];
const QUIZ_QUESTION_COUNT = 15;
const QUIZ_TIMER_MS = 12000;
const QUIZ_READY_TIMEOUT_MS = 10000;
const QUIZ_CATEGORIES = ["General", "Gaming", "Movies", "Anime", "Tech", "Sports", "History", "Science", "Memes"];
const WYR_ROUND_COUNT = 10;
const WYR_TIMER_MS = 60000;
const WYR_READY_TIMEOUT_MS = 10000;
const WYR_CATEGORIES = ["Funny", "Deep", "Relationship"];
const RAPID_FIRE_QUESTION_COUNT = 200;
const RAPID_FIRE_GAME_MS = 30000;
const RAPID_FIRE_CATEGORIES = ["General", "Gaming", "Movies", "Anime"];
const PERSONALITY_MATCH_QUESTION_COUNT = 15;
const PERSONALITY_MATCH_TIMER_MS = 12000;
const PERSONALITY_MATCH_CATEGORIES = ["Lifestyle", "Fun", "Habits"];
const EMOJI_PHONICS_ROUND_COUNT = 5;
const EMOJI_PHONICS_TIMER_MS = 60000;
const EMOJI_PHONICS_CATEGORIES = ["Easy", "Medium", "Hard"];
const EMOJI_PHONICS_ROUND_DIFFICULTIES = ["Easy", "Medium", "Medium", "Hard", "Hard"];
const quizRooms = new Map(); // roomId -> quizState
const quizRoomByUser = new Map(); // userId -> roomId
const wyrRooms = new Map(); // roomId -> would you rather state
const wyrRoomByUser = new Map(); // userId -> roomId
const rapidFireRooms = new Map(); // roomId -> rapid fire state
const rapidFireRoomByUser = new Map(); // userId -> roomId
const personalityMatchRooms = new Map(); // roomId -> personality match state
const personalityMatchRoomByUser = new Map(); // userId -> roomId
const emojiPhonicsRooms = new Map(); // roomId -> emoji phonics state
const emojiPhonicsRoomByUser = new Map(); // userId -> roomId
const guessNumberRooms = new Map(); // roomId -> guess number state
const guessNumberRoomByUser = new Map(); // userId -> roomId
const ticTacToeRooms = new Map(); // roomId -> tic tac toe state
const ticTacToeRoomByUser = new Map(); // userId -> roomId
const roomCleanupTimers = new Map(); // roomId -> timeout
const pendingDisconnectTimers = new Map(); // userId -> timeout

const supabaseUrl = process.env.SUPABASE_URL || "";
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const supabaseAdmin =
  supabaseUrl && supabaseServiceRoleKey
    ? createClient(supabaseUrl, supabaseServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

const quizQuestionBank = [
  { question: "Which planet is known as the Red Planet?", options: ["Earth", "Mars", "Venus", "Jupiter"], correctIndex: 1, category: "General" },
  { question: "What is the largest ocean on Earth?", options: ["Atlantic", "Indian", "Arctic", "Pacific"], correctIndex: 3, category: "General" },
  { question: "Who wrote 'Harry Potter'?", options: ["J.K. Rowling", "Stephen King", "Agatha Christie", "Dan Brown"], correctIndex: 0, category: "General" },
  { question: "What is the capital of Japan?", options: ["Seoul", "Tokyo", "Beijing", "Bangkok"], correctIndex: 1, category: "General" },
  { question: "How many continents are there on Earth?", options: ["5", "6", "7", "8"], correctIndex: 2, category: "General" },
  { question: "In gaming, what does FPS commonly stand for?", options: ["Frames Per Second", "First Play System", "Fast Point Score", "Final Power Stage"], correctIndex: 0, category: "Gaming" },
  { question: "Which company created the PlayStation?", options: ["Microsoft", "Nintendo", "Sony", "Sega"], correctIndex: 2, category: "Gaming" },
  { question: "Minecraft was originally created by?", options: ["Notch", "Valve", "Blizzard", "Ubisoft"], correctIndex: 0, category: "Gaming" },
  { question: "Which battle royale game uses the map Erangel?", options: ["Fortnite", "PUBG", "Apex Legends", "Warzone"], correctIndex: 1, category: "Gaming" },
  { question: "Which studio develops the GTA series?", options: ["Ubisoft", "EA", "Rockstar Games", "Valve"], correctIndex: 2, category: "Gaming" },
  { question: "Who directed the movie 'Inception'?", options: ["James Cameron", "Christopher Nolan", "Steven Spielberg", "Denis Villeneuve"], correctIndex: 1, category: "Movies" },
  { question: "Which movie features the quote 'I am Iron Man'?", options: ["Avengers", "Iron Man", "Thor", "Captain America"], correctIndex: 1, category: "Movies" },
  { question: "The film 'Interstellar' primarily explores?", options: ["Time travel", "Space exploration", "War", "Comedy"], correctIndex: 1, category: "Movies" },
  { question: "Which movie won Best Picture at the Oscars for 2020 ceremony?", options: ["1917", "Joker", "Parasite", "Ford v Ferrari"], correctIndex: 2, category: "Movies" },
  { question: "Who played Jack in Titanic?", options: ["Brad Pitt", "Tom Cruise", "Leonardo DiCaprio", "Matt Damon"], correctIndex: 2, category: "Movies" },
  { question: "Who is Naruto's rival in Naruto?", options: ["Kakashi", "Sasuke", "Gaara", "Neji"], correctIndex: 1, category: "Anime" },
  { question: "In One Piece, what is the name of Luffy's crew?", options: ["Red Hair Pirates", "Whitebeard Pirates", "Straw Hat Pirates", "Heart Pirates"], correctIndex: 2, category: "Anime" },
  { question: "Attack on Titan's walls are named?", options: ["Rose, Sina, Maria", "Alpha, Beta, Gamma", "East, West, North", "A, B, C"], correctIndex: 0, category: "Anime" },
  { question: "Who is the main protagonist of Death Note?", options: ["Lelouch", "Eren", "Light Yagami", "Gon"], correctIndex: 2, category: "Anime" },
  { question: "In Demon Slayer, what is Tanjiro's sister's name?", options: ["Mitsuri", "Shinobu", "Nezuko", "Kanao"], correctIndex: 2, category: "Anime" },
  { question: "What does CPU stand for?", options: ["Central Processing Unit", "Computer Primary Unit", "Central Power Utility", "Control Process Unit"], correctIndex: 0, category: "Tech" },
  { question: "Which company develops Android?", options: ["Apple", "Google", "Microsoft", "Meta"], correctIndex: 1, category: "Tech" },
  { question: "What does RAM provide?", options: ["Permanent storage", "Temporary memory", "Graphics output", "Internet speed"], correctIndex: 1, category: "Tech" },
  { question: "How many players are on a football team on field?", options: ["9", "10", "11", "12"], correctIndex: 2, category: "Sports" },
  { question: "Which tournament is for international cricket in ODI format?", options: ["IPL", "Ashes", "Cricket World Cup", "Champions League"], correctIndex: 2, category: "Sports" },
  { question: "In tennis, what is the score after 40-40?", options: ["Advantage", "Deuce", "Set Point", "Match Point"], correctIndex: 1, category: "Sports" },
  { question: "Who was known as the Iron Man of India?", options: ["Bhagat Singh", "Sardar Patel", "Subhas Bose", "Nehru"], correctIndex: 1, category: "History" },
  { question: "World War II ended in which year?", options: ["1942", "1945", "1948", "1950"], correctIndex: 1, category: "History" },
  { question: "The Great Wall is primarily in which country?", options: ["Japan", "China", "Korea", "Mongolia"], correctIndex: 1, category: "History" },
  { question: "What is H2O commonly known as?", options: ["Hydrogen peroxide", "Water", "Oxygen", "Salt"], correctIndex: 1, category: "Science" },
  { question: "Earth revolves around the?", options: ["Moon", "Mars", "Sun", "Jupiter"], correctIndex: 2, category: "Science" },
  { question: "Human body has how many lungs?", options: ["1", "2", "3", "4"], correctIndex: 1, category: "Science" },
  { question: "What does 'LOL' commonly mean online?", options: ["Lots of Logic", "Laugh Out Loud", "Long Online Line", "League of Legends"], correctIndex: 1, category: "Memes" },
  { question: "Which meme phrase is often paired with Shiba Inu images?", options: ["Very wow", "Big brain", "No cap", "Based"], correctIndex: 0, category: "Memes" },
  { question: "What does 'Rickrolled' refer to?", options: ["Gaming trick", "A surprise song link prank", "Photo filter", "Crypto scam"], correctIndex: 1, category: "Memes" },
];

const wyrQuestionBank = [
  { question: "Would you rather always speak in rhymes or only sing your words?", optionA: "Speak in rhymes", optionB: "Sing your words", category: "Funny" },
  { question: "Would you rather laugh every time someone says your name or hiccup before every sentence?", optionA: "Laugh on your name", optionB: "Hiccup before speaking", category: "Funny" },
  { question: "Would you rather wear mismatched shoes forever or wear sunglasses at night forever?", optionA: "Mismatched shoes", optionB: "Sunglasses at night", category: "Funny" },
  { question: "Would you rather know the exact day of your biggest success or your biggest failure?", optionA: "Know success day", optionB: "Know failure day", category: "Deep" },
  { question: "Would you rather be able to read minds for one minute a day or see one day into the future?", optionA: "Read minds briefly", optionB: "See one day ahead", category: "Deep" },
  { question: "Would you rather lose all your old memories or never make new ones?", optionA: "Lose old memories", optionB: "No new memories", category: "Deep" },
  { question: "Would you rather have a partner who is always honest or always kind?", optionA: "Always honest", optionB: "Always kind", category: "Relationship" },
  { question: "Would you rather go on one perfect date a year or small sweet dates every week?", optionA: "One perfect date yearly", optionB: "Weekly sweet dates", category: "Relationship" },
  { question: "Would you rather resolve conflicts instantly or never have conflicts at all?", optionA: "Resolve instantly", optionB: "No conflicts ever", category: "Relationship" },
];

const rapidFireQuestionBank = [
  { question: "Which gas do humans need to breathe?", options: ["Nitrogen", "Oxygen", "Hydrogen", "Helium"], correctIndex: 1, category: "General" },
  { question: "How many days are there in a leap year?", options: ["364", "365", "366", "367"], correctIndex: 2, category: "General" },
  { question: "What is the boiling point of water (C)?", options: ["90", "95", "100", "110"], correctIndex: 2, category: "General" },
  { question: "Which game features the character Master Chief?", options: ["Halo", "Valorant", "Fortnite", "Dota 2"], correctIndex: 0, category: "Gaming" },
  { question: "What does NPC stand for?", options: ["Non Playable Character", "New Player Character", "Network Player Card", "Non Public Character"], correctIndex: 0, category: "Gaming" },
  { question: "Which company made Xbox?", options: ["Sony", "Nintendo", "Microsoft", "Sega"], correctIndex: 2, category: "Gaming" },
  { question: "Who directed Avatar (2009)?", options: ["Christopher Nolan", "James Cameron", "Ridley Scott", "Peter Jackson"], correctIndex: 1, category: "Movies" },
  { question: "Which movie has character 'Joker'?", options: ["Titanic", "The Dark Knight", "Interstellar", "Inception"], correctIndex: 1, category: "Movies" },
  { question: "Which franchise features 'Hogwarts'?", options: ["LOTR", "Star Wars", "Harry Potter", "Marvel"], correctIndex: 2, category: "Movies" },
  { question: "Who is Goku's Saiyan rival?", options: ["Piccolo", "Vegeta", "Frieza", "Krillin"], correctIndex: 1, category: "Anime" },
  { question: "Which anime has the notebook that kills?", options: ["Bleach", "Naruto", "Death Note", "One Piece"], correctIndex: 2, category: "Anime" },
  { question: "In One Piece, who is the captain?", options: ["Zoro", "Luffy", "Sanji", "Usopp"], correctIndex: 1, category: "Anime" },
];

const personalityMatchQuestionBank = [
  { question: "What do you usually do at night?", optionA: "Sleep early", optionB: "Stay up late", category: "Lifestyle" },
  { question: "Your ideal weekend plan?", optionA: "Relax at home", optionB: "Go out and explore", category: "Lifestyle" },
  { question: "Morning mood?", optionA: "Need coffee first", optionB: "Ready instantly", category: "Lifestyle" },
  { question: "Your social style?", optionA: "Small close group", optionB: "Big energetic group", category: "Lifestyle" },
  { question: "Pick a fun activity:", optionA: "Board games", optionB: "Dance party", category: "Fun" },
  { question: "Comedy preference?", optionA: "Sarcastic humor", optionB: "Silly humor", category: "Fun" },
  { question: "Party role?", optionA: "DJ selector", optionB: "Main dancer", category: "Fun" },
  { question: "Vacation vibe?", optionA: "Mountains", optionB: "Beach", category: "Fun" },
  { question: "How do you plan tasks?", optionA: "To-do list", optionB: "Go with flow", category: "Habits" },
  { question: "When learning new skill?", optionA: "Step-by-step", optionB: "Try and adjust", category: "Habits" },
  { question: "Phone usage habit?", optionA: "Scheduled checks", optionB: "Frequent quick checks", category: "Habits" },
  { question: "Decision style?", optionA: "Think deeply", optionB: "Trust instinct", category: "Habits" },
];

const emojiPhonicsPuzzleBank = [
  { emojis: "ðŸŒ™ðŸ”‘", answer: "monkey", difficulty: "Easy" },
  { emojis: "ðŸ¯ðŸŒ™", answer: "honeymoon", difficulty: "Easy" },
  { emojis: "ðŸ‘€ðŸ", answer: "icebee", difficulty: "Easy" },
  { emojis: "ðŸŽµðŸ", answer: "maybe", difficulty: "Easy" },
  { emojis: "ðŸðŸƒ", answer: "belief", difficulty: "Easy" },
  { emojis: "ðŸŒŠðŸ“ž", answer: "waterfall", difficulty: "Medium" },
  { emojis: "ðŸ§ ðŸŒ©ï¸", answer: "brainstorm", difficulty: "Medium" },
  { emojis: "ðŸ”¥ðŸª°", answer: "firefly", difficulty: "Medium" },
  { emojis: "ðŸ³ðŸ“±", answer: "eggphone", difficulty: "Medium" },
  { emojis: "ðŸƒâ€â™‚ï¸ðŸŒ§ï¸", answer: "runningrain", difficulty: "Medium" },
  { emojis: "ðŸŒªï¸ðŸ“¦", answer: "tornadox", difficulty: "Hard" },
  { emojis: "ðŸ§Šâš¡ðŸ›£ï¸", answer: "icehighway", difficulty: "Hard" },
  { emojis: "ðŸ‰ðŸŽ“", answer: "dragondegree", difficulty: "Hard" },
  { emojis: "ðŸŒŒðŸ¹ðŸ”Š", answer: "galaxyarrow", difficulty: "Hard" },
  { emojis: "ðŸ›°ï¸ðŸ§ƒðŸ§©", answer: "satellitejuice", difficulty: "Hard" },
];

function makeId(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`;
}

function broadcastOnlineUsers() {
  io.emit(
    "onlineUsers",
    Array.from(onlineUsers.values()).map((entry) => entry.user),
  );
}

function getPrimarySocketId(userId) {
  const entry = onlineUsers.get(userId);
  if (!entry) return null;
  if (entry.socketId) return entry.socketId;
  const first = entry.socketIds?.values?.().next?.();
  return first?.done ? null : first.value;
}

function getSocketIdsForUser(userId) {
  if (!userId) return [];
  const allUserIds = getAliasUserIds(userId);
  const socketIds = new Set();
  for (const uid of allUserIds) {
    const entry = onlineUsers.get(uid);
    if (!entry) continue;
    if (entry.socketIds?.size) {
      for (const sid of entry.socketIds) socketIds.add(sid);
    } else if (entry.socketId) {
      socketIds.add(entry.socketId);
    }
  }
  return Array.from(socketIds);
}

/** Every socket id whose mapping equals userId (covers edge cases where onlineUsers key â‰  registered id). */
function collectSocketIdsForLogicalUser(userId) {
  const u = String(userId || "").trim();
  if (!u) return [];
  const set = new Set(getSocketIdsForUser(u));
  for (const [sid, mapped] of socketToUserId.entries()) {
    if (String(mapped) === u) set.add(sid);
  }
  return Array.from(set);
}

function getUserSocketMapSnapshot() {
  return Object.fromEntries(
    Array.from(onlineUsers.entries()).map(([uid, entry]) => [
      uid,
      Array.from(entry?.socketIds || (entry?.socketId ? [entry.socketId] : [])),
    ]),
  );
}

function classifyRoomType(roomId) {
  if (quizRooms.has(roomId)) return "game";
  if (wyrRooms.has(roomId)) return "game";
  if (rapidFireRooms.has(roomId)) return "game";
  if (personalityMatchRooms.has(roomId)) return "game";
  if (emojiPhonicsRooms.has(roomId)) return "game";
  if (guessNumberRooms.has(roomId)) return "game";
  if (ticTacToeRooms.has(roomId)) return "game";
  const room = rooms.get(roomId);
  if (room?.gameType === "random_chat") return "random";
  return "game";
}

async function persistRoomChatMessage(roomId, senderId, message) {
  if (!supabaseAdmin || !roomId || !message?.id) return;
  const roomType = classifyRoomType(roomId);
  await supabaseAdmin.from("realtime_room_messages").upsert(
    {
      id: message.id,
      room_id: roomId,
      room_type: roomType,
      sender_id: senderId || message.senderId || null,
      message_text: String(message.text || ""),
      created_at: new Date(message.createdAt || Date.now()).toISOString(),
    },
    { onConflict: "id" },
  );
}

function trimFriendChatInMemory(roomId) {
  const current = friendPrivateChats.get(roomId) || [];
  if (current.length <= 30) return;
  friendPrivateChats.set(roomId, current.slice(-30));
}

async function trimFriendChatStorage(roomId) {
  if (!supabaseAdmin || !roomId) return;
  const { data: rows, error } = await supabaseAdmin
    .from("friend_chat_messages")
    .select("id")
    .eq("room_id", roomId)
    .order("created_at", { ascending: false });
  if (error || !rows || rows.length <= 30) return;
  const idsToDelete = rows.slice(30).map((row) => row.id).filter(Boolean);
  if (!idsToDelete.length) return;
  await supabaseAdmin.from("friend_chat_messages").delete().in("id", idsToDelete);
}

async function persistFriendMessage(roomId, fromUserId, toUserId, message) {
  if (!supabaseAdmin || !roomId || !message?.id) return;
  await supabaseAdmin.from("friend_chat_messages").upsert(
    {
      id: message.id,
      room_id: roomId,
      user_a: [fromUserId, toUserId].sort()[0],
      user_b: [fromUserId, toUserId].sort()[1],
      sender_id: fromUserId,
      message_text: String(message.text || ""),
      created_at: new Date(message.createdAt || Date.now()).toISOString(),
    },
    { onConflict: "id" },
  );
  await trimFriendChatStorage(roomId);
}

async function deleteRoomChatStorage(roomId) {
  if (!supabaseAdmin || !roomId) return;
  await supabaseAdmin.from("realtime_room_messages").delete().eq("room_id", roomId);
}

function scheduleRoomChatCleanup(roomId, reason = "ended") {
  if (!roomId) return;
  if (roomCleanupTimers.has(roomId)) {
    clearTimeout(roomCleanupTimers.get(roomId));
  }
  const timer = setTimeout(async () => {
    roomChats.delete(roomId);
    await deleteRoomChatStorage(roomId);
    roomCleanupTimers.delete(roomId);
    console.log("[cleanup] room chat purged", roomId, "reason=", reason);
  }, CHAT_RETENTION_MS);
  roomCleanupTimers.set(roomId, timer);
  console.log("[cleanup] room chat scheduled", roomId, "in_ms=", CHAT_RETENTION_MS, "reason=", reason);
}

function clearRoomChatCleanup(roomId) {
  if (!roomCleanupTimers.has(roomId)) return;
  clearTimeout(roomCleanupTimers.get(roomId));
  roomCleanupTimers.delete(roomId);
}

function clearPendingDisconnect(userId) {
  if (!pendingDisconnectTimers.has(userId)) return;
  clearTimeout(pendingDisconnectTimers.get(userId));
  pendingDisconnectTimers.delete(userId);
}

function rejoinActiveRoomsForUser(socket, userId) {
  if (!socket?.id || !userId) return;
  const joinedRoomIds = new Set();
  for (const room of rooms.values()) {
    if (!room?.id) continue;
    if (room?.player1?.id === userId || room?.player2?.id === userId) {
      joinedRoomIds.add(room.id);
      socket.join(room.id);
      io.to(socket.id).emit("matchFound", room);
      io.to(socket.id).emit("roomChatSync", { roomId: room.id, chat: roomChats.get(room.id) || [] });
    }
  }
  const specificRooms = [
    quizRoomByUser.get(userId),
    wyrRoomByUser.get(userId),
    rapidFireRoomByUser.get(userId),
    personalityMatchRoomByUser.get(userId),
    emojiPhonicsRoomByUser.get(userId),
    guessNumberRoomByUser.get(userId),
    ticTacToeRoomByUser.get(userId),
  ].filter(Boolean);
  for (const roomId of specificRooms) {
    joinedRoomIds.add(roomId);
    socket.join(roomId);
    io.to(socket.id).emit("roomChatSync", { roomId, chat: roomChats.get(roomId) || [] });
  }
  if (joinedRoomIds.size > 0) {
    io.to(socket.id).emit("session_restored", { userId, roomIds: Array.from(joinedRoomIds) });
  }
}

function finalizeDisconnectedUser(userId) {
  if (!userId) return;
  if (onlineUsers.has(userId)) return;

  const quizRoomId = quizRoomByUser.get(userId);
  if (quizRoomId) {
    const quizState = quizRooms.get(quizRoomId);
    const other = quizState?.players.find((p) => p.id !== userId);
    io.to(quizRoomId).emit("quiz:end", {
      roomId: quizRoomId,
      reason: "opponent_left",
      scores: quizState?.scores || {},
      winner: other ? other.id : "draw",
    });
    cleanupQuizRoom(quizRoomId);
  }
  const wyrRoomId = wyrRoomByUser.get(userId);
  if (wyrRoomId) {
    const wyrState = wyrRooms.get(wyrRoomId);
    const other = wyrState?.players.find((p) => p.id !== userId);
    io.to(wyrRoomId).emit("wyr:end", {
      roomId: wyrRoomId,
      reason: "opponent_left",
      agreedCount: wyrState?.roundResults?.filter((round) => round.sameChoice).length || 0,
      winner: other ? other.id : "draw",
      rounds: wyrState?.roundResults || [],
    });
    cleanupWyrRoom(wyrRoomId);
  }
  const rapidRoomId = rapidFireRoomByUser.get(userId);
  if (rapidRoomId) {
    const rapidState = rapidFireRooms.get(rapidRoomId);
    const other = rapidState?.players.find((p) => p.id !== userId);
    io.to(rapidRoomId).emit("rapid_fire:end", {
      roomId: rapidRoomId,
      reason: "opponent_left",
      scores: rapidState?.scores || {},
      winner: other ? other.id : "draw",
    });
    cleanupRapidFireRoom(rapidRoomId);
  }
  const personalityRoomId = personalityMatchRoomByUser.get(userId);
  if (personalityRoomId) {
    const personalityState = personalityMatchRooms.get(personalityRoomId);
    const other = personalityState?.players.find((p) => p.id !== userId);
    io.to(personalityRoomId).emit("personality_match:end", {
      roomId: personalityRoomId,
      reason: "opponent_left",
      matchedCount: 0,
      totalQuestions: personalityState?.questions?.length || PERSONALITY_MATCH_QUESTION_COUNT,
      matchPercent: 0,
      details: [],
      winner: other ? other.id : "draw",
    });
    cleanupPersonalityMatchRoom(personalityRoomId);
  }
  const emojiRoomId = emojiPhonicsRoomByUser.get(userId);
  if (emojiRoomId) {
    const emojiState = emojiPhonicsRooms.get(emojiRoomId);
    const other = emojiState?.players.find((p) => p.id !== userId);
    io.to(emojiRoomId).emit("emoji_phonics:end", {
      roomId: emojiRoomId,
      reason: "opponent_left",
      scores: emojiState?.scores || {},
      winner: other ? other.id : "draw",
    });
    cleanupEmojiPhonicsRoom(emojiRoomId);
  }
  const guessNumberRoomId = guessNumberRoomByUser.get(userId);
  if (guessNumberRoomId) {
    const guessNumberState = guessNumberRooms.get(guessNumberRoomId);
    const other = guessNumberState?.players.find((p) => p.id !== userId);
    io.to(guessNumberRoomId).emit("guess_number:end", {
      roomId: guessNumberRoomId,
      reason: "opponent_left",
      winner: other ? other.id : "draw",
      scores: guessNumberState?.scores || {},
      secrets: guessNumberState?.secrets || {},
      range: guessNumberState?.rangeLabel || "0-100",
    });
    cleanupGuessNumberRoom(guessNumberRoomId);
  }
  const ticTacToeRoomId = ticTacToeRoomByUser.get(userId);
  if (ticTacToeRoomId) {
    const ticTacToeState = ticTacToeRooms.get(ticTacToeRoomId);
    const other = ticTacToeState?.players.find((p) => p.id !== userId);
    io.to(ticTacToeRoomId).emit("tic_tac_toe:end", {
      roomId: ticTacToeRoomId,
      reason: "opponent_left",
      winner: other ? other.id : "draw",
      board: ticTacToeState?.board || Array(9).fill(""),
      symbols: ticTacToeState?.symbols || {},
    });
    cleanupTicTacToeRoom(ticTacToeRoomId);
  }
  handleLeaveGame(userId, "disconnect_timeout");
  removeUserFromQueue(userId);
  console.log("[socket] disconnect timeout finalized", userId);
}

function getOrCreateFriendSet(userId) {
  if (!friendsByUser.has(userId)) friendsByUser.set(userId, new Set());
  return friendsByUser.get(userId);
}

function areFriends(userAId, userBId) {
  if (!userAId || !userBId) return false;
  return getOrCreateFriendSet(userAId).has(userBId) || getOrCreateFriendSet(userBId).has(userAId);
}

function getUserSnapshot(userId) {
  return onlineUsers.get(userId)?.user || knownUsers.get(userId) || { id: userId, username: `User_${String(userId).slice(-4)}`, avatar: "ðŸ‘¤" };
}

function getFriendState(userId) {
  const friendIds = Array.from(getOrCreateFriendSet(userId));
  const onlineIds = new Set(Array.from(onlineUsers.keys()));
  const friends = friendIds.map((fid) => {
    const user = getUserSnapshot(fid);
    return { ...user, online: onlineIds.has(fid) };
  });

  const incomingRequests = [];
  const outgoingRequestUserIds = [];
  for (const request of pendingFriendRequests.values()) {
    if (request.toUserId === userId) {
      incomingRequests.push({
        requestId: request.requestId,
        from: getUserSnapshot(request.fromUserId),
        createdAt: request.createdAt,
      });
    } else if (request.fromUserId === userId) {
      outgoingRequestUserIds.push(request.toUserId);
    }
  }

  return {
    friends,
    incomingRequests,
    outgoingRequestUserIds,
  };
}

function emitFriendState(userId) {
  if (!userId) return;
  const socketId = getPrimarySocketId(userId);
  if (!socketId) return;
  io.to(socketId).emit("friend:state", getFriendState(userId));
}

function emitFriendStateForUsers(userIds) {
  const unique = new Set(userIds.filter(Boolean));
  for (const userId of unique) emitFriendState(userId);
}

function getFriendRoomId(userAId, userBId) {
  return `friend-room:${[userAId, userBId].sort().join("::")}`;
}

function getAliasUserIds(baseUserId) {
  const base = getUserSnapshot(baseUserId);
  const baseName = String(base?.username || "").trim().toLowerCase();
  const aliases = new Set([String(baseUserId || "").trim()].filter(Boolean));
  if (!baseName) return Array.from(aliases);

  for (const [userId, user] of knownUsers.entries()) {
    const name = String(user?.username || "").trim().toLowerCase();
    if (name && name === baseName) aliases.add(String(userId).trim());
  }
  for (const [userId, entry] of onlineUsers.entries()) {
    const name = String(entry?.user?.username || "").trim().toLowerCase();
    if (name && name === baseName) aliases.add(String(userId).trim());
  }
  return Array.from(aliases);
}

function searchUsersByUsername(query, requesterId, limit = 30) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];

  const all = Array.from(knownUsers.values());
  const matches = all
    .filter((user) => user?.id && user.id !== requesterId)
    .filter((user) => String(user.username || "").toLowerCase().includes(q))
    .slice(0, limit);

  const onlineIds = new Set(Array.from(onlineUsers.keys()));
  return matches.map((user) => ({
    ...user,
    online: onlineIds.has(user.id),
  }));
}

function setLastMatchedPair(userAId, userBId, timestamp = Date.now()) {
  if (!userAId || !userBId || userAId === userBId) return;
  if (!lastMatched.has(userAId)) lastMatched.set(userAId, new Map());
  if (!lastMatched.has(userBId)) lastMatched.set(userBId, new Map());
  lastMatched.get(userAId).set(userBId, timestamp);
  lastMatched.get(userBId).set(userAId, timestamp);
}

function getLastMatchedAt(userAId, userBId) {
  const aToB = lastMatched.get(userAId)?.get(userBId) ?? 0;
  const bToA = lastMatched.get(userBId)?.get(userAId) ?? 0;
  return Math.max(aToB, bToA);
}

function isInRematchCooldown(userAId, userBId) {
  const lastAt = getLastMatchedAt(userAId, userBId);
  if (!lastAt) return false;
  return Date.now() - lastAt < REMATCH_COOLDOWN_MS;
}

function makePairKey(userAId, userBId) {
  return [userAId, userBId].sort().join("::");
}

function setRematchBypassPair(userAId, userBId, ttlMs = REMATCH_BYPASS_TTL_MS) {
  if (!userAId || !userBId || userAId === userBId) return;
  rematchBypassPairs.set(makePairKey(userAId, userBId), Date.now() + ttlMs);
}

function hasRematchBypassPair(userAId, userBId) {
  if (!userAId || !userBId) return false;
  const key = makePairKey(userAId, userBId);
  const expiresAt = rematchBypassPairs.get(key);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    rematchBypassPairs.delete(key);
    return false;
  }
  return true;
}

function consumeRematchBypassPair(userAId, userBId) {
  if (!userAId || !userBId) return;
  rematchBypassPairs.delete(makePairKey(userAId, userBId));
}

function cancelPendingRematchForRoom(roomId, userId, gameType) {
  if (!roomId) return;
  const existing = rematchRequestsByRoom.get(roomId);
  if (!existing) return;
  rematchRequestsByRoom.delete(roomId);
  if (!userId) return;
  io.to(roomId).emit("rematch_declined", {
    roomId,
    userId,
    gameType: gameType || existing.gameType,
  });
}

function resolveRoomMood(moodA, moodB) {
  if (moodA === "Random" && moodB === "Random") {
    return CONCRETE_MOODS[Math.floor(Math.random() * CONCRETE_MOODS.length)];
  }
  if (moodA === "Random") return moodB;
  if (moodB === "Random") return moodA;
  if (moodA === "All" && moodB === "All") return "All";
  if (moodA === moodB) return moodA;
  return CONCRETE_MOODS[Math.floor(Math.random() * CONCRETE_MOODS.length)];
}

function areCategoriesCompatible(a, b) {
  const aAll = a === "All";
  const bAll = b === "All";
  const aRandom = a === "Random";
  const bRandom = b === "Random";
  if (aRandom || bRandom) return true;
  if (aAll || bAll) return aAll && bAll;
  return a === b;
}

function resolveMatchedCategory(a, b, concreteCategories) {
  if (a === "Random" && b === "Random") {
    return concreteCategories[Math.floor(Math.random() * concreteCategories.length)];
  }
  if (a === "Random") return b;
  if (b === "Random") return a;
  return a;
}

function pickCategoryMatchForSeeker(seekerRequested, compatibleEntries) {
  if (!compatibleEntries.length) return null;
  if (seekerRequested === "Random") {
    const specific = compatibleEntries.find((entry) => {
      const requested = entry.requestedCategory || "Random";
      return requested !== "Random" && requested !== "All";
    });
    if (specific) return specific;
    const all = compatibleEntries.find((entry) => (entry.requestedCategory || "Random") === "All");
    if (all) return all;
    return compatibleEntries[0];
  }
  const exact = compatibleEntries.find((entry) => (entry.requestedCategory || "Random") === seekerRequested);
  if (exact) return exact;
  return compatibleEntries.find((entry) => (entry.requestedCategory || "Random") === "Random") || null;
}

function joinSocketsToGameRoom(room) {
  const sockMap = io.sockets.sockets;
  const joinAllForUser = (userId) => {
    if (!userId) return;
    for (const sid of collectSocketIdsForLogicalUser(userId)) {
      if (sockMap?.get) sockMap.get(sid)?.join(room.id);
    }
  };
  joinAllForUser(room.player1?.id);
  joinAllForUser(room.player2?.id);
}

function rememberChatParticipantsForGameRoom(roomId, players) {
  if (!roomId || !Array.isArray(players) || players.length < 2) return;
  const ids = players
    .slice(0, 2)
    .map((p) => p?.id)
    .filter(Boolean);
  if (ids.length >= 2) roomParticipantChatAccess.set(roomId, ids);
}

function normalizeClientRematchGameTypeToFriendLobby(gameType) {
  const t = String(gameType || "").trim();
  if (t === "quiz") return "quiz_battle";
  if (t === "personality_match") return "mind_match";
  if (t === "emoji_phonics") return "emoji_guess";
  if (t === "guess_number") return "guess_the_number";
  return t;
}

/** Play-with-friend codes are 6 A–Z / digits — maps & io.to() use UPPERCASE. Random match ids stay mixed-case (do not alter). */
function canonicalGameRoomId(roomId) {
  const s = String(roomId ?? "").trim();
  if (!s) return "";
  if (/^[A-Za-z0-9]{6}$/.test(s)) return s.toUpperCase();
  return s;
}

function getRoomParticipantIds(roomId) {
  const rid = canonicalGameRoomId(roomId);
  if (!rid) return [];
  const baseRoom = rooms.get(rid);
  if (baseRoom?.player1?.id && baseRoom?.player2?.id) {
    return [baseRoom.player1.id, baseRoom.player2.id];
  }
  const typedRoom =
    quizRooms.get(rid) ||
    wyrRooms.get(rid) ||
    rapidFireRooms.get(rid) ||
    personalityMatchRooms.get(rid) ||
    emojiPhonicsRooms.get(rid) ||
    guessNumberRooms.get(rid) ||
    ticTacToeRooms.get(rid);
  if (typedRoom?.players?.length >= 2) {
    return typedRoom.players.slice(0, 2).map((player) => player.id).filter(Boolean);
  }
  const friendLobby = friendPlayRooms.get(rid);
  if (friendLobby?.players?.length >= 2) {
    return friendLobby.players.slice(0, 2).map((player) => player.id).filter(Boolean);
  }
  const chatAccess = roomParticipantChatAccess.get(rid);
  if (Array.isArray(chatAccess) && chatAccess.length >= 2) {
    return chatAccess.slice(0, 2);
  }
  const snap = friendPlayRematchSnapshots.get(rid);
  if (snap?.players?.length >= 2) {
    return snap.players.slice(0, 2).map((p) => p.id).filter(Boolean);
  }
  return [];
}

function clearStaleGameRoomsForFriendRematch(roomId) {
  if (!roomId) return;
  if (quizRooms.has(roomId)) cleanupQuizRoom(roomId);
  if (wyrRooms.has(roomId)) cleanupWyrRoom(roomId);
  if (rapidFireRooms.has(roomId)) cleanupRapidFireRoom(roomId);
  if (personalityMatchRooms.has(roomId)) cleanupPersonalityMatchRoom(roomId);
  if (emojiPhonicsRooms.has(roomId)) cleanupEmojiPhonicsRoom(roomId);
  if (guessNumberRooms.has(roomId)) cleanupGuessNumberRoom(roomId);
  if (ticTacToeRooms.has(roomId)) cleanupTicTacToeRoom(roomId);
  if (rooms.has(roomId)) rooms.delete(roomId);
}

function restartFriendGameFromRematch(roomId, clientGameType) {
  const snap = friendPlayRematchSnapshots.get(roomId);
  if (!snap?.gameType || !Array.isArray(snap.players) || snap.players.length < 2) return false;
  const expected = normalizeClientRematchGameTypeToFriendLobby(clientGameType);
  if (expected !== snap.gameType) {
    console.warn("[friend rematch] gameType mismatch", clientGameType, snap.gameType);
    return false;
  }
  clearStaleGameRoomsForFriendRematch(roomId);
  const lobby = {
    gameType: snap.gameType,
    players: snap.players,
    mood: snap.mood || "Random",
    quizCategory: snap.quizCategory || "All",
    ready: {},
  };
  startFriendPlayGame(roomId, lobby);
  return true;
}

function canUserAccessRoom(roomId, userId) {
  if (!roomId || !userId) return false;
  const participants = getRoomParticipantIds(roomId);
  const u = String(userId);
  return participants.some((p) => String(p) === u);
}

function generateFriendPlayRoomId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let id;
  do {
    id = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (friendPlayRooms.has(id) || rooms.has(id) || createdRooms.has(id));
  return id;
}

function serializeFriendRoom(roomId) {
  const lobby = friendPlayRooms.get(roomId);
  if (!lobby) return { roomId, gameType: null, players: [], ready: {} };
  return {
    roomId,
    gameType: lobby.gameType,
    players: lobby.players,
    ready: { ...lobby.ready },
    quizCategory: lobby.gameType === "quiz_battle" ? lobby.quizCategory || "All" : undefined,
  };
}

/** Align with QuizBattle client labels → QUIZ_CATEGORIES / Random / All */
function normalizeFriendLobbyQuizCategory(value) {
  const v = String(value ?? "").trim();
  if (!v) return "All";
  if (v === "General Knowledge") return "General";
  if (v === "Random") return "Random";
  if (v === "All") return "All";
  if (QUIZ_CATEGORIES.includes(v)) return v;
  return "All";
}

function resolveFriendPlayQuizCategory(lobby) {
  const raw = normalizeFriendLobbyQuizCategory(lobby?.quizCategory ?? "All");
  if (raw === "Random") {
    return QUIZ_CATEGORIES[Math.floor(Math.random() * QUIZ_CATEGORIES.length)];
  }
  if (raw === "All") return "All";
  return QUIZ_CATEGORIES.includes(raw) ? raw : "General";
}

function joinFriendSocketsToRoom(roomId, playerAId, playerBId) {
  const sockMap = io.sockets.sockets;
  if (!sockMap?.get) return;
  for (const uid of [playerAId, playerBId]) {
    if (!uid) continue;
    for (const sid of collectSocketIdsForLogicalUser(uid)) {
      sockMap.get(sid)?.join(roomId);
    }
  }
}

/** Friend match `gameType` MUST come from `friendPlayRooms` lobby (`lobby.gameType`), not from `rooms` (only exists after Truth or Dare creates game state). */
function emitFriendStartGame(roomId, p1, p2, payload, friendLobbyGameType) {
  const gt = String(friendLobbyGameType ?? "").trim();
  if (!gt) {
    console.error("[friend_room] START GAME skipped: missing lobby.gameType", roomId);
    return;
  }
  const body = {
    ...payload,
    roomId: String(payload?.roomId ?? roomId),
    gameType: gt,
  };
  console.log("START GAME:", gt);
  io.to(roomId).emit("start_game", body);
  for (const uid of [p1.id, p2.id]) {
    for (const sid of collectSocketIdsForLogicalUser(uid)) {
      io.to(sid).emit("start_game", body);
    }
  }
}

function startFriendPlayTruthOrDare(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const roomMood = resolveRoomMood(lobby.mood || "Random", lobby.mood || "Random");
  const room = {
    id: roomId,
    player1: p1,
    player2: p2,
    mood: roomMood,
    turn: p1.id,
    currentQuestion: "",
    type: null,
  };
  rooms.set(roomId, room);
  roomChats.set(roomId, []);
  joinSocketsToGameRoom(room);
  friendPlayRooms.delete(roomId);
  const startPayload = { roomId, room };
  emitFriendStartGame(roomId, p1, p2, startPayload, friendLobbyGameType);
  console.log("[friend_room] start_game", roomId);
}

function startFriendPlayQuizBattle(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const resolvedCategory = resolveFriendPlayQuizCategory(lobby);
  const players = [p1, p2];
  consumeRematchBypassPair(p1.id, p2.id);
  setLastMatchedPair(p1.id, p2.id);
  const state = {
    roomId,
    category: resolvedCategory,
    players,
    currentQuestionIndex: 0,
    questions: getQuizQuestions(resolvedCategory),
    answers: {},
    lastResolvedQuestionIndex: -1,
    scores: { [p1.id]: 0, [p2.id]: 0 },
    readyStatus: {},
    questionStartedAt: 0,
    questionTimer: null,
    autoReadyTimer: null,
    countdownTimer: null,
  };
  quizRooms.set(roomId, state);
  quizRoomByUser.set(p1.id, roomId);
  quizRoomByUser.set(p2.id, roomId);
  joinFriendSocketsToRoom(roomId, p1.id, p2.id);
  friendPlayRooms.delete(roomId);
  io.to(roomId).emit("match_found", {
    roomId,
    gameType: "quiz",
    players,
    category: resolvedCategory,
  });
  io.to(roomId).emit("quiz:start", { roomId, players, category: resolvedCategory, totalQuestions: QUIZ_QUESTION_COUNT });
  startQuizCountdown(roomId);
  emitFriendStartGame(roomId, p1, p2, {
    roomId,
    category: resolvedCategory,
    players,
    totalQuestions: QUIZ_QUESTION_COUNT,
  }, friendLobbyGameType);
  console.log("[friend_room] start_game quiz_battle", roomId);
}

function startFriendPlayWouldYouRather(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const resolvedCategory = resolveMatchedCategory("Random", "Random", WYR_CATEGORIES);
  const players = [p1, p2];
  consumeRematchBypassPair(p1.id, p2.id);
  setLastMatchedPair(p1.id, p2.id);
  const state = {
    roomId,
    category: resolvedCategory,
    players,
    currentQuestionIndex: 0,
    questions: getWyrQuestions(resolvedCategory),
    answers: {},
    readyStatus: {},
    questionStartedAt: 0,
    questionTimer: null,
    autoReadyTimer: null,
    countdownTimer: null,
    lastResolvedQuestionIndex: -1,
    roundResults: [],
  };
  wyrRooms.set(roomId, state);
  wyrRoomByUser.set(p1.id, roomId);
  wyrRoomByUser.set(p2.id, roomId);
  joinFriendSocketsToRoom(roomId, p1.id, p2.id);
  friendPlayRooms.delete(roomId);
  io.to(roomId).emit("match_found", {
    roomId,
    gameType: "would_you_rather",
    players,
    category: resolvedCategory,
  });
  io.to(roomId).emit("wyr:start", { roomId, players, category: resolvedCategory, totalRounds: WYR_ROUND_COUNT });
  emitWyrQuestion(roomId);
  emitFriendStartGame(roomId, p1, p2, {
    roomId,
    category: resolvedCategory,
    players,
    totalRounds: WYR_ROUND_COUNT,
  }, friendLobbyGameType);
  console.log("[friend_room] start_game would_you_rather", roomId);
}

function startFriendPlayRapidFire(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const resolvedCategory = resolveMatchedCategory("Random", "Random", RAPID_FIRE_CATEGORIES);
  const players = [p1, p2];
  consumeRematchBypassPair(p1.id, p2.id);
  setLastMatchedPair(p1.id, p2.id);
  const gameEndsAt = Date.now() + RAPID_FIRE_GAME_MS;
  const state = {
    roomId,
    category: resolvedCategory,
    players,
    questions: getRapidFireQuestions(resolvedCategory),
    scores: { [p1.id]: 0, [p2.id]: 0 },
    progressByPlayer: { [p1.id]: 0, [p2.id]: 0 },
    lastAnsweredIndexByPlayer: { [p1.id]: -1, [p2.id]: -1 },
    gameTimer: null,
    gameEndsAt,
  };
  rapidFireRooms.set(roomId, state);
  rapidFireRoomByUser.set(p1.id, roomId);
  rapidFireRoomByUser.set(p2.id, roomId);
  joinFriendSocketsToRoom(roomId, p1.id, p2.id);
  friendPlayRooms.delete(roomId);
  io.to(roomId).emit("match_found", {
    roomId,
    gameType: "rapid_fire",
    players,
    category: resolvedCategory,
  });
  io.to(roomId).emit("rapid_fire:start", {
    roomId,
    players,
    category: resolvedCategory,
    gameTimerMs: RAPID_FIRE_GAME_MS,
    gameEndsAt,
  });
  emitRapidFireQuestionToPlayer(roomId, p1.id);
  emitRapidFireQuestionToPlayer(roomId, p2.id);
  state.gameTimer = setTimeout(() => {
    const latest = rapidFireRooms.get(roomId);
    if (!latest) return;
    const [a, b] = latest.players.map((p) => p.id);
    const winner =
      latest.scores[a] === latest.scores[b] ? "draw" : latest.scores[a] > latest.scores[b] ? a : b;
    io.to(roomId).emit("rapid_fire:end", { roomId, scores: latest.scores, winner });
    cleanupRapidFireRoom(roomId);
  }, RAPID_FIRE_GAME_MS);
  emitFriendStartGame(roomId, p1, p2, {
    roomId,
    category: resolvedCategory,
    players,
    gameTimerMs: RAPID_FIRE_GAME_MS,
    gameEndsAt,
  }, friendLobbyGameType);
  console.log("[friend_room] start_game rapid_fire", roomId);
}

function startFriendPlayMindMatch(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const resolvedCategory = resolveMatchedCategory("Random", "Random", PERSONALITY_MATCH_CATEGORIES);
  const players = [p1, p2];
  consumeRematchBypassPair(p1.id, p2.id);
  setLastMatchedPair(p1.id, p2.id);
  const state = {
    roomId,
    category: resolvedCategory,
    players,
    questions: getPersonalityMatchQuestions(resolvedCategory),
    currentQuestionIndex: 0,
    answersByPlayer: { [p1.id]: [], [p2.id]: [] },
    currentAnswers: {},
    roundResolved: false,
    roundTimer: null,
  };
  personalityMatchRooms.set(roomId, state);
  personalityMatchRoomByUser.set(p1.id, roomId);
  personalityMatchRoomByUser.set(p2.id, roomId);
  joinFriendSocketsToRoom(roomId, p1.id, p2.id);
  friendPlayRooms.delete(roomId);
  io.to(roomId).emit("match_found", {
    roomId,
    gameType: "personality_match",
    players,
    category: resolvedCategory,
  });
  io.to(roomId).emit("personality_match:start", {
    roomId,
    players,
    category: resolvedCategory,
    totalQuestions: PERSONALITY_MATCH_QUESTION_COUNT,
  });
  emitPersonalityMatchQuestion(roomId);
  emitFriendStartGame(roomId, p1, p2, {
    roomId,
    category: resolvedCategory,
    players,
    totalQuestions: PERSONALITY_MATCH_QUESTION_COUNT,
  }, friendLobbyGameType);
  console.log("[friend_room] start_game mind_match", roomId);
}

function startFriendPlayEmojiGuess(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const resolvedCategory = resolveMatchedCategory("Random", "Random", EMOJI_PHONICS_CATEGORIES);
  const players = [p1, p2];
  consumeRematchBypassPair(p1.id, p2.id);
  setLastMatchedPair(p1.id, p2.id);
  roomChats.set(roomId, []);
  const state = {
    roomId,
    category: resolvedCategory,
    players,
    puzzles: getEmojiPhonicsPuzzles(),
    currentRoundIndex: 0,
    roundWinner: null,
    roundLocked: false,
    scores: { [p1.id]: 0, [p2.id]: 0 },
    lastGuessAtByPlayer: { [p1.id]: 0, [p2.id]: 0 },
    roundTimer: null,
  };
  emojiPhonicsRooms.set(roomId, state);
  emojiPhonicsRoomByUser.set(p1.id, roomId);
  emojiPhonicsRoomByUser.set(p2.id, roomId);
  joinFriendSocketsToRoom(roomId, p1.id, p2.id);
  friendPlayRooms.delete(roomId);
  io.to(roomId).emit("match_found", {
    roomId,
    gameType: "emoji_phonics",
    players,
    category: resolvedCategory,
  });
  io.to(roomId).emit("emoji_phonics:start", {
    roomId,
    players,
    category: resolvedCategory,
    totalRounds: EMOJI_PHONICS_ROUND_COUNT,
    timerMs: EMOJI_PHONICS_TIMER_MS,
  });
  emitEmojiPhonicsRound(roomId);
  emitFriendStartGame(roomId, p1, p2, {
    roomId,
    category: resolvedCategory,
    players,
    totalRounds: EMOJI_PHONICS_ROUND_COUNT,
    timerMs: EMOJI_PHONICS_TIMER_MS,
  }, friendLobbyGameType);
  console.log("[friend_room] start_game emoji_guess", roomId);
}

function startFriendPlayGuessNumber(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const finalRange = parseGuessRange("0-100");
  const players = [p1, p2];
  consumeRematchBypassPair(p1.id, p2.id);
  setLastMatchedPair(p1.id, p2.id);
  roomChats.set(roomId, []);
  const state = {
    roomId,
    players,
    rangeLabel: finalRange.label,
    maxRange: finalRange.maxRange,
    secrets: {},
    readyStatus: {},
    phase: "select",
    turnPlayerId: players[0].id,
    pendingWinnerId: null,
    finalGuessPlayerId: null,
    scores: { [p1.id]: 0, [p2.id]: 0 },
  };
  guessNumberRooms.set(roomId, state);
  guessNumberRoomByUser.set(p1.id, roomId);
  guessNumberRoomByUser.set(p2.id, roomId);
  joinFriendSocketsToRoom(roomId, p1.id, p2.id);
  friendPlayRooms.delete(roomId);
  io.to(roomId).emit("match_found", {
    roomId,
    gameType: "guess_number",
    players,
    range: finalRange.label,
  });
  io.to(roomId).emit("guess_number:start", {
    roomId,
    players,
    range: finalRange.label,
    maxRange: finalRange.maxRange,
    turnPlayerId: state.turnPlayerId,
  });
  emitFriendStartGame(roomId, p1, p2, {
    roomId,
    players,
    range: finalRange.label,
    maxRange: finalRange.maxRange,
    turnPlayerId: state.turnPlayerId,
  }, friendLobbyGameType);
  console.log("[friend_room] start_game guess_the_number", roomId);
}

function startFriendPlayTicTacToe(roomId, lobby) {
  const [p1, p2] = lobby.players;
  if (!p1?.id || !p2?.id) return;
  const friendLobbyGameType = String(lobby.gameType ?? "").trim();
  const players = [p1, p2];
  consumeRematchBypassPair(p1.id, p2.id);
  setLastMatchedPair(p1.id, p2.id);
  roomChats.set(roomId, []);
  const state = {
    roomId,
    players,
    board: Array(9).fill(""),
    symbols: { [players[0].id]: "X", [players[1].id]: "O" },
    turnPlayerId: players[0].id,
    winner: null,
    ended: false,
  };
  ticTacToeRooms.set(roomId, state);
  ticTacToeRoomByUser.set(p1.id, roomId);
  ticTacToeRoomByUser.set(p2.id, roomId);
  joinFriendSocketsToRoom(roomId, p1.id, p2.id);
  friendPlayRooms.delete(roomId);
  io.to(roomId).emit("match_found", {
    roomId,
    gameType: "tic_tac_toe",
    players,
  });
  io.to(roomId).emit("tic_tac_toe:start", {
    roomId,
    players,
    board: state.board,
    symbols: state.symbols,
    turnPlayerId: state.turnPlayerId,
  });
  emitFriendStartGame(roomId, p1, p2, {
    roomId,
    players,
    board: state.board,
    symbols: state.symbols,
    turnPlayerId: state.turnPlayerId,
  }, friendLobbyGameType);
  console.log("[friend_room] start_game tic_tac_toe", roomId);
}

function startFriendPlayGame(roomId, lobby) {
  const gt = lobby.gameType;
  if (!gt || !FRIEND_LOBBY_GAME_TYPES.has(gt)) {
    console.warn("[friend_room] invalid or missing lobby.gameType", gt);
    return;
  }
  if (lobby?.players?.length >= 2) {
    friendPlayRematchSnapshots.set(roomId, {
      gameType: String(gt).trim(),
      players: lobby.players.map((p) => ({ ...p })),
      mood: lobby.mood || "Random",
      quizCategory: gt === "quiz_battle" ? lobby.quizCategory || "All" : undefined,
    });
  }
  switch (gt) {
    case "truth_or_dare":
      return startFriendPlayTruthOrDare(roomId, lobby);
    case "quiz_battle":
      return startFriendPlayQuizBattle(roomId, lobby);
    case "would_you_rather":
      return startFriendPlayWouldYouRather(roomId, lobby);
    case "rapid_fire":
      return startFriendPlayRapidFire(roomId, lobby);
    case "mind_match":
      return startFriendPlayMindMatch(roomId, lobby);
    case "emoji_guess":
      return startFriendPlayEmojiGuess(roomId, lobby);
    case "guess_the_number":
      return startFriendPlayGuessNumber(roomId, lobby);
    case "tic_tac_toe":
      return startFriendPlayTicTacToe(roomId, lobby);
    default:
      console.warn("[friend_room] unknown lobby.gameType", gt);
      return;
  }
}

function removeSocketFromFriendPlayLobby(socket, explicitRoomId) {
  const roomId = String(explicitRoomId || socket.data.friendPlayRoomId || "").trim().toUpperCase();
  if (!roomId || !friendPlayRooms.has(roomId)) return;
  const lobby = friendPlayRooms.get(roomId);
  const uid = socket.data.userId;
  try {
    socket.leave(roomId);
  } catch {
    /* ignore */
  }
  delete socket.data.friendPlayRoomId;
  if (!lobby || !uid) return;
  lobby.players = lobby.players.filter((p) => p.id !== uid);
  delete lobby.ready[uid];
  io.to(roomId).emit("player_left", { roomId, userId: uid });
  if (lobby.players.length === 0) {
    friendPlayRooms.delete(roomId);
    return;
  }
  io.to(roomId).emit("room_update", serializeFriendRoom(roomId));
}

function emitMatchFound(room) {
  clearRoomChatCleanup(room?.id);
  joinSocketsToGameRoom(room);
  io.to(room.id).emit("matchFound", room);
  const a = room.player1?.id;
  const b = room.player2?.id;
  if (a && b) {
    const relayIds = new Set([...collectSocketIdsForLogicalUser(a), ...collectSocketIdsForLogicalUser(b)]);
    for (const sid of relayIds) {
      io.to(sid).emit("matchFound", room);
    }
  }
}

function handleLeaveGame(userId, reason = "left") {
  if (!userId) return;
  const roomEntry = Array.from(rooms.values()).find(
    (room) => room?.player1?.id === userId || room?.player2?.id === userId,
  );
  if (!roomEntry) return;
  const opponent =
    roomEntry.player1.id === userId ? roomEntry.player2 : roomEntry.player1;
  setLastMatchedPair(userId, opponent.id);
  const opponentSocket = onlineUsers.get(opponent.id)?.socketId;
  if (opponentSocket) {
    io.to(opponentSocket).emit("opponentLeftGame", {
      roomId: roomEntry.id,
      reason,
      userId,
      opponentId: opponent.id,
    });
  }
  rooms.delete(roomEntry.id);
  scheduleRoomChatCleanup(roomEntry.id, reason);
}

function removeUserFromQueue(userId) {
  if (queue.has(userId)) {
    queue.delete(userId);
    io.emit("queueUpdated", Array.from(queue.values()));
  }
}

function resolveQuizMatchCategory(category) {
  return category;
}

function resolveWyrMatchCategory(category) {
  return category;
}

function resolveRapidFireMatchCategory(category) {
  return category;
}

function resolvePersonalityMatchCategory(category) {
  return category;
}

function resolveEmojiPhonicsCategory(category) {
  return category;
}

function normalizeEmojiGuessText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\s/g, "");
}

function parseGuessRange(rangeLabel) {
  const normalized = String(rangeLabel || "0-100").replace(/\s/g, "");
  if (normalized.toLowerCase() === "random") {
    const pool = [50, 100, 500, 1000, 5000, 10000];
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return { label: `0-${pick}`, maxRange: pick };
  }
  const match = normalized.match(/^0[-â€“](\d+)$/);
  const maxRange = match ? Number(match[1]) : 100;
  return { label: `0-${maxRange}`, maxRange };
}

function enqueueRoomMatchEntry({ user, gameType, roomCode, extra = {} }) {
  if (!user?.id || !gameType || !roomCode) return false;
  const mode = "room";
  const base = {
    user,
    gameType,
    mode,
    roomCode,
    joinedAt: Date.now(),
  };
  if (gameType === "quiz") {
    const requestedCategory = extra?.category;
    if (!requestedCategory) return false;
    queue.set(user.id, { ...base, requestedCategory, effectiveCategory: resolveQuizMatchCategory(requestedCategory) });
    return true;
  }
  if (gameType === "would_you_rather") {
    const requestedCategory = extra?.category;
    if (!requestedCategory) return false;
    queue.set(user.id, { ...base, requestedCategory, effectiveCategory: resolveWyrMatchCategory(requestedCategory) });
    return true;
  }
  if (gameType === "rapid_fire") {
    const requestedCategory = extra?.category;
    if (!requestedCategory) return false;
    queue.set(user.id, { ...base, requestedCategory, effectiveCategory: resolveRapidFireMatchCategory(requestedCategory) });
    return true;
  }
  if (gameType === "personality_match") {
    const requestedCategory = extra?.category || "Random";
    queue.set(user.id, { ...base, requestedCategory, effectiveCategory: resolvePersonalityMatchCategory(requestedCategory) });
    return true;
  }
  if (gameType === "emoji_phonics") {
    const requestedCategory = extra?.category || "Random";
    queue.set(user.id, { ...base, requestedCategory, effectiveCategory: resolveEmojiPhonicsCategory(requestedCategory) });
    return true;
  }
  if (gameType === "guess_number") {
    const requestedRange = extra?.range || "0-100";
    queue.set(user.id, { ...base, requestedRange });
    return true;
  }
  if (gameType === "tic_tac_toe") {
    queue.set(user.id, base);
    return true;
  }
  const mood = extra?.mood;
  if (!mood) return false;
  queue.set(user.id, { ...base, mood, gameType: "truth_or_dare" });
  return true;
}

function tryMatchFor(userId) {
  const seeker = queue.get(userId);
  if (!seeker) return;
  const seekersGameType = seeker.gameType || "truth_or_dare";
  console.log("[mm] Matching attempt", userId, seekersGameType);

  const candidates = Array.from(queue.values()).filter((entry) => {
    if (entry.user.id === userId) return false;
    if ((entry.gameType || "truth_or_dare") !== seekersGameType) return false;
    if ((seeker.mode || "random") === "room") {
      if ((entry.mode || "random") !== "room") return false;
      if (String(entry.roomCode || "") !== String(seeker.roomCode || "")) return false;
    }
    if (seekersGameType === "emoji_phonics") return true;
    if (!isInRematchCooldown(userId, entry.user.id)) return true;
    if (hasRematchBypassPair(userId, entry.user.id)) return true;
    return false;
  });

  if (seekersGameType === "quiz") {
    const sameMode = candidates.filter((entry) => (entry.mode || "random") === (seeker.mode || "random"));
    const sameCategory = sameMode.filter((entry) => {
      const seekerRequested = seeker.requestedCategory || "All";
      const entryRequested = entry.requestedCategory || "All";
      return areCategoriesCompatible(seekerRequested, entryRequested);
    });
    const seekerRequested = seeker.requestedCategory || "All";
    const match = pickCategoryMatchForSeeker(seekerRequested, sameCategory);
    if (!match) return;

    const matchRequested = match.requestedCategory || "All";
    const resolvedCategory = resolveMatchedCategory(seekerRequested, matchRequested, QUIZ_CATEGORIES);
    console.log(
      "[quiz] categories",
      `A=${seekerRequested}`,
      `B=${matchRequested}`,
      `final=${resolvedCategory}`,
    );

    const roomId = makeId("quiz-room");
    const players = [seeker.user, match.user];
    consumeRematchBypassPair(players[0].id, players[1].id);
    console.log("[mm] Match success", roomId, players[0].id, players[1].id, resolvedCategory);
    setLastMatchedPair(players[0].id, players[1].id);
    removeUserFromQueue(players[0].id);
    removeUserFromQueue(players[1].id);

    const state = {
      roomId,
      category: resolvedCategory,
      players,
      currentQuestionIndex: 0,
      questions: getQuizQuestions(resolvedCategory),
      answers: {},
      lastResolvedQuestionIndex: -1,
      scores: { [players[0].id]: 0, [players[1].id]: 0 },
      readyStatus: {},
      questionStartedAt: 0,
      questionTimer: null,
      autoReadyTimer: null,
      countdownTimer: null,
    };
    quizRooms.set(roomId, state);
    quizRoomByUser.set(players[0].id, roomId);
    quizRoomByUser.set(players[1].id, roomId);
    joinFriendSocketsToRoom(roomId, players[0].id, players[1].id);
    console.log("[mm] Room created", roomId, "gameType=quiz");
    io.to(roomId).emit("match_found", {
      roomId,
      gameType: "quiz",
      players,
      category: resolvedCategory,
    });
    io.to(roomId).emit("quiz:start", { roomId, players, category: resolvedCategory, totalQuestions: QUIZ_QUESTION_COUNT });
    startQuizCountdown(roomId);
    return;
  }

  if (seekersGameType === "would_you_rather") {
    const sameMode = candidates.filter((entry) => (entry.mode || "random") === (seeker.mode || "random"));
    const seekerRequested = seeker.requestedCategory || "Random";
    const compatibleCategory = sameMode.filter((entry) => {
      const entryRequested = entry.requestedCategory || "Random";
      const compatible = areCategoriesCompatible(seekerRequested, entryRequested);
      console.log("[wyr] Match attempt", seeker.user.id, `(${seekerRequested})`, "vs", entry.user.id, `(${entryRequested})`, "=>", compatible ? "compatible" : "skip");
      return compatible;
    });
    const match = pickCategoryMatchForSeeker(seekerRequested, compatibleCategory);
    if (!match) return;
    const matchRequested = match.requestedCategory || "Random";
    const resolvedCategory = resolveMatchedCategory(seekerRequested, matchRequested, WYR_CATEGORIES);
    console.log("[wyr] Final category selected", resolvedCategory, "from", seekerRequested, "and", matchRequested);
    const roomId = makeId("wyr-room");
    const players = [seeker.user, match.user];
    consumeRematchBypassPair(players[0].id, players[1].id);
    console.log("[mm] Match success", roomId, players[0].id, players[1].id, resolvedCategory);
    setLastMatchedPair(players[0].id, players[1].id);
    removeUserFromQueue(players[0].id);
    removeUserFromQueue(players[1].id);
    const state = {
      roomId,
      category: resolvedCategory,
      players,
      currentQuestionIndex: 0,
      questions: getWyrQuestions(resolvedCategory),
      answers: {},
      readyStatus: {},
      questionStartedAt: 0,
      questionTimer: null,
      autoReadyTimer: null,
      countdownTimer: null,
      lastResolvedQuestionIndex: -1,
      roundResults: [],
    };
    wyrRooms.set(roomId, state);
    wyrRoomByUser.set(players[0].id, roomId);
    wyrRoomByUser.set(players[1].id, roomId);
    joinFriendSocketsToRoom(roomId, players[0].id, players[1].id);
    io.to(roomId).emit("match_found", {
      roomId,
      gameType: "would_you_rather",
      players,
      category: resolvedCategory,
    });
    io.to(roomId).emit("wyr:start", { roomId, players, category: resolvedCategory, totalRounds: WYR_ROUND_COUNT });
    emitWyrQuestion(roomId);
    return;
  }

  if (seekersGameType === "rapid_fire") {
    const sameMode = candidates.filter((entry) => (entry.mode || "random") === (seeker.mode || "random"));
    const seekerRequested = seeker.requestedCategory || "Random";
    const compatibleCategory = sameMode.filter((entry) => {
      const entryRequested = entry.requestedCategory || "Random";
      return areCategoriesCompatible(seekerRequested, entryRequested);
    });
    const match = pickCategoryMatchForSeeker(seekerRequested, compatibleCategory);
    if (!match) return;
    const matchRequested = match.requestedCategory || "Random";
    const resolvedCategory = resolveMatchedCategory(seekerRequested, matchRequested, RAPID_FIRE_CATEGORIES);

    const roomId = makeId("rapid-room");
    const players = [seeker.user, match.user];
    consumeRematchBypassPair(players[0].id, players[1].id);
    setLastMatchedPair(players[0].id, players[1].id);
    removeUserFromQueue(players[0].id);
    removeUserFromQueue(players[1].id);
    const gameEndsAtRf = Date.now() + RAPID_FIRE_GAME_MS;
    const state = {
      roomId,
      category: resolvedCategory,
      players,
      questions: getRapidFireQuestions(resolvedCategory),
      scores: { [players[0].id]: 0, [players[1].id]: 0 },
      progressByPlayer: { [players[0].id]: 0, [players[1].id]: 0 },
      lastAnsweredIndexByPlayer: { [players[0].id]: -1, [players[1].id]: -1 },
      gameTimer: null,
      gameEndsAt: gameEndsAtRf,
    };
    rapidFireRooms.set(roomId, state);
    rapidFireRoomByUser.set(players[0].id, roomId);
    rapidFireRoomByUser.set(players[1].id, roomId);
    joinFriendSocketsToRoom(roomId, players[0].id, players[1].id);

    io.to(roomId).emit("match_found", {
      roomId,
      gameType: "rapid_fire",
      players,
      category: resolvedCategory,
    });
    io.to(roomId).emit("rapid_fire:start", {
      roomId,
      players,
      category: resolvedCategory,
      gameTimerMs: RAPID_FIRE_GAME_MS,
      gameEndsAt: gameEndsAtRf,
    });
    emitRapidFireQuestionToPlayer(roomId, players[0].id);
    emitRapidFireQuestionToPlayer(roomId, players[1].id);
    state.gameTimer = setTimeout(() => {
      const latest = rapidFireRooms.get(roomId);
      if (!latest) return;
      const [a, b] = latest.players.map((p) => p.id);
      const winner =
        latest.scores[a] === latest.scores[b]
          ? "draw"
          : latest.scores[a] > latest.scores[b]
            ? a
            : b;
      io.to(roomId).emit("rapid_fire:end", { roomId, scores: latest.scores, winner });
      cleanupRapidFireRoom(roomId);
    }, RAPID_FIRE_GAME_MS);
    return;
  }

  if (seekersGameType === "personality_match") {
    const sameMode = candidates.filter((entry) => (entry.mode || "random") === (seeker.mode || "random"));
    const seekerRequested = seeker.requestedCategory || "Random";
    const compatibleCategory = sameMode.filter((entry) => {
      const entryRequested = entry.requestedCategory || "Random";
      return areCategoriesCompatible(seekerRequested, entryRequested);
    });
    const match = pickCategoryMatchForSeeker(seekerRequested, compatibleCategory);
    if (!match) return;
    const matchRequested = match.requestedCategory || "Random";
    const resolvedCategory = resolveMatchedCategory(seekerRequested, matchRequested, PERSONALITY_MATCH_CATEGORIES);
    const roomId = makeId("personality-room");
    const players = [seeker.user, match.user];
    consumeRematchBypassPair(players[0].id, players[1].id);
    setLastMatchedPair(players[0].id, players[1].id);
    removeUserFromQueue(players[0].id);
    removeUserFromQueue(players[1].id);
    const state = {
      roomId,
      category: resolvedCategory,
      players,
      questions: getPersonalityMatchQuestions(resolvedCategory),
      currentQuestionIndex: 0,
      answersByPlayer: { [players[0].id]: [], [players[1].id]: [] },
      currentAnswers: {},
      roundResolved: false,
      roundTimer: null,
    };
    personalityMatchRooms.set(roomId, state);
    personalityMatchRoomByUser.set(players[0].id, roomId);
    personalityMatchRoomByUser.set(players[1].id, roomId);
    joinFriendSocketsToRoom(roomId, players[0].id, players[1].id);
    io.to(roomId).emit("match_found", {
      roomId,
      gameType: "personality_match",
      players,
      category: resolvedCategory,
    });
    io.to(roomId).emit("personality_match:start", {
      roomId,
      players,
      category: resolvedCategory,
      totalQuestions: PERSONALITY_MATCH_QUESTION_COUNT,
    });
    emitPersonalityMatchQuestion(roomId);
    return;
  }

  if (seekersGameType === "emoji_phonics") {
    const emojiQueueSize = Array.from(queue.values()).filter((entry) => (entry.gameType || "truth_or_dare") === "emoji_phonics").length;
    console.log("[emoji_phonics] Emoji queue:", emojiQueueSize);
    const match = candidates[0];
    if (!match) return;
    const seekerRequested = seeker.requestedCategory || "Random";
    const matchRequested = match.requestedCategory || "Random";
    const resolvedCategory = resolveMatchedCategory(seekerRequested, matchRequested, EMOJI_PHONICS_CATEGORIES);
    const roomId = makeId("emoji-room");
    const players = [seeker.user, match.user];
    consumeRematchBypassPair(players[0].id, players[1].id);
    console.log("[emoji_phonics] Matching players:", players[0].username, players[1].username);
    setLastMatchedPair(players[0].id, players[1].id);
    removeUserFromQueue(players[0].id);
    removeUserFromQueue(players[1].id);
    roomChats.set(roomId, []);
    const state = {
      roomId,
      category: resolvedCategory,
      players,
      puzzles: getEmojiPhonicsPuzzles(),
      currentRoundIndex: 0,
      roundWinner: null,
      roundLocked: false,
      scores: { [players[0].id]: 0, [players[1].id]: 0 },
      lastGuessAtByPlayer: { [players[0].id]: 0, [players[1].id]: 0 },
      roundTimer: null,
    };
    emojiPhonicsRooms.set(roomId, state);
    emojiPhonicsRoomByUser.set(players[0].id, roomId);
    emojiPhonicsRoomByUser.set(players[1].id, roomId);
    joinFriendSocketsToRoom(roomId, players[0].id, players[1].id);
    io.to(roomId).emit("match_found", {
      roomId,
      gameType: "emoji_phonics",
      players,
      category: resolvedCategory,
    });
    io.to(roomId).emit("emoji_phonics:start", {
      roomId,
      players,
      category: resolvedCategory,
      totalRounds: EMOJI_PHONICS_ROUND_COUNT,
      timerMs: EMOJI_PHONICS_TIMER_MS,
    });
    emitEmojiPhonicsRound(roomId);
    return;
  }

  if (seekersGameType === "guess_number") {
    const sameMode = candidates.filter((entry) => (entry.mode || "random") === (seeker.mode || "random"));
    const match = sameMode[0] || candidates[0];
    if (!match) return;
    const seekerRange = parseGuessRange(seeker.requestedRange || "0-100");
    const matchRange = parseGuessRange(match.requestedRange || "0-100");
    const finalRange = seeker.requestedRange === "Random" ? matchRange : seekerRange;
    const roomId = makeId("guess-number-room");
    const players = [seeker.user, match.user];
    consumeRematchBypassPair(players[0].id, players[1].id);
    setLastMatchedPair(players[0].id, players[1].id);
    removeUserFromQueue(players[0].id);
    removeUserFromQueue(players[1].id);
    roomChats.set(roomId, []);
    const state = {
      roomId,
      players,
      rangeLabel: finalRange.label,
      maxRange: finalRange.maxRange,
      secrets: {},
      readyStatus: {},
      phase: "select",
      turnPlayerId: players[0].id,
      pendingWinnerId: null,
      finalGuessPlayerId: null,
      scores: { [players[0].id]: 0, [players[1].id]: 0 },
    };
    guessNumberRooms.set(roomId, state);
    guessNumberRoomByUser.set(players[0].id, roomId);
    guessNumberRoomByUser.set(players[1].id, roomId);
    joinFriendSocketsToRoom(roomId, players[0].id, players[1].id);
    io.to(roomId).emit("match_found", {
      roomId,
      gameType: "guess_number",
      players,
      range: finalRange.label,
    });
    io.to(roomId).emit("guess_number:start", {
      roomId,
      players,
      range: finalRange.label,
      maxRange: finalRange.maxRange,
      turnPlayerId: state.turnPlayerId,
    });
    return;
  }

  if (seekersGameType === "tic_tac_toe") {
    const sameMode = candidates.filter((entry) => (entry.mode || "random") === (seeker.mode || "random"));
    const match = sameMode[0] || candidates[0];
    if (!match) return;
    const roomId = makeId("ttt-room");
    const players = [seeker.user, match.user];
    consumeRematchBypassPair(players[0].id, players[1].id);
    setLastMatchedPair(players[0].id, players[1].id);
    removeUserFromQueue(players[0].id);
    removeUserFromQueue(players[1].id);
    roomChats.set(roomId, []);
    const state = {
      roomId,
      players,
      board: Array(9).fill(""),
      symbols: { [players[0].id]: "X", [players[1].id]: "O" },
      turnPlayerId: players[0].id,
      winner: null,
      ended: false,
    };
    ticTacToeRooms.set(roomId, state);
    ticTacToeRoomByUser.set(players[0].id, roomId);
    ticTacToeRoomByUser.set(players[1].id, roomId);
    joinFriendSocketsToRoom(roomId, players[0].id, players[1].id);
    io.to(roomId).emit("match_found", {
      roomId,
      gameType: "tic_tac_toe",
      players,
    });
    io.to(roomId).emit("tic_tac_toe:start", {
      roomId,
      players,
      board: state.board,
      symbols: state.symbols,
      turnPlayerId: state.turnPlayerId,
    });
    return;
  }
  if (seekersGameType === "random_chat") {
    const sorted = [...candidates].sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
    const match = sorted[0];
    if (!match) return;
    const roomId = makeId("random-room");
    const room = {
      id: roomId,
      player1: seeker.user,
      player2: match.user,
      gameType: "random_chat",
      mood: "Random",
      turn: seeker.user.id,
      currentQuestion: "",
      type: null,
    };
    rooms.set(roomId, room);
    roomChats.set(roomId, []);
    consumeRematchBypassPair(seeker.user.id, match.user.id);
    setLastMatchedPair(seeker.user.id, match.user.id);
    removeUserFromQueue(seeker.user.id);
    removeUserFromQueue(match.user.id);
    emitMatchFound(room);
    return;
  }

  const seekerMood = seeker.mood || "Random";
  const compatibleMoodCandidates = candidates.filter((entry) => areCategoriesCompatible(seekerMood, entry.mood || "Random"));
  const match = pickCategoryMatchForSeeker(seekerMood, compatibleMoodCandidates);
  if (!match) return;

  const roomMood = resolveRoomMood(seekerMood, match.mood || "Random");
  const roomId = makeId("room");
  const room = {
    id: roomId,
    player1: seeker.user,
    player2: match.user,
    mood: roomMood,
    turn: seeker.user.id,
    currentQuestion: "",
    type: null,
  };

  rooms.set(roomId, room);
  roomChats.set(roomId, []);
  consumeRematchBypassPair(seeker.user.id, match.user.id);
  setLastMatchedPair(seeker.user.id, match.user.id);
  removeUserFromQueue(seeker.user.id);
  removeUserFromQueue(match.user.id);
  emitMatchFound(room);
  const startPayload = { roomId: room.id, gameType: "truth_or_dare", room };
  io.to(room.id).emit("start_game", startPayload);
  for (const uid of [room.player1.id, room.player2.id]) {
    for (const sid of collectSocketIdsForLogicalUser(uid)) {
      io.to(sid).emit("start_game", startPayload);
    }
  }
}

function retryQueueMatchmaking() {
  if (queue.size < 2) return;
  for (const userId of Array.from(queue.keys())) {
    if (!queue.has(userId)) continue;
    tryMatchFor(userId);
  }
}

function getQuizQuestions(category) {
  const source =
    category === "All"
      ? [...quizQuestionBank]
      : quizQuestionBank.filter((q) => q.category === category);
  if (!source.length) return [];
  const questions = [];
  while (questions.length < QUIZ_QUESTION_COUNT) {
    const shuffled = [...source].sort(() => Math.random() - 0.5);
    for (const item of shuffled) {
      questions.push(item);
      if (questions.length >= QUIZ_QUESTION_COUNT) break;
    }
  }
  return questions;
}

function getWyrQuestions(category) {
  const source =
    category === "All" || category === "Random"
      ? [...wyrQuestionBank]
      : wyrQuestionBank.filter((q) => q.category === category);
  if (!source.length) return [];
  const questions = [];
  while (questions.length < WYR_ROUND_COUNT) {
    const shuffled = [...source].sort(() => Math.random() - 0.5);
    for (const item of shuffled) {
      questions.push(item);
      if (questions.length >= WYR_ROUND_COUNT) break;
    }
  }
  return questions;
}

function getRapidFireQuestions(category) {
  const source =
    category === "All" || category === "Random"
      ? [...rapidFireQuestionBank]
      : rapidFireQuestionBank.filter((q) => q.category === category);
  if (!source.length) return [];
  const questions = [];
  while (questions.length < RAPID_FIRE_QUESTION_COUNT) {
    const shuffled = [...source].sort(() => Math.random() - 0.5);
    for (const item of shuffled) {
      questions.push(item);
      if (questions.length >= RAPID_FIRE_QUESTION_COUNT) break;
    }
  }
  return questions;
}

function getPersonalityMatchQuestions(category) {
  const source =
    category === "All" || category === "Random" || !category
      ? personalityMatchQuestionBank
      : personalityMatchQuestionBank.filter((item) => item.category === category);
  const pool = source.length ? source : personalityMatchQuestionBank;
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  const questions = [];
  for (const item of shuffled) {
    questions.push(item);
    if (questions.length >= PERSONALITY_MATCH_QUESTION_COUNT) break;
  }
  while (questions.length < PERSONALITY_MATCH_QUESTION_COUNT) {
    const pick = personalityMatchQuestionBank[Math.floor(Math.random() * personalityMatchQuestionBank.length)];
    questions.push(pick);
  }
  return questions;
}

function getEmojiPhonicsPuzzles() {
  const byDifficulty = {
    Easy: emojiPhonicsPuzzleBank.filter((item) => item.difficulty === "Easy"),
    Medium: emojiPhonicsPuzzleBank.filter((item) => item.difficulty === "Medium"),
    Hard: emojiPhonicsPuzzleBank.filter((item) => item.difficulty === "Hard"),
  };
  return EMOJI_PHONICS_ROUND_DIFFICULTIES.map((difficulty) => {
    const pool = byDifficulty[difficulty]?.length ? byDifficulty[difficulty] : emojiPhonicsPuzzleBank;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return { ...pick };
  });
}


function cleanupQuizRoom(roomId) {
  const state = quizRooms.get(roomId);
  if (!state) return;
  if (state.questionTimer) clearTimeout(state.questionTimer);
  if (state.autoReadyTimer) clearTimeout(state.autoReadyTimer);
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  rememberChatParticipantsForGameRoom(roomId, state.players);
  for (const playerId of state.players.map((p) => p.id)) {
    quizRoomByUser.delete(playerId);
  }
  scheduleRoomChatCleanup(roomId, "quiz_end");
  quizRooms.delete(roomId);
}

function cleanupWyrRoom(roomId) {
  const state = wyrRooms.get(roomId);
  if (!state) return;
  if (state.questionTimer) clearTimeout(state.questionTimer);
  if (state.autoReadyTimer) clearTimeout(state.autoReadyTimer);
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  rememberChatParticipantsForGameRoom(roomId, state.players);
  for (const playerId of state.players.map((p) => p.id)) {
    wyrRoomByUser.delete(playerId);
  }
  scheduleRoomChatCleanup(roomId, "wyr_end");
  wyrRooms.delete(roomId);
}

function cleanupRapidFireRoom(roomId) {
  const state = rapidFireRooms.get(roomId);
  if (!state) return;
  if (state.gameTimer) clearTimeout(state.gameTimer);
  rememberChatParticipantsForGameRoom(roomId, state.players);
  for (const playerId of state.players.map((p) => p.id)) {
    rapidFireRoomByUser.delete(playerId);
  }
  scheduleRoomChatCleanup(roomId, "rapid_end");
  rapidFireRooms.delete(roomId);
}

function cleanupPersonalityMatchRoom(roomId) {
  const state = personalityMatchRooms.get(roomId);
  if (!state) return;
  if (state.roundTimer) clearTimeout(state.roundTimer);
  rememberChatParticipantsForGameRoom(roomId, state.players);
  for (const playerId of state.players.map((p) => p.id)) {
    personalityMatchRoomByUser.delete(playerId);
  }
  scheduleRoomChatCleanup(roomId, "personality_end");
  personalityMatchRooms.delete(roomId);
}

function cleanupEmojiPhonicsRoom(roomId) {
  const state = emojiPhonicsRooms.get(roomId);
  if (!state) return;
  if (state.roundTimer) clearTimeout(state.roundTimer);
  rememberChatParticipantsForGameRoom(roomId, state.players);
  for (const playerId of state.players.map((p) => p.id)) {
    emojiPhonicsRoomByUser.delete(playerId);
  }
  scheduleRoomChatCleanup(roomId, "emoji_end");
  emojiPhonicsRooms.delete(roomId);
}

function cleanupGuessNumberRoom(roomId) {
  const state = guessNumberRooms.get(roomId);
  if (!state) return;
  rememberChatParticipantsForGameRoom(roomId, state.players);
  for (const playerId of state.players.map((p) => p.id)) {
    guessNumberRoomByUser.delete(playerId);
  }
  scheduleRoomChatCleanup(roomId, "guess_end");
  guessNumberRooms.delete(roomId);
}

function cleanupTicTacToeRoom(roomId) {
  const state = ticTacToeRooms.get(roomId);
  if (!state) return;
  rememberChatParticipantsForGameRoom(roomId, state.players);
  for (const playerId of state.players.map((p) => p.id)) {
    ticTacToeRoomByUser.delete(playerId);
  }
  scheduleRoomChatCleanup(roomId, "ttt_end");
  ticTacToeRooms.delete(roomId);
}

function emitRapidFireQuestionToPlayer(roomId, playerId) {
  const state = rapidFireRooms.get(roomId);
  if (!state) return;
  const playerQuestionIndex = state.progressByPlayer[playerId] || 0;
  const question = state.questions[playerQuestionIndex];
  if (!question) return;
  const socketId = onlineUsers.get(playerId)?.socketId;
  if (!socketId) return;
  io.to(socketId).emit("rapid_fire:question", {
    roomId,
    index: playerQuestionIndex + 1,
    total: state.questions.length,
    question: {
      question: question.question,
      options: question.options,
      category: question.category,
    },
    scores: state.scores,
  });
}

function emitPersonalityMatchQuestion(roomId) {
  const state = personalityMatchRooms.get(roomId);
  if (!state) return;
  if (state.currentQuestionIndex >= state.questions.length) {
    const [a, b] = state.players.map((p) => p.id);
    const answersA = state.answersByPlayer[a] || [];
    const answersB = state.answersByPlayer[b] || [];
    let matchedCount = 0;
    const details = [];
    for (let i = 0; i < state.questions.length; i += 1) {
      const answerA = answersA[i] || null;
      const answerB = answersB[i] || null;
      const matched = !!answerA && !!answerB && answerA === answerB;
      if (matched) matchedCount += 1;
      details.push({
        questionIndex: i + 1,
        question: state.questions[i].question,
        answerByPlayer: { [a]: answerA, [b]: answerB },
        matched,
      });
    }
    const total = state.questions.length || 1;
    const matchPercent = Math.round((matchedCount / total) * 100);
    io.to(roomId).emit("personality_match:end", {
      roomId,
      matchedCount,
      totalQuestions: state.questions.length,
      matchPercent,
      details,
    });
    // Delay cleanup to allow chat messages on end screen
    setTimeout(() => cleanupPersonalityMatchRoom(roomId), 300000); // 5 minutes
    return;
  }
  const question = state.questions[state.currentQuestionIndex];
  state.roundResolved = false;
  state.currentAnswers = {};
  if (state.roundTimer) clearTimeout(state.roundTimer);
  io.to(roomId).emit("personality_match:question", {
    roomId,
    index: state.currentQuestionIndex + 1,
    total: state.questions.length,
    question: {
      question: question.question,
      optionA: question.optionA,
      optionB: question.optionB,
      category: question.category,
    },
    timerMs: PERSONALITY_MATCH_TIMER_MS,
    category: state.category,
  });
  state.pmRoundStartedAt = Date.now();
  state.roundTimer = setTimeout(() => {
    const latest = personalityMatchRooms.get(roomId);
    if (!latest || latest.roundResolved) return;
    latest.roundResolved = true;
    io.to(roomId).emit("personality_match:question_end", {
      roomId,
      index: latest.currentQuestionIndex + 1,
      answers: latest.currentAnswers,
      reason: "timeout",
    });
    latest.currentQuestionIndex += 1;
    emitPersonalityMatchQuestion(roomId);
  }, PERSONALITY_MATCH_TIMER_MS);
}

function finishEmojiPhonicsRound(roomId, reason = "timeout", winnerId = null) {
  const state = emojiPhonicsRooms.get(roomId);
  if (!state || state.roundLocked) return;
  state.roundLocked = true;
  state.roundWinner = winnerId || null;
  if (state.roundTimer) {
    clearTimeout(state.roundTimer);
    state.roundTimer = null;
  }
  const puzzle = state.puzzles[state.currentRoundIndex];
  if (!puzzle) return;
  if (winnerId && state.scores[winnerId] !== undefined) {
    state.scores[winnerId] += 10;
  }
  io.to(roomId).emit("emoji_phonics:round_result", {
    roomId,
    round: state.currentRoundIndex + 1,
    winner: winnerId,
    answer: puzzle.answer,
    message: winnerId ? "Round cracked!" : "No one guessed it ðŸ˜…",
    reason,
    scores: state.scores,
  });
  state.currentRoundIndex += 1;
  setTimeout(() => {
    const latest = emojiPhonicsRooms.get(roomId);
    if (!latest) return;
    emitEmojiPhonicsRound(roomId);
  }, 2500);
}

function emitEmojiPhonicsRound(roomId) {
  const state = emojiPhonicsRooms.get(roomId);
  if (!state) return;
  if (state.currentRoundIndex >= state.puzzles.length) {
    const [a, b] = state.players.map((p) => p.id);
    const winner =
      state.scores[a] === state.scores[b]
        ? "draw"
        : state.scores[a] > state.scores[b]
          ? a
          : b;
    io.to(roomId).emit("emoji_phonics:end", {
      roomId,
      scores: state.scores,
      winner,
    });
    cleanupEmojiPhonicsRoom(roomId);
    return;
  }
  state.roundLocked = false;
  state.roundWinner = null;
  const puzzle = state.puzzles[state.currentRoundIndex];
  io.to(roomId).emit("emoji_phonics:round", {
    roomId,
    round: state.currentRoundIndex + 1,
    totalRounds: state.puzzles.length,
    puzzle: {
      emojis: puzzle.emojis,
      difficulty: EMOJI_PHONICS_ROUND_DIFFICULTIES[state.currentRoundIndex] || puzzle.difficulty,
    },
    timerMs: EMOJI_PHONICS_TIMER_MS,
    scores: state.scores,
  });
  state.emojiRoundStartedAt = Date.now();
  state.roundTimer = setTimeout(() => {
    finishEmojiPhonicsRound(roomId, "timeout", null);
  }, EMOJI_PHONICS_TIMER_MS);
}

function emitWyrQuestion(roomId) {
  const state = wyrRooms.get(roomId);
  if (!state) return;
  if (state.autoReadyTimer) {
    clearTimeout(state.autoReadyTimer);
    state.autoReadyTimer = null;
  }
  if (state.currentQuestionIndex >= state.questions.length) {
    const agreedCount = state.roundResults.filter((round) => round.sameChoice).length;
    io.to(roomId).emit("wyr:end", { roomId, agreedCount, rounds: state.roundResults });
    cleanupWyrRoom(roomId);
    return;
  }
  state.answers = {};
  state.readyStatus = {};
  state.questionStartedAt = Date.now();
  const question = state.questions[state.currentQuestionIndex];
  io.to(roomId).emit("wyr:question", {
    roomId,
    index: state.currentQuestionIndex + 1,
    total: state.questions.length,
    question,
    timerMs: WYR_TIMER_MS,
  });
  state.questionTimer = setTimeout(() => finalizeWyrQuestion(roomId), WYR_TIMER_MS);
}

function finalizeWyrQuestion(roomId) {
  const state = wyrRooms.get(roomId);
  if (!state) return;
  if (state.lastResolvedQuestionIndex === state.currentQuestionIndex) return;
  state.lastResolvedQuestionIndex = state.currentQuestionIndex;
  if (state.questionTimer) {
    clearTimeout(state.questionTimer);
    state.questionTimer = null;
  }
  const [a, b] = state.players.map((p) => p.id);
  const choiceA = state.answers[a] || null;
  const choiceB = state.answers[b] || null;
  const sameChoice = !!choiceA && !!choiceB && choiceA === choiceB;
  const roundResult = {
    questionIndex: state.currentQuestionIndex + 1,
    choiceByPlayer: {
      [a]: choiceA,
      [b]: choiceB,
    },
    sameChoice,
  };
  state.roundResults.push(roundResult);
  io.to(roomId).emit("wyr:result", {
    roomId,
    roundResult,
    feedbackByPlayer: {
      [a]: sameChoice ? "Same choice! ðŸ”¥" : "Different choices ðŸ˜„",
      [b]: sameChoice ? "Same choice! ðŸ”¥" : "Different choices ðŸ˜„",
    },
  });
  const isLastRound = state.currentQuestionIndex >= state.questions.length - 1;
  state.currentQuestionIndex += 1;
  if (isLastRound) {
    const agreedCount = state.roundResults.filter((round) => round.sameChoice).length;
    setTimeout(() => {
      const latestState = wyrRooms.get(roomId);
      if (!latestState) return;
      io.to(roomId).emit("wyr:end", { roomId, agreedCount, rounds: latestState.roundResults });
      cleanupWyrRoom(roomId);
    }, 1500);
    return;
  }
}

function startWyrCountdown(roomId) {
  const state = wyrRooms.get(roomId);
  if (!state) return;
  if (state.autoReadyTimer) {
    clearTimeout(state.autoReadyTimer);
    state.autoReadyTimer = null;
  }
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  let tick = 3;
  state.wyrCountdownValue = tick;
  io.to(roomId).emit("wyr:countdown", { roomId, value: tick });
  state.countdownTimer = setInterval(() => {
    tick -= 1;
    state.wyrCountdownValue = tick > 0 ? tick : 0;
    if (tick > 0) {
      io.to(roomId).emit("wyr:countdown", { roomId, value: tick });
      return;
    }
    clearInterval(state.countdownTimer);
    state.countdownTimer = null;
    state.wyrCountdownValue = 0;
    emitWyrQuestion(roomId);
  }, 1000);
}

function emitQuizQuestion(roomId) {
  const state = quizRooms.get(roomId);
  if (!state) return;
  if (state.currentQuestionIndex >= state.questions.length) {
    const [a, b] = state.players.map((p) => p.id);
    const winner =
      state.scores[a] === state.scores[b]
        ? "draw"
        : state.scores[a] > state.scores[b]
          ? a
          : b;
    io.to(roomId).emit("quiz:end", { roomId, scores: state.scores, winner });
    cleanupQuizRoom(roomId);
    return;
  }
  state.answers = {};
  state.readyStatus = {};
  state.questionStartedAt = Date.now();
  const question = state.questions[state.currentQuestionIndex];
  io.to(roomId).emit("quiz:question", {
    roomId,
    index: state.currentQuestionIndex + 1,
    total: state.questions.length,
    question: {
      question: question.question,
      options: question.options,
      category: question.category,
    },
    timerMs: QUIZ_TIMER_MS,
    scores: state.scores,
  });
  state.questionTimer = setTimeout(() => finalizeQuizQuestion(roomId), QUIZ_TIMER_MS);
}

function finalizeQuizQuestion(roomId) {
  const state = quizRooms.get(roomId);
  if (!state) return;
  if (state.lastResolvedQuestionIndex === state.currentQuestionIndex) return;
  state.lastResolvedQuestionIndex = state.currentQuestionIndex;
  if (state.questionTimer) {
    clearTimeout(state.questionTimer);
    state.questionTimer = null;
  }
  const question = state.questions[state.currentQuestionIndex];
  const resultByPlayer = {};
  const unresolvedAt = state.questionStartedAt + QUIZ_TIMER_MS;
  const answers = state.players.map((player) => {
    const answer = state.answers[player.id] || null;
    const answeredAt = answer?.answeredAt ?? unresolvedAt;
    const correct = !!answer && answer.answerIndex === question.correctIndex;
    return {
      playerId: player.id,
      selectedOption: answer?.answerIndex ?? null,
      isCorrect: correct,
      answeredAt,
      responseTimeMs: answer?.responseTimeMs ?? null,
    };
  });
  answers.sort((a, b) => a.answeredAt - b.answeredAt);
  const first = answers[0];
  const second = answers[1];
  let firstPoints = 0;
  let secondPoints = 0;
  if (first.isCorrect && second.isCorrect) {
    firstPoints = 10;
    secondPoints = 5;
  } else if (!first.isCorrect && second.isCorrect) {
    firstPoints = 0;
    secondPoints = 10;
  } else if (first.isCorrect && !second.isCorrect) {
    firstPoints = 10;
    secondPoints = 0;
  }
  const pointsByPlayer = {
    [first.playerId]: firstPoints,
    [second.playerId]: secondPoints,
  };
  for (const answer of answers) {
    const points = pointsByPlayer[answer.playerId] ?? 0;
    state.scores[answer.playerId] += points;
    resultByPlayer[answer.playerId] = {
      answered: answer.responseTimeMs != null,
      answerIndex: answer.selectedOption,
      responseTimeMs: answer.responseTimeMs,
      correct: answer.isCorrect,
      points,
    };
  }
  const [a, b] = state.players.map((p) => p.id);
  const feedback = {
    [a]:
      answers[0].playerId === a ? "You answered first" : "Opponent answered faster",
    [b]:
      answers[0].playerId === b ? "You answered first" : "Opponent answered faster",
  };
  io.to(roomId).emit("quiz:result", {
    roomId,
    correctIndex: question.correctIndex,
    resultByPlayer,
    feedback,
    scores: state.scores,
    questionIndex: state.currentQuestionIndex + 1,
  });
  const isLastQuestion = state.currentQuestionIndex >= state.questions.length - 1;
  state.currentQuestionIndex += 1;
  if (isLastQuestion) {
    const [a, b] = state.players.map((p) => p.id);
    const winner =
      state.scores[a] === state.scores[b]
        ? "draw"
        : state.scores[a] > state.scores[b]
          ? a
          : b;
    setTimeout(() => {
      const latestState = quizRooms.get(roomId);
      if (!latestState) return;
      io.to(roomId).emit("quiz:end", { roomId, scores: latestState.scores, winner });
      cleanupQuizRoom(roomId);
    }, 1500);
    return;
  }
}

function startQuizCountdown(roomId) {
  const state = quizRooms.get(roomId);
  if (!state) return;
  const readyCount = state.players.filter((p) => !!state.readyStatus[p.id]).length;
  const isInitialQuestionStart = state.currentQuestionIndex === 0 && state.questionStartedAt === 0;
  if (!isInitialQuestionStart && readyCount === 0) return;
  if (state.autoReadyTimer) {
    clearTimeout(state.autoReadyTimer);
    state.autoReadyTimer = null;
  }
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  let tick = 3;
  state.quizCountdownValue = tick;
  io.to(roomId).emit("quiz:countdown", { roomId, value: tick });
  state.countdownTimer = setInterval(() => {
    tick -= 1;
    state.quizCountdownValue = tick > 0 ? tick : 0;
    if (tick > 0) {
      io.to(roomId).emit("quiz:countdown", { roomId, value: tick });
      return;
    }
    clearInterval(state.countdownTimer);
    state.countdownTimer = null;
    state.quizCountdownValue = 0;
    emitQuizQuestion(roomId);
  }, 1000);
}

/** Replay active game events to one socket (friend room / UI mounted after server broadcast). */
function resyncActiveGameToSocket(socket, roomId) {
  const rid = canonicalGameRoomId(roomId);
  const uid = socket?.data?.userId;
  if (!socket?.id || !rid || !uid) return;
  if (!canUserAccessRoom(rid, uid)) return;

  const emit1 = (ev, data) => io.to(socket.id).emit(ev, data);

  const q = quizRooms.get(rid);
  if (q) {
    emit1("quiz:start", {
      roomId: rid,
      players: q.players,
      category: q.category,
      totalQuestions: q.questions.length,
    });
    const cd = q.quizCountdownValue;
    if (q.countdownTimer && cd != null && cd > 0) {
      emit1("quiz:countdown", { roomId: rid, value: cd });
      return;
    }
    if (
      q.questionTimer &&
      q.currentQuestionIndex < q.questions.length &&
      q.questionStartedAt > 0
    ) {
      const remaining = Math.max(0, QUIZ_TIMER_MS - (Date.now() - q.questionStartedAt));
      const question = q.questions[q.currentQuestionIndex];
      if (remaining > 0 && question) {
        emit1("quiz:question", {
          roomId: rid,
          index: q.currentQuestionIndex + 1,
          total: q.questions.length,
          question: {
            question: question.question,
            options: question.options,
            category: question.category,
          },
          timerMs: remaining,
          scores: q.scores,
        });
      }
    }
    return;
  }

  const w = wyrRooms.get(rid);
  if (w) {
    emit1("wyr:start", {
      roomId: rid,
      players: w.players,
      category: w.category,
      totalRounds: w.questions?.length || WYR_ROUND_COUNT,
    });
    const wcd = w.wyrCountdownValue;
    if (w.countdownTimer && wcd != null && wcd > 0) {
      emit1("wyr:countdown", { roomId: rid, value: wcd });
      return;
    }
    if (
      w.questionTimer &&
      w.currentQuestionIndex < w.questions.length &&
      w.questionStartedAt > 0
    ) {
      const question = w.questions[w.currentQuestionIndex];
      const remaining = Math.max(0, WYR_TIMER_MS - (Date.now() - w.questionStartedAt));
      if (remaining > 0 && question) {
        emit1("wyr:question", {
          roomId: rid,
          index: w.currentQuestionIndex + 1,
          total: w.questions.length,
          question,
          timerMs: remaining,
        });
      }
    }
    return;
  }

  const rf = rapidFireRooms.get(rid);
  if (rf) {
    const endsAt = rf.gameEndsAt || Date.now();
    const remaining = Math.max(0, endsAt - Date.now());
    emit1("rapid_fire:start", {
      roomId: rid,
      players: rf.players,
      category: rf.category,
      gameTimerMs: remaining,
      gameEndsAt: endsAt,
    });
    const idx = rf.progressByPlayer[uid] ?? 0;
    const question = rf.questions[idx];
    if (question && remaining > 0) {
      emit1("rapid_fire:question", {
        roomId: rid,
        index: idx + 1,
        total: rf.questions.length,
        question: {
          question: question.question,
          options: question.options,
          category: question.category,
        },
        scores: rf.scores,
      });
    }
    return;
  }

  const pm = personalityMatchRooms.get(rid);
  if (pm) {
    emit1("personality_match:start", {
      roomId: rid,
      players: pm.players,
      category: pm.category,
      totalQuestions: pm.questions?.length || PERSONALITY_MATCH_QUESTION_COUNT,
    });
    if (
      pm.roundTimer &&
      pm.currentQuestionIndex < pm.questions.length &&
      pm.pmRoundStartedAt > 0 &&
      !pm.roundResolved
    ) {
      const remainMs = Math.max(0, PERSONALITY_MATCH_TIMER_MS - (Date.now() - pm.pmRoundStartedAt));
      const question = pm.questions[pm.currentQuestionIndex];
      if (remainMs > 0 && question) {
        emit1("personality_match:question", {
          roomId: rid,
          index: pm.currentQuestionIndex + 1,
          total: pm.questions.length,
          question: {
            question: question.question,
            optionA: question.optionA,
            optionB: question.optionB,
            category: question.category,
          },
          timerMs: remainMs,
          category: pm.category,
        });
      }
    }
    return;
  }

  const em = emojiPhonicsRooms.get(rid);
  if (em) {
    emit1("emoji_phonics:start", {
      roomId: rid,
      players: em.players,
      category: em.category,
      totalRounds: em.puzzles?.length || EMOJI_PHONICS_ROUND_COUNT,
      timerMs: EMOJI_PHONICS_TIMER_MS,
    });
    if (
      em.roundTimer &&
      em.currentRoundIndex < em.puzzles.length &&
      em.emojiRoundStartedAt > 0 &&
      !em.roundLocked
    ) {
      const remainMs = Math.max(0, EMOJI_PHONICS_TIMER_MS - (Date.now() - em.emojiRoundStartedAt));
      const puzzle = em.puzzles[em.currentRoundIndex];
      if (remainMs > 0 && puzzle) {
        emit1("emoji_phonics:round", {
          roomId: rid,
          round: em.currentRoundIndex + 1,
          totalRounds: em.puzzles.length,
          puzzle: {
            emojis: puzzle.emojis,
            difficulty: EMOJI_PHONICS_ROUND_DIFFICULTIES[em.currentRoundIndex] || puzzle.difficulty,
          },
          timerMs: remainMs,
          scores: em.scores,
        });
      }
    }
    return;
  }

  const gn = guessNumberRooms.get(rid);
  if (gn) {
    emit1("guess_number:start", {
      roomId: rid,
      players: gn.players,
      range: gn.rangeLabel,
      maxRange: gn.maxRange,
      turnPlayerId: gn.turnPlayerId,
    });
    emit1("guess_number:ready_update", { roomId: rid, readyStatus: gn.readyStatus || {} });
    if (gn.phase === "guess") {
      emit1("guess_number:guess_phase", {
        roomId: rid,
        turnPlayerId: gn.turnPlayerId,
        range: gn.rangeLabel,
      });
    }
    return;
  }

  const tt = ticTacToeRooms.get(rid);
  if (tt) {
    emit1("tic_tac_toe:start", {
      roomId: rid,
      players: tt.players,
      board: tt.board,
      symbols: tt.symbols,
      turnPlayerId: tt.turnPlayerId,
    });
    emit1("tic_tac_toe:update", {
      roomId: rid,
      board: tt.board,
      turnPlayerId: tt.turnPlayerId,
      winner: tt.winner,
      ended: tt.ended,
      symbols: tt.symbols,
    });
  }
}


io.on("connection", (socket) => {
  console.log("[socket] connected", socket.id);

  socket.on("registerUser", (user) => {
    if (!user?.id) return;
    clearPendingDisconnect(user.id);
    const existing = onlineUsers.get(user.id);
    const socketIds = new Set(existing?.socketIds || []);
    socketIds.add(socket.id);
    onlineUsers.set(user.id, { user, socketId: socket.id, socketIds });
    socketToUserId.set(socket.id, user.id);
    knownUsers.set(user.id, user);
    socket.data.userId = user.id;
    broadcastOnlineUsers();
    io.emit("user_online", { userId: user.id, user });
    rejoinActiveRoomsForUser(socket, user.id);
    emitFriendState(user.id);
    console.log("[socket] registerUser", user.id, user.username, "socket=", socket.id, "connections=", socketIds.size);
    console.log("[socket] userSocketMap", getUserSocketMapSnapshot());
  });

  socket.on("friend:sync", ({ userId } = {}) => {
    const uid = userId || socket.data.userId;
    if (!uid) return;
    emitFriendState(uid);
  });

  socket.on("friend:search_users", ({ query, userId } = {}) => {
    const requesterId = userId || socket.data.userId;
    if (!requesterId) return;
    const results = searchUsersByUsername(query, requesterId);
    socket.emit("friend:search_results", { query: String(query || ""), users: results });
  });

  socket.on("friend_request:send", ({ fromUser, toUserId }) => {
    const fromUserId = fromUser?.id || socket.data.userId;
    if (!fromUserId || !toUserId || fromUserId === toUserId) return;
    if (areFriends(fromUserId, toUserId)) return;

    const duplicate = Array.from(pendingFriendRequests.values()).find(
      (entry) =>
        (entry.fromUserId === fromUserId && entry.toUserId === toUserId) ||
        (entry.fromUserId === toUserId && entry.toUserId === fromUserId),
    );
    if (duplicate) return;

    const requestId = makeId("friend-req");
    pendingFriendRequests.set(requestId, {
      requestId,
      fromUserId,
      toUserId,
      createdAt: Date.now(),
    });

    const from = getUserSnapshot(fromUserId);
    const toSocketId = onlineUsers.get(toUserId)?.socketId;
    if (toSocketId) {
      io.to(toSocketId).emit("friend_request:received", {
        requestId,
        from,
      });
    }
    const fromSocketId = onlineUsers.get(fromUserId)?.socketId;
    if (fromSocketId) {
      io.to(fromSocketId).emit("friend_request:sent", {
        requestId,
        toUserId,
      });
    }
    emitFriendStateForUsers([fromUserId, toUserId]);
  });

  socket.on("friend_request:respond", ({ requestId, accepted, byUser } = {}) => {
    const request = pendingFriendRequests.get(requestId);
    if (!request) return;
    const responderId = byUser?.id || socket.data.userId;
    if (!responderId || request.toUserId !== responderId) return;
    pendingFriendRequests.delete(requestId);

    const requesterId = request.fromUserId;
    const responder = getUserSnapshot(responderId);
    const requester = getUserSnapshot(requesterId);

    if (!accepted) {
      const requesterSocket = onlineUsers.get(requesterId)?.socketId;
      if (requesterSocket) {
        io.to(requesterSocket).emit("friend_request:rejected", {
          requestId,
          byUser: responder,
        });
      }
      emitFriendStateForUsers([requesterId, responderId]);
      return;
    }

    getOrCreateFriendSet(requesterId).add(responderId);
    getOrCreateFriendSet(responderId).add(requesterId);

    const requesterSocket = onlineUsers.get(requesterId)?.socketId;
    const responderSocket = onlineUsers.get(responderId)?.socketId;
    if (requesterSocket) {
      io.to(requesterSocket).emit("friend_request:accepted", {
        requestId,
        friend: responder,
      });
    }
    if (responderSocket) {
      io.to(responderSocket).emit("friend_request:accepted", {
        requestId,
        friend: requester,
      });
    }
    emitFriendStateForUsers([requesterId, responderId]);
  });

  socket.on("friend:unfriend", ({ userId, friendId } = {}) => {
    const socketUserId = String(socket.data.userId || "").trim();
    const requestedUserId = String(userId || "").trim();
    const currentUserId = socketUserId || requestedUserId;
    const targetFriendId = String(friendId || "").trim();
    if (!currentUserId || !targetFriendId || currentUserId === targetFriendId) return;

    const possibleCurrentIds = Array.from(new Set([currentUserId, socketUserId, requestedUserId].filter(Boolean)));
    const currentAliasIds = Array.from(new Set(possibleCurrentIds.flatMap((uid) => getAliasUserIds(uid))));
    const targetAliasIds = getAliasUserIds(targetFriendId);
    const normalizeName = (value) => String(value || "").trim().toLowerCase();
    const currentAliasNames = new Set(currentAliasIds.map((uid) => normalizeName(getUserSnapshot(uid)?.username)).filter(Boolean));
    const targetAliasNames = new Set(targetAliasIds.map((uid) => normalizeName(getUserSnapshot(uid)?.username)).filter(Boolean));
    const touchedUserIds = new Set();
    const belongsToCurrent = (uid) => {
      const id = String(uid || "").trim();
      if (!id) return false;
      if (currentAliasIds.includes(id)) return true;
      return currentAliasNames.has(normalizeName(getUserSnapshot(id)?.username));
    };
    const belongsToTarget = (uid) => {
      const id = String(uid || "").trim();
      if (!id) return false;
      if (targetAliasIds.includes(id)) return true;
      return targetAliasNames.has(normalizeName(getUserSnapshot(id)?.username));
    };

    for (const currentAliasId of currentAliasIds) {
      for (const targetAliasId of targetAliasIds) {
        getOrCreateFriendSet(currentAliasId).delete(targetAliasId);
        getOrCreateFriendSet(targetAliasId).delete(currentAliasId);
        touchedUserIds.add(currentAliasId);
        touchedUserIds.add(targetAliasId);
      }
    }

    // Hard cleanup: remove stale edges created by older temp IDs / aliases.
    for (const [uid, friendSet] of friendsByUser.entries()) {
      const uidBelongsCurrent = belongsToCurrent(uid);
      const uidBelongsTarget = belongsToTarget(uid);
      if (!uidBelongsCurrent && !uidBelongsTarget) continue;
      for (const fid of Array.from(friendSet.values())) {
        if ((uidBelongsCurrent && belongsToTarget(fid)) || (uidBelongsTarget && belongsToCurrent(fid))) {
          friendSet.delete(fid);
          getOrCreateFriendSet(fid).delete(uid);
          touchedUserIds.add(uid);
          touchedUserIds.add(fid);
        }
      }
    }

    for (const [requestId, request] of pendingFriendRequests.entries()) {
      const samePair = currentAliasIds.some(
        (currentAliasId) =>
          targetAliasIds.some(
            (targetAliasId) =>
              (request.fromUserId === currentAliasId && request.toUserId === targetAliasId) ||
              (request.fromUserId === targetAliasId && request.toUserId === currentAliasId),
          ),
      );
      if (samePair) pendingFriendRequests.delete(requestId);
    }

    for (const currentAliasId of currentAliasIds) {
      const currentSocketId = onlineUsers.get(currentAliasId)?.socketId;
      if (currentSocketId) {
        io.to(currentSocketId).emit("friend:unfriended", { userId: currentAliasId, friendId: targetFriendId });
      }
    }
    for (const targetAliasId of targetAliasIds) {
      const friendSocketId = onlineUsers.get(targetAliasId)?.socketId;
      if (friendSocketId) {
        io.to(friendSocketId).emit("friend:unfriended", { userId: targetAliasId, friendId: currentUserId });
      }
    }

    emitFriendStateForUsers(Array.from(new Set([...currentAliasIds, ...targetAliasIds, ...Array.from(touchedUserIds)])));
  });

  socket.on("friend:join_chat", ({ userId, friendId } = {}) => {
    const currentUserId = userId || socket.data.userId;
    if (!currentUserId || !friendId) return;
    if (!areFriends(currentUserId, friendId)) return;
    const roomId = getFriendRoomId(currentUserId, friendId);
    socket.join(roomId);
    socket.data.friendRoomId = roomId;
    io.to(socket.id).emit("friend:chat_sync", {
      roomId,
      friendId,
      messages: friendPrivateChats.get(roomId) || [],
    });
  });

  socket.on("friend:send_message", ({ roomId, fromUserId, toUserId, message } = {}) => {
    if (!roomId || !fromUserId || !toUserId || !message?.id || !message?.text) return;
    const senderId = socket.data.userId;
    if (!senderId || senderId !== fromUserId) return;
    if (!areFriends(fromUserId, toUserId)) return;
    const expectedRoomId = getFriendRoomId(fromUserId, toUserId);
    if (roomId !== expectedRoomId) return;

    const current = friendPrivateChats.get(roomId) || [];
    const exists = current.some((m) => m?.id === message.id);
    if (!exists) {
      const next = [...current, { ...message, senderId: fromUserId, createdAt: message.createdAt || Date.now() }];
      friendPrivateChats.set(roomId, next);
      trimFriendChatInMemory(roomId);
      void persistFriendMessage(roomId, fromUserId, toUserId, message);
    }
    io.to(roomId).emit("friend:receive_message", {
      roomId,
      friendId: toUserId,
      message: { ...message, senderId: fromUserId, createdAt: message.createdAt || Date.now() },
    });
  });

  socket.on("joinQueue", (entry) => {
    if (!entry?.user?.id || !entry?.mood) return;
    queue.set(entry.user.id, {
      user: entry.user,
      mood: entry.mood,
      gameType: "truth_or_dare",
      joinedAt: Date.now(),
    });
    io.emit("queueUpdated", Array.from(queue.values()));
    tryMatchFor(entry.user.id);
  });

  socket.on("find_match", ({ user, gameType, mode, extra }) => {
    if (!user?.id || !gameType) return;
    if (quizRoomByUser.has(user.id)) return;
    if (wyrRoomByUser.has(user.id)) return;
    if (rapidFireRoomByUser.has(user.id)) return;
    if (personalityMatchRoomByUser.has(user.id)) return;
    if (emojiPhonicsRoomByUser.has(user.id)) return;
    if (guessNumberRoomByUser.has(user.id)) return;
    if (ticTacToeRoomByUser.has(user.id)) return;
    if (queue.has(user.id)) {
      const existing = queue.get(user.id);
      const sameGame = existing && (existing.gameType || "truth_or_dare") === gameType;
      if (sameGame) {
        tryMatchFor(user.id);
        return;
      }
      removeUserFromQueue(user.id);
    }
    if (gameType === "quiz") {
      const requestedCategory = extra?.category;
      if (!requestedCategory) return;
      const effectiveCategory = resolveQuizMatchCategory(requestedCategory);
      console.log("[quiz] User joined matchmaking (quiz)", user.id, mode || "random", requestedCategory, "=>", effectiveCategory);
      queue.set(user.id, {
        user,
        gameType: "quiz",
        mode: mode || "random",
        requestedCategory,
        effectiveCategory,
        joinedAt: Date.now(),
      });
      tryMatchFor(user.id);
      return;
    }
    if (gameType === "would_you_rather") {
      const requestedCategory = extra?.category;
      if (!requestedCategory) return;
      const effectiveCategory = resolveWyrMatchCategory(requestedCategory);
      console.log("[wyr] User joined matchmaking", user.id, mode || "random", requestedCategory, "=>", effectiveCategory);
      queue.set(user.id, {
        user,
        gameType: "would_you_rather",
        mode: mode || "random",
        requestedCategory,
        effectiveCategory,
        joinedAt: Date.now(),
      });
      tryMatchFor(user.id);
      return;
    }
    if (gameType === "rapid_fire") {
      const requestedCategory = extra?.category;
      if (!requestedCategory) return;
      const effectiveCategory = resolveRapidFireMatchCategory(requestedCategory);
      queue.set(user.id, {
        user,
        gameType: "rapid_fire",
        mode: mode || "random",
        requestedCategory,
        effectiveCategory,
        joinedAt: Date.now(),
      });
      tryMatchFor(user.id);
      return;
    }
    if (gameType === "personality_match") {
      const requestedCategory = extra?.category ?? "Random";
      const effectiveCategory = resolvePersonalityMatchCategory(requestedCategory);
      queue.set(user.id, {
        user,
        gameType: "personality_match",
        mode: mode || "random",
        requestedCategory,
        effectiveCategory,
        joinedAt: Date.now(),
      });
      tryMatchFor(user.id);
      return;
    }
    if (gameType === "emoji_phonics") {
      const requestedCategory = extra?.category || "Random";
      const effectiveCategory = resolveEmojiPhonicsCategory(requestedCategory);
      queue.set(user.id, {
        user,
        gameType: "emoji_phonics",
        mode: mode || "random",
        requestedCategory,
        effectiveCategory,
        joinedAt: Date.now(),
      });
      const emojiQueueSize = Array.from(queue.values()).filter((entry) => (entry.gameType || "truth_or_dare") === "emoji_phonics").length;
      console.log("[emoji_phonics] Emoji queue:", emojiQueueSize);
      tryMatchFor(user.id);
      return;
    }
    if (gameType === "guess_number") {
      const requestedRange = extra?.range || "0-100";
      queue.set(user.id, {
        user,
        gameType: "guess_number",
        mode: mode || "random",
        requestedRange,
        joinedAt: Date.now(),
      });
      tryMatchFor(user.id);
      return;
    }
    if (gameType === "tic_tac_toe") {
      queue.set(user.id, {
        user,
        gameType: "tic_tac_toe",
        mode: mode || "random",
        joinedAt: Date.now(),
      });
      tryMatchFor(user.id);
      return;
    }
    if (gameType === "random_chat") {
      queue.set(user.id, {
        user,
        gameType: "random_chat",
        mode: mode || "random",
        joinedAt: Date.now(),
      });
      tryMatchFor(user.id);
      return;
    }
    const mood = extra?.mood;
    if (!mood) return;
    queue.set(user.id, {
      user,
      mood,
      gameType: "truth_or_dare",
      joinedAt: Date.now(),
    });
    tryMatchFor(user.id);
  });

  socket.on("rematch_request", ({ roomId, userId, gameType }) => {
    if (!roomId || !userId || !gameType) return;
    const existing = rematchRequestsByRoom.get(roomId) || {
      gameType,
      requestedUserIds: new Set(),
    };
    existing.gameType = gameType;
    existing.requestedUserIds.add(userId);
    rematchRequestsByRoom.set(roomId, existing);
    socket.to(roomId).emit("rematch_request", { roomId, userId, gameType });
    if (existing.requestedUserIds.size >= 2) {
      const requestedUsers = Array.from(existing.requestedUserIds);
      if (requestedUsers.length >= 2) {
        setRematchBypassPair(requestedUsers[0], requestedUsers[1]);
      }
      rematchRequestsByRoom.delete(roomId);
      io.to(roomId).emit("rematch_start", { roomId, gameType });
      restartFriendGameFromRematch(roomId, gameType);
    }
  });

  socket.on("rematch_declined", ({ roomId, userId, gameType }) => {
    if (!roomId || !userId || !gameType) return;
    rematchRequestsByRoom.delete(roomId);
    io.to(roomId).emit("rematch_declined", { roomId, userId, gameType });
  });

  socket.on("leaveQueue", (userId) => {
    removeUserFromQueue(userId);
  });

  socket.on("create_room", (payload = {}) => {
    const roomCode = String(payload?.roomCode || "").trim().toUpperCase();
    const roomPassword = String(payload?.roomPassword || "").trim();
    const gameType = String(payload?.gameType || "").trim();
    const hostUserId = socket.data.userId || String(payload?.hostUserId || payload?.userId || "").trim();

    if (roomCode && roomPassword) {
      if (!gameType || !hostUserId || !roomCode || !roomPassword) {
        io.to(socket.id).emit("room_create_error", { reason: "invalid_payload" });
        return;
      }
      if (createdRooms.has(roomCode)) {
        io.to(socket.id).emit("room_create_error", { reason: "room_exists", roomCode });
        return;
      }
      const roomEntry = {
        roomCode,
        roomPassword,
        gameType,
        hostUserId,
        extra: payload?.extra || {},
        createdAt: Date.now(),
      };
      createdRooms.set(roomCode, roomEntry);
      removeUserFromQueue(hostUserId);
      const hostUser = getUserSnapshot(hostUserId);
      const queued = enqueueRoomMatchEntry({
        user: hostUser,
        gameType,
        roomCode,
        extra: payload?.extra || {},
      });
      if (!queued) {
        createdRooms.delete(roomCode);
        io.to(socket.id).emit("room_create_error", { reason: "invalid_room_config", roomCode });
        return;
      }
      io.to(socket.id).emit("room_created", roomEntry);
      console.log("[room] created", roomCode, "game=", gameType, "host=", hostUserId);
      return;
    }

    if (!hostUserId) {
      io.to(socket.id).emit("room_create_error", { reason: "invalid_payload" });
      return;
    }
    const requestedGt = String(payload?.gameType || "truth_or_dare").trim();
    const friendLobbyGameType = FRIEND_LOBBY_GAME_TYPES.has(requestedGt) ? requestedGt : "truth_or_dare";
    const roomId = generateFriendPlayRoomId();
    const hostUser = getUserSnapshot(hostUserId);
    friendPlayRooms.set(roomId, {
      gameType: friendLobbyGameType,
      players: [hostUser],
      ready: { [hostUserId]: false },
      hostUserId,
      mood: payload?.mood || "Random",
      quizCategory: friendLobbyGameType === "quiz_battle" ? "All" : undefined,
    });
    socket.join(roomId);
    socket.data.friendPlayRoomId = roomId;
    io.to(socket.id).emit("room_created", { roomId, gameType: friendLobbyGameType });
    io.to(roomId).emit("room_update", serializeFriendRoom(roomId));
    console.log("[friend_room] created", roomId, friendLobbyGameType, hostUserId);
  });

  socket.on("join_room", (payload = {}) => {
    const roomCode = String(payload?.roomCode || "").trim().toUpperCase();
    const roomPassword = String(payload?.roomPassword || "").trim();
    const gameType = String(payload?.gameType || "").trim();
    const joinerUserId = socket.data.userId || String(payload?.userId || "").trim();
    const maybeLobbyRoomId = String(payload?.roomId || "").trim().toUpperCase();

    if (roomCode && roomPassword && gameType && joinerUserId) {
      const roomEntry = createdRooms.get(roomCode);
      if (!roomEntry) {
        io.to(socket.id).emit("room_join_error", { reason: "room_not_found", roomCode });
        return;
      }
      if (roomEntry.roomPassword !== roomPassword) {
        io.to(socket.id).emit("room_join_error", { reason: "wrong_password", roomCode });
        return;
      }
      if (roomEntry.gameType !== gameType) {
        io.to(socket.id).emit("room_join_error", { reason: "wrong_game_type", roomCode });
        return;
      }
      if (roomEntry.hostUserId === joinerUserId) {
        io.to(socket.id).emit("room_join_error", { reason: "host_cannot_join", roomCode });
        return;
      }
      const joinerUser = getUserSnapshot(joinerUserId);
      removeUserFromQueue(joinerUserId);
      const queued = enqueueRoomMatchEntry({
        user: joinerUser,
        gameType,
        roomCode,
        extra: roomEntry.extra || {},
      });
      if (!queued) {
        io.to(socket.id).emit("room_join_error", { reason: "invalid_room_config", roomCode });
        return;
      }
      io.to(socket.id).emit("room_joined", { roomCode, gameType });
      const hostSocketId = getPrimarySocketId(roomEntry.hostUserId);
      if (hostSocketId) {
        io.to(hostSocketId).emit("room_joined", { roomCode, gameType, byUserId: joinerUserId });
      }
      tryMatchFor(joinerUserId);
      createdRooms.delete(roomCode);
      console.log("[room] joined", roomCode, "game=", gameType, "joiner=", joinerUserId);
      return;
    }

    if (maybeLobbyRoomId && friendPlayRooms.has(maybeLobbyRoomId)) {
      const lobby = friendPlayRooms.get(maybeLobbyRoomId);
      if (!lobby || !joinerUserId) {
        io.to(socket.id).emit("room_not_found", { roomId: maybeLobbyRoomId });
        return;
      }
      if (lobby.players.some((p) => p.id === joinerUserId)) {
        socket.join(maybeLobbyRoomId);
        socket.data.friendPlayRoomId = maybeLobbyRoomId;
        io.to(maybeLobbyRoomId).emit("room_update", serializeFriendRoom(maybeLobbyRoomId));
        return;
      }
      if (lobby.players.length >= 2) {
        io.to(socket.id).emit("room_full", { roomId: maybeLobbyRoomId });
        return;
      }
      const joiner = getUserSnapshot(joinerUserId);
      lobby.players.push(joiner);
      lobby.ready[joinerUserId] = false;
      socket.join(maybeLobbyRoomId);
      socket.data.friendPlayRoomId = maybeLobbyRoomId;
      io.to(maybeLobbyRoomId).emit("room_update", serializeFriendRoom(maybeLobbyRoomId));
      return;
    }

    joinRoom(payload);
  });

  socket.on("select_game", (payload = {}) => {
    const roomId = canonicalGameRoomId(payload?.roomId);
    const userId = socket.data.userId || String(payload?.userId || "").trim();
    const gameType = String(payload?.gameType || "").trim();
    const lobby = friendPlayRooms.get(roomId);
    if (!lobby || !userId || !gameType) return;
    const hostId = lobby.players[0]?.id;
    if (!hostId || String(hostId) !== String(userId)) return;
    if (!FRIEND_LOBBY_GAME_TYPES.has(gameType)) return;

    const qcRaw = payload?.quizCategory;
    const hasQuizCategory = qcRaw !== undefined && qcRaw !== null && String(qcRaw).trim() !== "";

    /** Host picked quiz category only — same game type, reset ready like changing game */
    if (gameType === "quiz_battle" && lobby.gameType === "quiz_battle" && hasQuizCategory) {
      lobby.quizCategory = normalizeFriendLobbyQuizCategory(qcRaw);
      lobby.ready = {};
      for (const p of lobby.players) {
        lobby.ready[p.id] = false;
      }
      io.to(roomId).emit("room_update", serializeFriendRoom(roomId));
      return;
    }

    if (gameType === lobby.gameType) {
      io.to(roomId).emit("game_selected", gameType);
      return;
    }
    lobby.gameType = gameType;
    if (gameType === "quiz_battle") {
      lobby.quizCategory = lobby.quizCategory ? normalizeFriendLobbyQuizCategory(lobby.quizCategory) : "All";
    } else {
      delete lobby.quizCategory;
    }
    lobby.ready = {};
    for (const p of lobby.players) {
      lobby.ready[p.id] = false;
    }
    io.to(roomId).emit("game_selected", gameType);
    io.to(roomId).emit("room_update", serializeFriendRoom(roomId));
  });

  socket.on("player_ready", (payload = {}) => {
    const roomId = String(payload?.roomId || "").trim().toUpperCase();
    const userId = socket.data.userId || String(payload?.userId || "").trim();
    const lobby = friendPlayRooms.get(roomId);
    if (!lobby || !userId) return;
    if (!lobby.players.some((p) => p.id === userId)) return;
    lobby.ready[userId] = true;
    io.to(roomId).emit("room_update", serializeFriendRoom(roomId));
    const ids = lobby.players.map((p) => p.id);
    if (ids.length === 2 && ids.every((id) => lobby.ready[id] === true)) {
      startFriendPlayGame(roomId, lobby);
    }
  });

  socket.on("leave_friend_lobby", (payload = {}) => {
    const roomId = String(payload?.roomId || "").trim().toUpperCase();
    removeSocketFromFriendPlayLobby(socket, roomId);
  });

  const joinRoom = (payload) => {
    const roomId = canonicalGameRoomId(typeof payload === "string" ? payload : payload?.roomId);
    if (!roomId) return;
    const requestedUserId = typeof payload === "object" ? String(payload?.userId || "").trim() : "";
    let userId = socket.data.userId || requestedUserId;
    /** If client sends userId that matches an in-room player, use it (fixes stale socket.data.userId vs Truth Or Dare self.id mismatch). */
    const roomPreview = rooms.get(roomId);
    if (roomPreview?.player1?.id && roomPreview?.player2?.id && requestedUserId) {
      const p1 = String(roomPreview.player1.id);
      const p2 = String(roomPreview.player2.id);
      const req = String(requestedUserId);
      if (req === p1 || req === p2) {
        userId = req;
        socket.data.userId = req;
        socketToUserId.set(socket.id, req);
      }
    }
    if (!socket.data.userId && requestedUserId) {
      socket.data.userId = requestedUserId;
      socketToUserId.set(socket.id, requestedUserId);
    }
    if (!canUserAccessRoom(roomId, userId)) {
      io.to(socket.id).emit("roomJoinDenied", { roomId });
      return;
    }
    socket.join(roomId);
    socket.data.gameRoomId = roomId;
    console.log("[socket] joinRoom", socket.id, roomId);
    const room = rooms.get(roomId);
    if (room) {
      io.to(socket.id).emit("matchFound", room);
      io.to(socket.id).emit("start_game", { roomId, gameType: "truth_or_dare", room });
    }
    io.to(socket.id).emit("roomChatSync", { roomId, chat: roomChats.get(roomId) || [] });
    resyncActiveGameToSocket(socket, roomId);
  };

  socket.on("joinGameRoom", joinRoom);
  socket.on("joinRoom", joinRoom);

  socket.on("resync_room_game", (payload = {}) => {
    const rid = canonicalGameRoomId(payload?.roomId);
    if (!rid) return;
    resyncActiveGameToSocket(socket, rid);
  });

  socket.on("sendMessage", (data) => {
    if (!data?.roomId || !data?.message) return;
    const roomId = canonicalGameRoomId(data.roomId);
    if (!canUserAccessRoom(roomId, socket.data.userId)) return;
    const current = roomChats.get(roomId) || [];
    const exists = current.some((m) => m?.id === data.message.id);
    if (!exists) {
      roomChats.set(roomId, [...current, data.message]);
      void persistRoomChatMessage(roomId, socket.data.userId, data.message);
    }
    console.log("[socket] sendMessage broadcast", roomId, data.message.id);
    io.to(roomId).emit("receiveMessage", data.message);
    const emojiState = emojiPhonicsRooms.get(roomId);
    if (emojiState && !emojiState.roundLocked) {
      const senderId = data.message?.senderId;
      if (senderId && emojiState.players.some((p) => p.id === senderId)) {
        const now = Date.now();
        const lastGuessAt = emojiState.lastGuessAtByPlayer[senderId] || 0;
        if (now - lastGuessAt >= 1000) {
          emojiState.lastGuessAtByPlayer[senderId] = now;
          const currentRound = emojiState.currentRoundIndex;
          const puzzle = emojiState.puzzles[currentRound];
          if (puzzle && normalizeEmojiGuessText(data.message.text) === normalizeEmojiGuessText(puzzle.answer)) {
            finishEmojiPhonicsRound(roomId, "correct_guess", senderId);
          }
        }
      }
    }

    const guessState = guessNumberRooms.get(roomId);
    if (!guessState || guessState.phase !== "guess") return;
    const pid = data.message?.senderId;
    if (!pid || !guessState.players.some((p) => p.id === pid)) return;
    if (guessState.turnPlayerId !== pid) return;
    const other = guessState.players.find((p) => p.id !== pid);
    if (!other) return;
    const target = guessState.secrets[other.id];
    if (typeof target !== "number") return;
    const guess = Number(String(data.message.text || "").trim());
    if (!Number.isFinite(guess)) return;
    let feedback = "Too Low ðŸ”º";
    let isCorrect = false;
    if (guess > target) feedback = "Too High ðŸ”»";
    if (guess === target) {
      feedback = "Correct ðŸŽ‰";
      isCorrect = true;
    }
    let winner = null;
    if (isCorrect) {
      if (!guessState.pendingWinnerId) {
        const starterId = guessState.players[0]?.id;
        // Fairness rule:
        // - If starter guesses correctly first, opponent gets one equalizing final chance.
        // - If non-starter guesses correctly, game ends immediately (no extra chance for starter).
        if (starterId && pid === starterId) {
          guessState.pendingWinnerId = pid;
          guessState.finalGuessPlayerId = other.id;
          guessState.turnPlayerId = other.id;
          io.to(roomId).emit("guess_number:feedback", {
            roomId,
            by: pid,
            feedback,
            winner: null,
            finalChance: true,
            turnPlayerId: guessState.turnPlayerId,
          });
          return;
        }
        winner = pid;
      }
      if (guessState.finalGuessPlayerId === pid) {
        winner = "draw";
      }
    }
    if (!isCorrect) {
      if (guessState.finalGuessPlayerId === pid && guessState.pendingWinnerId) {
        winner = guessState.pendingWinnerId;
      } else {
        guessState.turnPlayerId = other.id;
      }
    }
    io.to(roomId).emit("guess_number:feedback", {
      roomId,
      by: pid,
      feedback,
      winner,
      finalChance: false,
      turnPlayerId: guessState.turnPlayerId,
    });
    if (!winner) return;
    if (winner !== "draw") guessState.scores[winner] = (guessState.scores[winner] || 0) + 10;
    guessState.phase = "ended";
    io.to(roomId).emit("guess_number:end", {
      roomId,
      winner,
      scores: guessState.scores,
      secrets: guessState.secrets,
      range: guessState.rangeLabel,
    });
    cleanupGuessNumberRoom(roomId);
  });

  socket.on("typing", ({ roomId }) => {
    const rid = canonicalGameRoomId(roomId);
    if (!rid) return;
    if (!canUserAccessRoom(rid, socket.data.userId)) return;
    socket.to(rid).emit("typing", { roomId: rid, userId: socket.data.userId });
  });

  socket.on("quiz:find_match", ({ user, mode, category }) => {
    if (!user?.id || !category) return;
    socket.emit("find_match", {
      user,
      gameType: "quiz",
      mode: mode || "random",
      extra: { category },
    });
  });

  socket.on("quiz:answer", ({ roomId, answerIndex, responseTimeMs, userId }) => {
    const state = quizRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    if (!pid || !(pid in state.scores)) return;
    if (state.answers[pid]) return;
    state.answers[pid] = {
      answerIndex,
      responseTimeMs,
      answeredAt: state.questionStartedAt + Math.max(0, Number(responseTimeMs) || 0),
    };
    io.to(roomId).emit("quiz:answer", { roomId, userId: pid, locked: true });
    if (Object.keys(state.answers).length >= state.players.length) {
      finalizeQuizQuestion(roomId);
    }
  });

  socket.on("quiz:ready", ({ roomId, userId }) => {
    const state = quizRooms.get(roomId);
    if (!state) return;
    if (state.currentQuestionIndex >= state.questions.length) return;
    const pid = userId || socket.data.userId;
    if (!pid || !(pid in state.scores)) return;
    if (state.readyStatus[pid]) return;
    state.readyStatus[pid] = true;
    io.to(roomId).emit("quiz:ready", { roomId, userId: pid });
    const allReady = state.players.every((p) => state.readyStatus[p.id]);
    if (allReady) {
      if (state.autoReadyTimer) {
        clearTimeout(state.autoReadyTimer);
        state.autoReadyTimer = null;
      }
      startQuizCountdown(roomId);
      return;
    }
    if (state.autoReadyTimer) return;
    const readyCount = state.players.filter((p) => !!state.readyStatus[p.id]).length;
    if (readyCount === 0) return;
    state.autoReadyTimer = setTimeout(() => {
      const latestState = quizRooms.get(roomId);
      if (!latestState) return;
      if (latestState.currentQuestionIndex >= latestState.questions.length) return;
      const latestReadyCount = latestState.players.filter((p) => !!latestState.readyStatus[p.id]).length;
      if (latestReadyCount === 0) {
        latestState.autoReadyTimer = null;
        return;
      }
      const pendingPlayers = latestState.players.filter((p) => !latestState.readyStatus[p.id]);
      if (!pendingPlayers.length) {
        startQuizCountdown(roomId);
        return;
      }
      for (const player of pendingPlayers) {
        latestState.readyStatus[player.id] = true;
        io.to(roomId).emit("quiz:ready", { roomId, userId: player.id, auto: true });
      }
      startQuizCountdown(roomId);
    }, QUIZ_READY_TIMEOUT_MS);
  });

  socket.on("quiz:end", ({ roomId, userId, reason }) => {
    cancelPendingRematchForRoom(roomId, userId || socket.data.userId, "quiz");
    const state = quizRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    const other = state.players.find((p) => p.id !== pid);
    io.to(roomId).emit("quiz:end", {
      roomId,
      reason: reason || "opponent_left",
      scores: state.scores,
      winner: other ? other.id : "draw",
    });
    cleanupQuizRoom(roomId);
  });

  socket.on("wyr:answer", ({ roomId, choice, userId }) => {
    const state = wyrRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    if (!pid || !state.players.some((p) => p.id === pid)) return;
    if (state.answers[pid]) return;
    if (choice !== "A" && choice !== "B") return;
    state.answers[pid] = choice;
    io.to(roomId).emit("wyr:answer", { roomId, userId: pid, locked: true });
    if (Object.keys(state.answers).length >= state.players.length) {
      finalizeWyrQuestion(roomId);
    }
  });

  socket.on("wyr:ready", ({ roomId, userId }) => {
    const state = wyrRooms.get(roomId);
    if (!state) return;
    if (state.currentQuestionIndex >= state.questions.length) return;
    const pid = userId || socket.data.userId;
    if (!pid || !state.players.some((p) => p.id === pid)) return;
    if (state.readyStatus[pid]) return;
    state.readyStatus[pid] = true;
    io.to(roomId).emit("wyr:ready", { roomId, userId: pid });
    const allReady = state.players.every((p) => state.readyStatus[p.id]);
    if (allReady) {
      if (state.autoReadyTimer) {
        clearTimeout(state.autoReadyTimer);
        state.autoReadyTimer = null;
      }
      emitWyrQuestion(roomId);
      return;
    }
    if (state.autoReadyTimer) return;
    const readyCount = state.players.filter((p) => !!state.readyStatus[p.id]).length;
    if (readyCount === 0) return;
    state.autoReadyTimer = setTimeout(() => {
      const latestState = wyrRooms.get(roomId);
      if (!latestState) return;
      if (latestState.currentQuestionIndex >= latestState.questions.length) return;
      const latestReadyCount = latestState.players.filter((p) => !!latestState.readyStatus[p.id]).length;
      if (latestReadyCount === 0) {
        latestState.autoReadyTimer = null;
        return;
      }
      const pendingPlayers = latestState.players.filter((p) => !latestState.readyStatus[p.id]);
      if (!pendingPlayers.length) {
        latestState.autoReadyTimer = null;
        emitWyrQuestion(roomId);
        return;
      }
      for (const player of pendingPlayers) {
        latestState.readyStatus[player.id] = true;
        io.to(roomId).emit("wyr:ready", { roomId, userId: player.id, auto: true });
      }
      latestState.autoReadyTimer = null;
      emitWyrQuestion(roomId);
    }, WYR_READY_TIMEOUT_MS);
  });

  socket.on("wyr:end", ({ roomId, userId, reason }) => {
    cancelPendingRematchForRoom(roomId, userId || socket.data.userId, "would_you_rather");
    const state = wyrRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    const other = state.players.find((p) => p.id !== pid);
    io.to(roomId).emit("wyr:end", {
      roomId,
      reason: reason || "opponent_left",
      agreedCount: state.roundResults.filter((round) => round.sameChoice).length,
      winner: other ? other.id : "draw",
      rounds: state.roundResults,
    });
    cleanupWyrRoom(roomId);
  });

  socket.on("rapid_fire:answer", ({ roomId, answerIndex, questionIndex, userId }) => {
    const state = rapidFireRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    if (!pid || !(pid in state.scores)) return;
    const currentIndex = state.progressByPlayer[pid] || 0;
    if (Number(questionIndex) !== currentIndex) return;
    if (state.lastAnsweredIndexByPlayer[pid] === currentIndex) return;
    const question = state.questions[currentIndex];
    if (!question) return;
    state.lastAnsweredIndexByPlayer[pid] = currentIndex;
    if (Number(answerIndex) === Number(question.correctIndex)) {
      state.scores[pid] += 10;
    }
    io.to(roomId).emit("rapid_fire:answer", {
      roomId,
      userId: pid,
      answerIndex,
      scores: state.scores,
    });
    state.progressByPlayer[pid] = currentIndex + 1;
    emitRapidFireQuestionToPlayer(roomId, pid);
  });

  socket.on("rapid_fire:end", ({ roomId, userId, reason }) => {
    cancelPendingRematchForRoom(roomId, userId || socket.data.userId, "rapid_fire");
    const state = rapidFireRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    const other = state.players.find((p) => p.id !== pid);
    io.to(roomId).emit("rapid_fire:end", {
      roomId,
      reason: reason || "opponent_left",
      scores: state.scores,
      winner: other ? other.id : "draw",
    });
    cleanupRapidFireRoom(roomId);
  });

  socket.on("personality_match:answer", ({ roomId, userId, choice, questionIndex }) => {
    const rid = canonicalGameRoomId(roomId);
    const state = personalityMatchRooms.get(rid);
    if (!state || state.roundResolved) return;
    const pid = userId || socket.data.userId;
    if (!pid || !state.players.some((p) => p.id === pid)) return;
    if (choice !== "A" && choice !== "B") return;
    if (Number(questionIndex) !== state.currentQuestionIndex + 1) return;
    if (state.currentAnswers[pid]) return;
    state.currentAnswers[pid] = choice;
    state.answersByPlayer[pid].push(choice);
    io.to(rid).emit("personality_match:answer", {
      roomId: rid,
      userId: pid,
      choice,
      questionIndex: state.currentQuestionIndex + 1,
    });
    const allAnswered = state.players.every((p) => !!state.currentAnswers[p.id]);
    if (!allAnswered) return;
    state.roundResolved = true;
    if (state.roundTimer) {
      clearTimeout(state.roundTimer);
      state.roundTimer = null;
    }
    io.to(rid).emit("personality_match:question_end", {
      roomId: rid,
      index: state.currentQuestionIndex + 1,
      answers: state.currentAnswers,
      reason: "all_answered",
    });
    state.currentQuestionIndex += 1;
    emitPersonalityMatchQuestion(rid);
  });

  socket.on("personality_match:end", ({ roomId, userId, reason }) => {
    const rid = canonicalGameRoomId(roomId);
    cancelPendingRematchForRoom(rid, userId || socket.data.userId, "personality_match");
    const state = personalityMatchRooms.get(rid);
    if (!state) return;
    const pid = userId || socket.data.userId;
    const other = state.players.find((p) => p.id !== pid);
    io.to(rid).emit("personality_match:end", {
      roomId: rid,
      reason: reason || "opponent_left",
      matchedCount: 0,
      totalQuestions: state.questions.length,
      matchPercent: 0,
      details: [],
      winner: other ? other.id : "draw",
    });
    // Delay cleanup to allow chat messages on end screen
    setTimeout(() => cleanupPersonalityMatchRoom(rid), 300000); // 5 minutes
  });

  socket.on("guess_number:secret", ({ roomId, userId, number }) => {
    const state = guessNumberRooms.get(roomId);
    if (!state || state.phase !== "select") return;
    const pid = userId || socket.data.userId;
    if (!pid || !state.players.some((p) => p.id === pid)) return;
    const value = Number(number);
    if (!Number.isInteger(value)) return;
    if (value < 0 || value > state.maxRange) return;
    state.secrets[pid] = value;
    io.to(roomId).emit("guess_number:secret_set", { roomId, userId: pid });
  });

  socket.on("guess_number:ready", ({ roomId, userId }) => {
    const state = guessNumberRooms.get(roomId);
    if (!state || state.phase !== "select") return;
    const pid = userId || socket.data.userId;
    if (!pid || !state.players.some((p) => p.id === pid)) return;
    if (typeof state.secrets[pid] !== "number") return;
    state.readyStatus[pid] = true;
    io.to(roomId).emit("guess_number:ready_update", { roomId, readyStatus: state.readyStatus });
    const allReady = state.players.every((p) => state.readyStatus[p.id] && typeof state.secrets[p.id] === "number");
    if (!allReady) return;
    state.phase = "guess";
    state.turnPlayerId = state.players[0].id;
    io.to(roomId).emit("guess_number:guess_phase", {
      roomId,
      turnPlayerId: state.turnPlayerId,
      range: state.rangeLabel,
    });
  });

  socket.on("guess_number:end", ({ roomId, userId, reason }) => {
    cancelPendingRematchForRoom(roomId, userId || socket.data.userId, "guess_number");
    const state = guessNumberRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    const other = state.players.find((p) => p.id !== pid);
    io.to(roomId).emit("guess_number:end", {
      roomId,
      reason: reason || "opponent_left",
      winner: other ? other.id : "draw",
      scores: state.scores,
      secrets: state.secrets,
      range: state.rangeLabel,
    });
    cleanupGuessNumberRoom(roomId);
  });

  socket.on("tic_tac_toe:move", ({ roomId, userId, index }) => {
    const state = ticTacToeRooms.get(roomId);
    if (!state || state.ended) return;
    const pid = userId || socket.data.userId;
    if (!pid || !state.players.some((p) => p.id === pid)) return;
    if (state.turnPlayerId !== pid) return;
    const cellIndex = Number(index);
    if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex > 8) return;
    if (state.board[cellIndex]) return;
    const symbol = state.symbols[pid];
    if (!symbol) return;
    state.board[cellIndex] = symbol;
    const lines = [
      [0, 1, 2], [3, 4, 5], [6, 7, 8],
      [0, 3, 6], [1, 4, 7], [2, 5, 8],
      [0, 4, 8], [2, 4, 6],
    ];
    const hasWinner = lines.some(([a, b, c]) => state.board[a] && state.board[a] === state.board[b] && state.board[a] === state.board[c]);
    if (hasWinner) {
      state.ended = true;
      state.winner = pid;
    } else if (state.board.every((cell) => !!cell)) {
      state.ended = true;
      state.winner = "draw";
    } else {
      const other = state.players.find((p) => p.id !== pid);
      state.turnPlayerId = other ? other.id : state.turnPlayerId;
    }
    io.to(roomId).emit("tic_tac_toe:update", {
      roomId,
      board: state.board,
      turnPlayerId: state.turnPlayerId,
      winner: state.winner,
      ended: state.ended,
      symbols: state.symbols,
    });
    if (!state.ended) return;
    io.to(roomId).emit("tic_tac_toe:end", {
      roomId,
      winner: state.winner,
      board: state.board,
      symbols: state.symbols,
    });
    cleanupTicTacToeRoom(roomId);
  });

  socket.on("tic_tac_toe:end", ({ roomId, userId, reason }) => {
    cancelPendingRematchForRoom(roomId, userId || socket.data.userId, "tic_tac_toe");
    const state = ticTacToeRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    const other = state.players.find((p) => p.id !== pid);
    io.to(roomId).emit("tic_tac_toe:end", {
      roomId,
      reason: reason || "opponent_left",
      winner: other ? other.id : "draw",
      board: state.board,
      symbols: state.symbols,
    });
    cleanupTicTacToeRoom(roomId);
  });

  socket.on("emoji_phonics:end", ({ roomId, userId, reason }) => {
    cancelPendingRematchForRoom(roomId, userId || socket.data.userId, "emoji_phonics");
    const state = emojiPhonicsRooms.get(roomId);
    if (!state) return;
    const pid = userId || socket.data.userId;
    const other = state.players.find((p) => p.id !== pid);
    io.to(roomId).emit("emoji_phonics:end", {
      roomId,
      reason: reason || "opponent_left",
      scores: state.scores,
      winner: other ? other.id : "draw",
    });
    cleanupEmojiPhonicsRoom(roomId);
  });

  socket.on("roomSync", ({ room, chat }) => {
    if (!room?.id) return;
    clearRoomChatCleanup(room.id);
    rooms.set(room.id, room);
    if (Array.isArray(chat)) {
      const current = roomChats.get(room.id) || [];
      const merged = [...current];
      for (const msg of chat) {
        if (!merged.some((m) => m?.id === msg?.id)) merged.push(msg);
      }
      roomChats.set(room.id, merged);
    }
    joinSocketsToGameRoom(room);
    io.to(room.id).emit("matchFound", room);
  });

  socket.on("leaveGame", ({ roomId, userId, reason }) => {
    const leavingUser = userId || socket.data.userId;
    console.log("[socket] leaveGame", leavingUser, roomId, reason || "left");
    cancelPendingRematchForRoom(roomId, leavingUser, "truth_or_dare");
    handleLeaveGame(leavingUser, reason || "left");
  });

  socket.on("disconnect", () => {
    removeSocketFromFriendPlayLobby(socket);
    const userId = socket.data.userId || socketToUserId.get(socket.id);
    socketToUserId.delete(socket.id);
    if (userId) {
      const existing = onlineUsers.get(userId);
      if (existing?.socketIds) {
        existing.socketIds.delete(socket.id);
      }
      const remaining = existing?.socketIds?.size || 0;
      if (remaining <= 0) {
        onlineUsers.delete(userId);
        io.emit("user_offline", { userId });
        removeUserFromQueue(userId);
        clearPendingDisconnect(userId);
        const timer = setTimeout(() => {
          pendingDisconnectTimers.delete(userId);
          finalizeDisconnectedUser(userId);
        }, DISCONNECT_GRACE_MS);
        pendingDisconnectTimers.set(userId, timer);
        console.log("[socket] disconnect grace started", userId, "ms=", DISCONNECT_GRACE_MS);
      } else {
        const nextSocketId = existing.socketIds.values().next().value;
        onlineUsers.set(userId, { ...existing, socketId: nextSocketId });
      }
      broadcastOnlineUsers();
      console.log("[socket] disconnected", userId, "socket=", socket.id, "remaining=", remaining);
    } else {
      console.log("[socket] disconnected unknown", socket.id);
    }
  });
});

setInterval(retryQueueMatchmaking, MATCH_RETRY_INTERVAL_MS);

io.httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`[socket] realtime server running on 0.0.0.0:${PORT}`);
});
