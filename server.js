// server.js
const express = require('express');
const path = require('path');
const { saveLoginSession, searchKeyword, hasSession, clearSession } = require('./crawler');
const {
  recommendKeywords, suggestKeywords, recommendTopics, suggestPersonas, analyzePost, generatePost, generateCoupangPost,
  setApiKey, hasApiKey, getPersona, setPersona, getFooter, setFooter,
  getAiDisabled, setAiDisabled, friendlyMessage,
  getThreadsHandle, setThreadsHandle,
} = require('./llm');
const { crawlCoupang } = require('./coupang');
const { publishThread } = require('./publisher');
const scheduler = require('./scheduler');
const auth = require('./auth');
const tapi = require('./threads-api');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
require('./gate').mount(app);     // 수강생 이용코드 확인 (통과 전에는 화면과 API를 막는다)
app.use(express.json());
app.use(auth.sessionMiddleware); // req.user = 로그인(연동)된 스레드 사용자
auth.mount(app);                 // /auth/threads, /auth/threads/callback, /auth/logout
app.use(express.static(path.join(__dirname, 'public')));

// 실시간 미리보기용 최신 프레임(JPEG)
let latestFrame = null;
let latestFrameAt = 0;
function setFrame(buf) { latestFrame = buf; latestFrameAt = Date.now(); }

// 최신 프레임 반환 (10초 이상 지났으면 활성 세션 없음으로 간주)
app.get('/api/frame', (req, res) => {
  if (latestFrame && Date.now() - latestFrameAt < 10000) {
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'no-store');
    return res.send(latestFrame);
  }
  res.status(204).end();
});

// SSE 헬퍼
function sse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.flushHeaders?.();
  return {
    send(event, data) {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    },
    end() { res.end(); },
  };
}

// 로그인 여부 + API 키 여부 + 저장된 페르소나/꼬리말 + 스레드 OAuth 연동 상태
app.get('/api/status', (req, res) => {
  const u = req.user; // OAuth로 연동된 개인 스레드 계정
  res.json({
    loggedIn: hasSession(), hasKey: hasApiKey(), persona: getPersona(), footer: getFooter(),
    aiDisabled: getAiDisabled(),
    // 연동 계정: OAuth 사용자가 있으면 그 핸들, 없으면 로컬(소유자) 세션 핸들
    threadsHandle: u ? ('@' + (u.handle || u.name || '계정')) : (hasSession() ? getThreadsHandle() : ''),
    oauthConfigured: auth.isConfigured(),      // 관리자가 Threads 앱 자격증명을 넣었는지
    threadsConnected: !!u,                     // 이 브라우저가 개인 계정을 연동했는지
    publishMode: u ? 'api' : (hasSession() ? 'owner-local' : 'none'),
  });
});

// 계정 연동 해제 (세션 삭제)
app.delete('/api/session', (req, res) => {
  clearSession();
  setThreadsHandle('');
  res.json({ ok: true });
});

// AI(크레딧) 사용 on/off
app.post('/api/ai-toggle', (req, res) => {
  setAiDisabled(!!(req.body && req.body.disabled));
  res.json({ ok: true, aiDisabled: getAiDisabled() });
});

// 페르소나 저장
app.post('/api/persona', (req, res) => {
  setPersona((req.body && req.body.persona) || '');
  res.json({ ok: true });
});

// 꼬리말 저장
app.post('/api/footer', (req, res) => {
  setFooter((req.body && req.body.footer) || '');
  res.json({ ok: true });
});

// 분석 프레임 + 내용 → 새 글 생성
app.post('/api/generate', async (req, res) => {
  const b = req.body || {};
  if ((!b.userContent || !b.userContent.trim()) && !b.analysis) {
    return res.status(400).json({ error: '전달하려는 내용을 입력하거나, 분석 프레임을 선택해 주세요.' });
  }
  try {
    const data = await generatePost({
      analysis: b.analysis, userContent: b.userContent,
      footer: b.footer, persona: (b.persona != null ? b.persona : getPersona()), originalText: b.originalText,
      multiThread: b.multiThread, useWeb: b.useWeb,
      apiKey: req.get('x-anthropic-key'),
    });
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: friendlyMessage(e) });
  }
});

