/**
 * Smoke test: friend lobby → select_game → both ready → start_game.gameType matches selection.
 * Requires realtime-server.mjs on RT_PORT (default 4001).
 */
import { io } from "socket.io-client";

const URL = `http://127.0.0.1:${process.env.RT_PORT || 4001}`;
const WANT = "quiz_battle";

function client(autoConnect) {
  return io(URL, {
    transports: ["websocket"],
    reconnection: false,
    timeout: 10000,
    autoConnect: autoConnect !== false,
  });
}

const p1 = client();
const p2 = client(false);

let roomId = "";

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

p1.on("connect", () => {
  p1.emit("registerUser", { id: "vf-u1", username: "Host", avatar: "🎮" });
  p1.emit("create_room", { gameType: "truth_or_dare", userId: "vf-u1", mood: "Random" });
});

p1.on("room_created", (d) => {
  roomId = String(d?.roomId || "").trim().toUpperCase();
  if (!roomId) fail("no roomId from room_created");
  p2.connect();
});

p2.on("connect", () => {
  p2.emit("registerUser", { id: "vf-u2", username: "Guest", avatar: "🎯" });
  p2.emit("join_room", { roomId, userId: "vf-u2" });
});

let started = false;
function tryStartFromLobby(snap) {
  if (started) return;
  const players = snap?.players;
  if (!Array.isArray(players) || players.length < 2) return;
  started = true;
  p1.emit("select_game", { roomId, gameType: WANT, userId: "vf-u1" });
  setTimeout(() => {
    p1.emit("player_ready", { roomId, userId: "vf-u1" });
    p2.emit("player_ready", { roomId, userId: "vf-u2" });
  }, 100);
}

p1.on("room_update", tryStartFromLobby);

const seen = { p1: null, p2: null };

function checkDone() {
  if (seen.p1 !== WANT || seen.p2 !== WANT) return;
  console.log("OK: both clients received start_game with gameType:", WANT);
  p1.close();
  p2.close();
  process.exit(0);
}

p1.on("start_game", (data) => {
  seen.p1 = String(data?.gameType || "").trim();
  console.log("P1 start_game gameType:", seen.p1);
  checkDone();
});

p2.on("start_game", (data) => {
  seen.p2 = String(data?.gameType || "").trim();
  console.log("P2 start_game gameType:", seen.p2);
  checkDone();
});

setTimeout(() => fail("timeout waiting for start_game"), 15000);
