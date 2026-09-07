// scheduler.js
// 예약 발행 관리 (1단계: 로컬 서버가 켜져 있는 동안 실행)
// schedule.json 에 예약을 저장하고, 주기적으로 확인해 도래한 예약을 발행한다.
const fs = require('fs');
const path = require('path');
const { publishThread } = require('./publisher');
const tapi = require('./threads-api');
const db = require('./db');

const STORE = path.join(__dirname, 'schedule.json');

function load() {
  try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch (e) { return []; }
}
function save(list) { fs.writeFileSync(STORE, JSON.stringify(list, null, 2), 'utf8'); }

function list() {
  return load().sort((a, b) => new Date(a.when) - new Date(b.when));
}

function add({ posts, footer, multiThread, when, userId }) {
  const items = load();
  const item = {
    id: 'sch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    posts: posts || [],
    footer: footer || '',
    multiThread: !!multiThread,
    when, // ISO 문자열
    userId: userId || null, // 연동된 스레드 사용자(있으면 그 사람 계정으로 API 발행)
    status: 'pending',
    createdAt: new Date().toISOString(),
    result: null,
  };
  items.push(item);
  save(items);
  return item;
}

function remove(id) {
  const items = load().filter((x) => x.id !== id);
  save(items);
  return true;
}

// 예약 수정 (발행 전 항목만: pending/error). 시간·내용·꼬리말 변경 가능
function update(id, { posts, footer, when } = {}) {
  const items = load();
  const it = items.find((x) => x.id === id);
  if (!it) return null;
  if (it.status === 'done' || it.status === 'publishing') return { locked: true, item: it };
  if (Array.isArray(posts)) it.posts = posts;
  if (footer !== undefined) it.footer = footer;
  if (when) it.when = when;
  it.status = 'pending'; // 수정하면 다시 대기 상태로
  it.result = null;
  save(items);
  return { item: it };
}

// 도래한 예약 발행
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const items = load();
    const now = Date.now();
    for (const it of items) {
      if (it.status !== 'pending') continue;
      if (new Date(it.when).getTime() > now) continue;
      it.status = 'publishing';
      save(items);
      try {
        const user = it.userId ? db.getUser(it.userId) : null;
        let r;
        if (user && user.accessToken) {
          // 연동 사용자 → 공식 API로 그 사람 계정에 발행 (클라우드에서 브라우저 불필요)
          const ids = await tapi.publishChain({ userId: user.threadsUserId, token: user.accessToken, parts: it.posts, footer: it.footer, onStatus: (m) => console.log(`[schedule ${it.id}]`, m) });
          r = { ok: true, posted: true, ids, mode: 'api' };
        } else {
          // 폴백: 로컬(소유자) Playwright 발행
          r = await publishThread({ posts: it.posts, footer: it.footer, headless: true, onStatus: (m) => console.log(`[schedule ${it.id}]`, m) });
          r.mode = 'owner-local';
        }
        it.status = 'done';
        it.result = r;
      } catch (e) {
        it.status = 'error';
        it.result = { error: e.message };
      }
      save(items);
    }
  } finally {
    running = false;
  }
}

function start(intervalMs = 30000) {
  setInterval(() => { tick().catch(() => {}); }, intervalMs);
  console.log('[scheduler] started (interval', intervalMs, 'ms)');
}

module.exports = { list, add, remove, update, start, tick };