// 쿠팡 링크 → 크롤링 + 구매유도 글 생성
app.post('/api/coupang-generate', async (req, res) => {
  const b = req.body || {};
  if (!b.url || !b.url.trim()) return res.status(400).json({ error: '쿠팡 링크를 입력해 주세요.' });
  try {
    // Claude web_fetch가 링크를 직접 읽어 글 생성 (Playwright 차단 링크도 처리)
    const data = await generateCoupangPost({
      url: b.url.trim(), userNote: b.userContent, analysis: b.analysis,
      persona: (b.persona != null ? b.persona : getPersona()), footer: (b.footer != null ? b.footer : getFooter()),
      affiliateLink: b.url.trim(), multiThread: b.multiThread,
      apiKey: req.get('x-anthropic-key'),
    });
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: friendlyMessage(e) });
  }
});

// 즉시 발행 (SSE — 진행상황 + 미리보기 프레임)
app.get('/api/publish-stream', async (req, res) => {
  const ch = sse(res);
  let posts = [];
  let footer = '';
  let dryRun = false;
  try {
    posts = JSON.parse(req.query.posts || '[]');
    footer = req.query.footer || '';
    dryRun = req.query.dryRun === 'true';
  } catch (e) { ch.send('error', '요청 파싱 실패'); return ch.end(); }

  try {
    const u = req.user;
    if (u && u.accessToken) {
      // ✅ 개인 계정 연동됨 → 공식 Threads API로 각자 자기 계정에 발행 (브라우저 자동화 불필요)
      if (dryRun) { ch.send('status', 'DRY RUN: 실제 발행 생략'); ch.send('done', { ok: true, dryRun: true }); return ch.end(); }
      const ids = await tapi.publishChain({ userId: u.threadsUserId, token: u.accessToken, parts: posts, footer, onStatus: (m) => ch.send('status', m) });
      ch.send('done', { ok: true, posted: true, ids, mode: 'api' });
    } else if (hasSession()) {
      // 폴백: 연동 계정이 없고 로컬(소유자) 세션이 있으면 기존 Playwright 발행 (로컬 개발용)
      latestFrame = null;
      const r = await publishThread({ posts, footer, dryRun, headless: false, onStatus: (m) => ch.send('status', m), onFrame: setFrame });
      ch.send('done', { ...r, mode: 'owner-local' });
    } else {
      throw new Error('먼저 오른쪽 “스레드 계정 연동”에서 본인 계정을 연결해 주세요.');
    }
  } catch (e) {
    ch.send('error', e.message);
  } finally {
    ch.end();
  }
});

// 예약 목록 / 추가 / 삭제 (연동 사용자는 본인 예약만 보이게 필터)
app.get('/api/schedules', (req, res) => {
  const all = scheduler.list();
  const u = req.user;
  // 연동 사용자면 본인 것만, 로컬(소유자)이면 userId 없는(레거시/로컬) 것만
  res.json(u ? all.filter((s) => s.userId === u.threadsUserId) : all.filter((s) => !s.userId));
});
app.post('/api/schedule', (req, res) => {
  const b = req.body || {};
  if (!b.posts || !b.posts.length) return res.status(400).json({ error: '발행할 내용이 없습니다.' });
  if (!b.when) return res.status(400).json({ error: '예약 시각이 필요합니다.' });
  const u = req.user;
  // 배포(OAuth 설정됨)인데 계정 미연동이면 예약 불가 안내
  if (auth.isConfigured() && !u) return res.status(401).json({ error: '먼저 “스레드 계정 연동”에서 본인 계정을 연결해 주세요.' });
  const item = scheduler.add({ posts: b.posts, footer: b.footer, multiThread: b.multiThread, when: b.when, userId: u ? u.threadsUserId : null });
  res.json(item);
});
app.delete('/api/schedule/:id', (req, res) => {
  scheduler.remove(req.params.id);
  res.json({ ok: true });
});
app.put('/api/schedule/:id', (req, res) => {
  const b = req.body || {};
  const r = scheduler.update(req.params.id, { posts: b.posts, footer: b.footer, when: b.when });
  if (!r) return res.status(404).json({ error: '예약을 찾을 수 없습니다.' });
  if (r.locked) return res.status(409).json({ error: '이미 발행됐거나 발행 중인 예약은 수정할 수 없습니다.' });
  res.json(r.item);
});

