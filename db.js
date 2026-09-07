// db.js
// 멀티유저 저장소 (JSON 파일 기반, 네이티브 의존성 없음 → Windows/Docker 모두 간단).
// 저장 항목: 사용자별 스레드 토큰/핸들/페르소나/꼬리말, 로그인 세션, 예약.
// ※ Anthropic API 키는 여기 저장하지 않는다(브라우저 localStorage에만). 소유자 AI 비용 0 원칙 유지.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_PATH = process.env.DATA_PATH || path.join(__dirname, 'data.json');

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')); }
  catch (e) { return { users: {}, sessions: {}, schedules: [] }; }
}
// 동시 쓰기 충돌을 줄이기 위해 매 쓰기 시 원자적 교체(temp→rename)
function save(db) {
  const tmp = DATA_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_PATH);
}
function mutate(fn) { const db = load(); const r = fn(db); save(db); return r; }

// ---- 사용자(스레드 계정) ----
// upsert: OAuth 콜백에서 토큰 저장. threadsUserId가 곧 사용자 식별자.
function upsertUser(threadsUserId, fields) {
  return mutate((db) => {
    const prev = db.users[threadsUserId] || {};
    db.users[threadsUserId] = { ...prev, ...fields, threadsUserId, updatedAt: Date.now() };
    return db.users[threadsUserId];
  });
}
function getUser(threadsUserId) { return load().users[threadsUserId] || null; }
function setUserFields(threadsUserId, fields) {
  return mutate((db) => {
    if (!db.users[threadsUserId]) return null;
    db.users[threadsUserId] = { ...db.users[threadsUserId], ...fields, updatedAt: Date.now() };
    return db.users[threadsUserId];
  });
}

// ---- 로그인 세션(쿠키 토큰 → 사용자) ----
function createSession(threadsUserId) {
  const token = crypto.randomBytes(24).toString('hex');
  mutate((db) => { db.sessions[token] = { userId: threadsUserId, createdAt: Date.now() }; });
  return token;
}
function getUserBySession(token) {
  if (!token) return null;
  const s = load().sessions[token];
  if (!s) return null;
  return getUser(s.userId);
}
function destroySession(token) { mutate((db) => { delete db.sessions[token]; }); }

// ---- 예약 ----
function addSchedule({ userId, posts, footer, multiThread, when }) {
  const item = { id: crypto.randomBytes(8).toString('hex'), userId, posts, footer: footer || '', multiThread: !!multiThread, when, status: 'pending', createdAt: Date.now() };
  mutate((db) => { db.schedules.push(item); });
  return item;
}
function listSchedules(userId) { return load().schedules.filter((s) => !userId || s.userId === userId).sort((a, b) => new Date(a.when) - new Date(b.when)); }
function getSchedule(id) { return load().schedules.find((s) => s.id === id) || null; }
function updateSchedule(id, fields) {
  return mutate((db) => { const s = db.schedules.find((x) => x.id === id); if (!s) return null; Object.assign(s, fields); return s; });
}
function removeSchedule(id) { mutate((db) => { db.schedules = db.schedules.filter((s) => s.id !== id); }); }
// 도래한(발행 시각이 지난) pending 예약
function dueSchedules(now = Date.now()) { return load().schedules.filter((s) => s.status === 'pending' && new Date(s.when).getTime() <= now); }

module.exports = {
  upsertUser, getUser, setUserFields,
  createSession, getUserBySession, destroySession,
  addSchedule, listSchedules, getSchedule, updateSchedule, removeSchedule, dueSchedules,
  DATA_PATH,
};
