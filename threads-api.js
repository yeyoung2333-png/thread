// threads-api.js
// 공식 Threads(Graph) API로 OAuth 토큰 교환 + 텍스트 글/연결 스레드(꼬리말) 발행.
// 브라우저 자동화 불필요 → 클라우드에서 안정적. 사용자별 개인 토큰으로 각자 자기 계정에 발행.
// 문서: https://developers.facebook.com/docs/threads
const GRAPH = 'https://graph.threads.net';
const AUTHORIZE = 'https://threads.net/oauth/authorize';
const V = 'v1.0';
const SCOPES = 'threads_basic,threads_content_publish';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- OAuth ----
function authorizeUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, scope: SCOPES, response_type: 'code', state: state || '' });
  return `${AUTHORIZE}?${q.toString()}`;
}

// 인가 코드 → 단기 토큰(+user_id)
async function exchangeCodeForToken({ clientId, clientSecret, code, redirectUri }) {
  const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', redirect_uri: redirectUri, code });
  const r = await fetch(`${GRAPH}/oauth/access_token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const d = await r.json();
  if (!r.ok || d.error || !d.access_token) throw new Error('토큰 교환 실패: ' + JSON.stringify(d.error_message || d.error || d));
  return { accessToken: d.access_token, userId: String(d.user_id) };
}

// 단기 토큰 → 장기 토큰(60일)
async function exchangeForLongLived({ clientSecret, shortToken }) {
  const q = new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: clientSecret, access_token: shortToken });
  const r = await fetch(`${GRAPH}/access_token?${q.toString()}`);
  const d = await r.json();
  if (!r.ok || !d.access_token) throw new Error('장기 토큰 교환 실패: ' + JSON.stringify(d.error || d));
  return { accessToken: d.access_token, expiresIn: d.expires_in || 60 * 24 * 3600 };
}

// 장기 토큰 갱신(만료 임박 시)
async function refreshLongLived({ token }) {
  const q = new URLSearchParams({ grant_type: 'th_refresh_token', access_token: token });
  const r = await fetch(`${GRAPH}/refresh_access_token?${q.toString()}`);
  const d = await r.json();
  if (!r.ok || !d.access_token) throw new Error('토큰 갱신 실패: ' + JSON.stringify(d.error || d));
  return { accessToken: d.access_token, expiresIn: d.expires_in || 60 * 24 * 3600 };
}

// 내 프로필(핸들/이름) — 연동 표시용
async function getProfile({ userId, token }) {
  const q = new URLSearchParams({ fields: 'id,username,name,threads_profile_picture_url', access_token: token });
  const r = await fetch(`${GRAPH}/${V}/${userId}?${q.toString()}`);
  const d = await r.json();
  if (!r.ok) throw new Error('프로필 조회 실패: ' + JSON.stringify(d.error || d));
  return { username: d.username, name: d.name, picture: d.threads_profile_picture_url };
}

// ---- 발행 ----
// 텍스트 컨테이너 생성 → creation_id 반환. reply_to_id 주면 그 글의 답글(=연결 스레드).
async function createTextContainer({ userId, token, text, replyToId }) {
  const params = { media_type: 'TEXT', text: (text || '').slice(0, 500), access_token: token };
  if (replyToId) params.reply_to_id = replyToId;
  const r = await fetch(`${GRAPH}/${V}/${userId}/threads`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const d = await r.json();
  if (!r.ok || !d.id) throw new Error('컨테이너 생성 실패: ' + JSON.stringify(d.error || d));
  return d.id;
}

// 컨테이너 발행 → 게시된 미디어 id 반환.
async function publishContainer({ userId, token, creationId }) {
  const r = await fetch(`${GRAPH}/${V}/${userId}/threads_publish`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ creation_id: creationId, access_token: token }) });
  const d = await r.json();
  if (!r.ok || !d.id) throw new Error('발행 실패: ' + JSON.stringify(d.error || d));
  return d.id;
}

// 컨테이너 하나 = 만들고 → 잠깐 대기 → 발행. (텍스트는 처리 빠르지만 여유 대기)
async function publishOne({ userId, token, text, replyToId, waitMs = 3000 }) {
  const creationId = await createTextContainer({ userId, token, text, replyToId });
  await sleep(waitMs);
  return publishContainer({ userId, token, creationId });
}

/**
 * 연결 스레드(원글 + 꼬리글들)를 공식 API로 발행.
 * 원글 발행 → 그 id를 reply_to_id로 꼬리1 발행 → 그 id로 꼬리2 … 순차 체인.
 * @returns {string[]} 발행된 각 세그먼트의 미디어 id (첫 번째가 원글)
 */
async function publishChain({ userId, token, parts = [], footer = '', onStatus }) {
  const say = (m) => { if (onStatus) onStatus(m); };
  const segs = parts.map((p) => (p || '').trim()).filter(Boolean);
  if (footer && footer.trim()) segs.push(footer.trim());
  if (!segs.length) throw new Error('발행할 내용이 없습니다.');

  const ids = [];
  let replyTo = null;
  for (let i = 0; i < segs.length; i++) {
    say(i === 0 ? `원글 발행 (1/${segs.length})` : `꼬리글 발행 (${i + 1}/${segs.length})`);
    const id = await publishOne({ userId, token, text: segs[i], replyToId: replyTo });
    ids.push(id);
    replyTo = id; // 다음 세그먼트는 방금 글의 답글로 연결
    if (i < segs.length - 1) await sleep(1500);
  }
  say('✅ 발행 완료.');
  return ids;
}

module.exports = {
  authorizeUrl, exchangeCodeForToken, exchangeForLongLived, refreshLongLived, getProfile,
  createTextContainer, publishContainer, publishOne, publishChain,
  SCOPES,
};