// API 키 저장
app.post('/api/config', (req, res) => {
  const key = (req.body && req.body.apiKey) || '';
  if (!key.trim()) return res.status(400).json({ error: 'API 키를 입력해 주세요.' });
  setApiKey(key);
  res.json({ ok: true, hasKey: true });
});

// 페르소나 → 키워드 추천
app.post('/api/recommend', async (req, res) => {
  const persona = (req.body && req.body.persona || '').trim();
  if (!persona) return res.status(400).json({ error: '페르소나를 입력해 주세요.' });
  try {
    const data = await recommendKeywords(persona, req.get('x-anthropic-key'));
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: friendlyMessage(e) });
  }
});

// 카테고리(또는 랜덤) → 초보용 키워드 추천
app.post('/api/keywords', async (req, res) => {
  const category = (req.body && req.body.category || '').trim();
  try {
    const data = await suggestKeywords({ category, apiKey: req.get('x-anthropic-key') });
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: friendlyMessage(e) });
  }
});

// 키워드 → 페르소나 3가지 제안
app.post('/api/suggest-personas', async (req, res) => {
  const keyword = (req.body && req.body.keyword || '').trim();
  if (!keyword) return res.status(400).json({ error: '키워드가 필요합니다.' });
  try {
    const data = await suggestPersonas(keyword, req.get('x-anthropic-key'));
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: friendlyMessage(e) });
  }
});

// 페르소나 → 주제(글감) 추천
app.post('/api/topics', async (req, res) => {
  const persona = (req.body && req.body.persona || '').trim() || getPersona();
  if (!persona) return res.status(400).json({ error: '페르소나를 먼저 입력해 주세요.' });
  try {
    const data = await recommendTopics({ persona, keywords: (req.body && req.body.keywords) || [], apiKey: req.get('x-anthropic-key') });
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: friendlyMessage(e) });
  }
});

// 게시물 → 바이럴 분석
app.post('/api/analyze', async (req, res) => {
  const post = req.body && req.body.post;
  if (!post) return res.status(400).json({ error: '분석할 게시물이 없습니다.' });
  try {
    const data = await analyzePost(post, req.get('x-anthropic-key'));
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: friendlyMessage(e) });
  }
});

// 로그인 세션 저장 (SSE)
app.get('/api/login-stream', async (req, res) => {
  const ch = sse(res);
  try {
    latestFrame = null;
    const r = await saveLoginSession({ onStatus: (m) => ch.send('status', m), onFrame: setFrame });
    if (r && r.handle) setThreadsHandle(r.handle);
    ch.send('done', { loggedIn: true, handle: (r && r.handle) || '' });
  } catch (e) {
    ch.send('error', e.message);
  } finally {
    ch.end();
  }
});

// 검색 (SSE)
app.get('/api/search-stream', async (req, res) => {
  const ch = sse(res);
  const keyword = (req.query.keyword || '').trim();
  const minViews = parseInt(req.query.minViews, 10) || 0;
  const maxPosts = parseInt(req.query.maxPosts, 10) || 20;
  const headless = req.query.headless !== 'false';

  if (!keyword) { ch.send('error', '키워드를 입력해 주세요.'); return ch.end(); }

  try {
    latestFrame = null;
    const results = await searchKeyword({
      keyword, minViews, maxPosts, maxReplies: 10, headless,
      onStatus: (m) => ch.send('status', m), onFrame: setFrame,
    });
    ch.send('result', results);
    ch.send('done', { count: results.length });
  } catch (e) {
    ch.send('error', e.message);
  } finally {
    ch.end();
  }
});

scheduler.start();

app.listen(PORT, () => {
  console.log(`\n  Threads 분석기 실행 중 →  http://localhost:${PORT}\n`);
});
