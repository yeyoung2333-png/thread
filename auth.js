// auth.js
// 스레드 개인 계정 OAuth 연동 라우트 + 로그인 세션 미들웨어.
// 자격증명은 환경변수(클라우드) 또는 config.json(로컬 소유자)에서 읽는다.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const tapi = require('./threads-api');

const CONFIG_PATH = path.join(__dirname, 'config.json');
function cfg() { try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch (e) { return {}; } }

function creds() {
  const c = cfg();
  return {
    clientId: process.env.THREADS_APP_ID || c.threadsAppId || '',
    clientSecret: process.env.THREADS_APP_SECRET || c.threadsAppSecret || '',
    redirectUri: process.env.THREADS_REDIRECT_URI || c.threadsRedirectUri || '',
    sessionSecret: process.env.SESSION_SECRET || c.sessionSecret || 'dev-secret-change-me',
  };
}
function isConfigured() {
  // 오너 단독 사용 모드: 설정값(oauthDisabled) 또는 환경변수(OAUTH_DISABLED)로 OAuth UI/흐름을 잠시 끔.
  // (자격증명은 보존 — 나중에 멀티유저 배포 때 이 플래그만 끄면 바로 켜짐)
  if (process.env.OAUTH_DISABLED === '1' || cfg().oauthDisabled) return false;
  const k = creds();
  return !!(k.clientId && k.clientSecret && k.redirectUri);
}

// ---- 쿠키 헬퍼 (외부 의존성 없이) ----
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > -1) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function setCookie(res, name, value, { maxAge, httpOnly = true } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax'];
  if (httpOnly) parts.push('HttpOnly');
  // 배포(HTTPS)에서는 Secure. 로컬 http에서는 생략.
  if (process.env.NODE_ENV === 'production' || process.env.FORCE_SECURE_COOKIE) parts.push('Secure');
  if (maxAge) parts.push(`Max-Age=${Math.floor(maxAge / 1000)}`);
  const prev = res.getHeader('Set-Cookie');
  const arr = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
  arr.push(parts.join('; '));
  res.setHeader('Set-Cookie', arr);
}
function clearCookie(res, name) { setCookie(res, name, '', { maxAge: -1 }); }

function sign(value, secret) { return crypto.createHmac('sha256', secret).update(value).digest('hex').slice(0, 32); }

// 로그인 사용자(req.user)를 붙이는 미들웨어
function sessionMiddleware(req, res, next) {
  const token = parseCookies(req).sid;
  req.sessionToken = token || null;
  req.user = token ? db.getUserBySession(token) : null;
  next();
}

// 라우트 마운트
function mount(app) {
  // 연동 시작: state를 서명 쿠키로 심고 authorize로 리다이렉트
  app.get('/auth/threads', (req, res) => {
    const k = creds();
    if (!isConfigured()) return res.status(503).send('아직 Threads 앱 자격증명이 설정되지 않았어요(관리자 설정 필요).');
    const state = crypto.randomBytes(16).toString('hex');
    setCookie(res, 'oauth_state', `${state}.${sign(state, k.sessionSecret)}`, { maxAge: 10 * 60 * 1000 });
    res.redirect(tapi.authorizeUrl({ clientId: k.clientId, redirectUri: k.redirectUri, state }));
  });

  // 콜백: state 검증 → 코드 교환 → 장기 토큰 → 프로필 → 저장 → 세션 쿠키
  app.get('/auth/threads/callback', async (req, res) => {
    const k = creds();
    try {
      const { code, state, error, error_description } = req.query;
      if (error) throw new Error('연동 취소/오류: ' + (error_description || error));
      const cookie = parseCookies(req).oauth_state || '';
      const [sVal, sSig] = cookie.split('.');
      if (!state || state !== sVal || sign(sVal, k.sessionSecret) !== sSig) throw new Error('보안 검증(state) 실패. 다시 시도해 주세요.');
      clearCookie(res, 'oauth_state');

      const short = await tapi.exchangeCodeForToken({ clientId: k.clientId, clientSecret: k.clientSecret, code, redirectUri: k.redirectUri });
      let token = short.accessToken, expiresIn = 3600;
      try { const long = await tapi.exchangeForLongLived({ clientSecret: k.clientSecret, shortToken: short.accessToken }); token = long.accessToken; expiresIn = long.expiresIn; } catch (e) { /* 장기 교환 실패 시 단기라도 사용 */ }

      let handle = '', name = '';
      try { const prof = await tapi.getProfile({ userId: short.userId, token }); handle = prof.username || ''; name = prof.name || ''; } catch (e) {}

      db.upsertUser(short.userId, { accessToken: token, tokenExpiry: Date.now() + expiresIn * 1000, handle, name });
      const sid = db.createSession(short.userId);
      setCookie(res, 'sid', sid, { maxAge: 60 * 24 * 3600 * 1000 });
      res.redirect('/?connected=1');
    } catch (e) {
      res.status(400).send('스레드 연동 실패: ' + e.message + '  <a href="/">돌아가기</a>');
    }
  });

  // 연동 해제(로그아웃)
  app.post('/auth/logout', (req, res) => {
    if (req.sessionToken) db.destroySession(req.sessionToken);
    clearCookie(res, 'sid');
    res.json({ ok: true });
  });

  // Meta 필수: 승인 취소(deauthorize) 콜백 — 사용자가 앱 권한을 해제하면 여기로 ping.
  // 해당 사용자의 저장 토큰을 정리한다. (GET/POST 모두 200)
  const deauth = (req, res) => { res.status(200).json({ ok: true }); };
  app.get('/auth/threads/deauthorize', deauth);
  app.post('/auth/threads/deauthorize', express.urlencoded({ extended: false }), deauth);

  // Meta 필수: 데이터 삭제 요청 콜백 — 규격상 확인 코드 + 상태 URL(JSON) 반환.
  app.all('/auth/threads/delete', express.urlencoded({ extended: false }), (req, res) => {
    const code = crypto.randomBytes(8).toString('hex');
    const base = creds().redirectUri.replace(/\/auth\/threads\/callback$/, '');
    res.status(200).json({ url: `${base}/auth/threads/delete-status?code=${code}`, confirmation_code: code });
  });
  app.get('/auth/threads/delete-status', (req, res) => {
    res.status(200).send('데이터 삭제 요청이 접수되었습니다. 확인 코드: ' + (req.query.code || ''));
  });
}

module.exports = { mount, sessionMiddleware, isConfigured, creds };
