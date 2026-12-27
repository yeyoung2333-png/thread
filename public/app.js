const $ = (id) => document.getElementById(id);
const esc = (s) => (s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v) => (v == null ? '—' : v.toLocaleString('ko-KR'));

// ---------------------------------------------------------------- 내 API 키 (브라우저에만 저장, 서버 미저장)
// 각자 자기 Anthropic 키로 AI를 쓴다 → 이 키는 localStorage에만 두고, 요청마다 헤더로만 보낸다.
function getLocalKey() { try { return (localStorage.getItem('anthropicKey') || '').trim(); } catch (e) { return ''; } }
function setLocalKey(v) { try { if (v) localStorage.setItem('anthropicKey', v.trim()); else localStorage.removeItem('anthropicKey'); } catch (e) {} }
// AI 요청용 헤더 (내 키를 x-anthropic-key로 첨부). 서버는 이 키로 1회성 호출만 하고 저장하지 않는다.
function aiHeaders() {
  const h = { 'Content-Type': 'application/json' };
  const k = getLocalKey();
  if (k) h['x-anthropic-key'] = k;
  return h;
}

// 응답을 안전하게 JSON으로. 서버 다운/프록시 HTML 응답이면 친절한 에러 반환(파싱 크래시 방지)
async function safeJson(r) {
  const ct = (r.headers.get('content-type') || '');
  if (ct.includes('application/json')) {
    try { return await r.json(); } catch (e) { return { error: '서버 응답을 읽지 못했습니다. 다시 시도해 주세요.' }; }
  }
  await r.text().catch(() => '');
  return { error: '서버에 연결하지 못했습니다(서버가 꺼졌거나 연결이 끊겼을 수 있어요). 잠시 후 새로고침해 다시 시도해 주세요.' };
}

// ---------------------------------------------------------------- 뷰 라우터
const PREVIEW_VIEWS = ['analyze', 'account', 'craft'];
function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  const el = $('view-' + name);
  if (el) el.classList.add('active');
  document.querySelectorAll('.nav-item').forEach((n) =>
    n.classList.toggle('active', n.getAttribute('data-view') === name));
  $('previewRail').classList.toggle('show', PREVIEW_VIEWS.includes(name));
  if (name === 'calendar') { loadSchedules(); startCalendarPoll(); } else { stopCalendarPoll(); }
  if (name === 'topics') renderTopics();
}
// 캘린더가 열려 있는 동안 예약 상태를 주기적으로 새로고침 (발행 중 → 완료 자동 반영)
let calTimer = null;
function startCalendarPoll() {
  stopCalendarPoll();
  calTimer = setInterval(() => {
    // 수정 폼이 열려 있으면 건드리지 않음
    if (!document.querySelector('#scheduleList .sch-edit-form')) loadSchedules();
  }, 4000);
}
function stopCalendarPoll() { if (calTimer) { clearInterval(calTimer); calTimer = null; } }
document.querySelectorAll('[data-view]').forEach((n) =>
  n.addEventListener('click', () => showView(n.getAttribute('data-view'))));

// ---------------------------------------------------------------- 상태
async function refreshStatus() {
  try {
    const r = await fetch('/api/status');
    const { loggedIn, hasKey, persona, footer, aiDisabled, threadsHandle, oauthConfigured, threadsConnected, publishMode } = await safeJson(r);
    if (persona && !$('persona').value.trim()) $('persona').value = persona;
    if (footer && !$('footer').value.trim()) $('footer').value = footer;
    updateBrand();
    const aiBadge = $('aiState');
    aiBadge.hidden = !aiDisabled; aiBadge.textContent = 'AI 꺼짐'; aiBadge.className = 'badge warn';
    const ts = $('aiToggleState');
    if (ts) { ts.textContent = aiDisabled ? '꺼짐 (크레딧 소모 안 함)' : '켜짐'; ts.className = 'badge ' + (aiDisabled ? 'no' : 'ok'); }
    // 상단 로그인 배지: 개인 계정 연동(OAuth) 우선, 없으면 로컬 세션
    const connected = threadsConnected || loggedIn;
    const b = $('loginState');
    b.textContent = connected ? '계정 연동됨' : '계정 연동 필요';
    b.className = 'badge ' + (connected ? 'ok' : 'no');
    // 내 키(localStorage)가 우선. 없으면 서버(소유자 로컬) 키 폴백.
    const haveKey = !!getLocalKey() || hasKey;
    const k = $('keyState');
    k.textContent = haveKey ? 'API 키 OK' : 'API 키 필요';
    k.className = 'badge ' + (haveKey ? 'ok' : 'no');

    // ---- 스레드 계정 연동(OAuth) 영역 ----
    const ab = $('accountBox');
    if (ab) {
      if (threadsConnected) ab.innerHTML = `✅ 내 스레드 계정 연결됨: <b>${esc(threadsHandle || '(계정 확인됨)')}</b><br><span class="muted-inline">여기서 만든 글은 이 계정으로 발행돼요.</span>`;
      else if (!oauthConfigured) ab.innerHTML = '⏳ 아직 관리자가 스레드 앱 연동을 설정하지 않았어요. (배포 후 사용 가능)';
      else ab.innerHTML = '아직 내 계정이 연결되지 않았어요. 아래 <b>연결하기</b>를 눌러 주세요.';
    }
    const oc = $('oauthConnect');
    if (oc) { oc.hidden = !oauthConfigured || threadsConnected; oc.textContent = '🔗 내 스레드 계정 연결하기'; }
    const od = $('oauthDisconnect'); if (od) od.hidden = !threadsConnected;

    // ---- 관리자(로컬) 크롤러 세션: OAuth 미설정(=로컬 소유자 환경)일 때만 노출 ----
    const ow = $('ownerLoginWrap'); if (ow) ow.hidden = oauthConfigured;
    const lb = $('logoutBtn'); if (lb) lb.hidden = !loggedIn;
    const lg = $('loginBtn'); if (lg) lg.textContent = loggedIn ? '🔄 다른 계정으로 변경' : '🖥️ 로컬 로그인 세션 저장';
  } catch (e) {}
}
function updateBrand() {
  const p = ($('persona').value || '').trim();
  const short = p ? (p.length > 30 ? p.slice(0, 30) + '…' : p) : '페르소나 미설정';
  $('brandReadout').textContent = short;
  $('craftBrand').textContent = p || '설정에서 페르소나를 입력하세요';
}

// ---------------------------------------------------------------- API 키
$('keySave').addEventListener('click', () => {
  const apiKey = $('apiKey').value.trim();
  if (!apiKey) return;
  setLocalKey(apiKey);          // 브라우저에만 저장 (서버로 보내지 않음)
  $('apiKey').value = '';
  refreshStatus();
});

// ---------------------------------------------------------------- 브랜드 정체성(페르소나) 스튜디오에서 수정
$('brandEditBtn').addEventListener('click', () => {
  const box = $('brandEditBox');
  box.hidden = !box.hidden;
  if (!box.hidden) { $('brandEditText').value = $('persona').value; $('brandEditText').focus(); }
});
$('brandEditSave').addEventListener('click', () => {
  $('persona').value = $('brandEditText').value.trim();
  savePersona(); updateBrand();
  $('brandEditBox').hidden = true;
  $('craftGenNote').textContent = '브랜드 정체성이 수정·저장되었습니다.';
});

// ---------------------------------------------------------------- AI(크레딧) on/off
$('aiToggleBtn').addEventListener('click', async () => {
  const currentlyOff = $('aiState') && !$('aiState').hidden;
  try {
    const r = await fetch('/api/ai-toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ disabled: !currentlyOff }) });
    await safeJson(r);
    refreshStatus();
  } catch (e) {}
});

// ---------------------------------------------------------------- 페르소나 / 꼬리말 자동저장
function autosave(url, getBody, hintId, timerRef) {
  return async () => {
    try {
      await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(getBody()) });
      const h = $(hintId); if (h) { h.textContent = '저장됨 ✓'; setTimeout(() => (h.textContent = ''), 2000); }
    } catch (e) {}
  };
}
const savePersona = autosave('/api/persona', () => ({ persona: $('persona').value.trim() }), 'personaSaved');
const saveFooter = autosave('/api/footer', () => ({ footer: $('footer').value.trim() }), 'footerSaved');
let pT, fT;
$('persona').addEventListener('input', () => { clearTimeout(pT); pT = setTimeout(savePersona, 800); updateBrand(); });
$('persona').addEventListener('blur', savePersona);
$('footer').addEventListener('input', () => { clearTimeout(fT); fT = setTimeout(saveFooter, 800); });
$('footer').addEventListener('blur', saveFooter);

// ---------------------------------------------------------------- 실시간 미리보기 폴링
let previewTimer = null;
function startPreview() {
  const img = $('previewImg'); $('previewState').className = 'dot on'; $('previewIdle').style.display = 'none';
  const tick = async () => {
    try {
      const r = await fetch('/api/frame?t=' + Date.now());
      if (r.status === 200) {
        const url = URL.createObjectURL(await r.blob());
        const old = img.src; img.src = url; img.style.display = 'block';
        if (old && old.startsWith('blob:')) URL.revokeObjectURL(old);
      }
    } catch (e) {}
  };
  tick(); previewTimer = setInterval(tick, 700);
}
function stopPreview() { if (previewTimer) { clearInterval(previewTimer); previewTimer = null; } $('previewState').className = 'dot off'; }
// 미리보기 크게 보기 토글
$('previewExpand').addEventListener('click', () => {
  const rail = $('previewRail');
  const big = rail.classList.toggle('large');
  $('previewExpand').textContent = big ? '⤡ 작게' : '⤢ 크게';
});

// ---------------------------------------------------------------- 로그인 세션 저장
$('loginBtn').addEventListener('click', () => {
  $('loginBtn').disabled = true; $('accountStatus').textContent = '로그인 창을 여는 중…'; startPreview();
  const es = new EventSource('/api/login-stream');
  es.addEventListener('status', (e) => { $('accountStatus').textContent = JSON.parse(e.data); });
  es.addEventListener('done', () => { $('accountStatus').textContent = '✅ 로그인 세션이 저장되었습니다.'; es.close(); stopPreview(); $('loginBtn').disabled = false; refreshStatus(); });
  es.addEventListener('error', (e) => { let m = '로그인 실패'; try { m = JSON.parse(e.data); } catch (_) {} $('accountStatus').textContent = '⚠️ ' + m; es.close(); stopPreview(); $('loginBtn').disabled = false; });
});

// 로컬(소유자) 세션 해제
$('logoutBtn').addEventListener('click', async () => {
  if (!confirm('로컬 로그인 세션을 해제할까요? (이 PC에 저장된 크롤러용 세션이 삭제됩니다)')) return;
  try {
    await fetch('/api/session', { method: 'DELETE' });
    $('accountStatus').textContent = '로컬 세션을 해제했어요.';
    refreshStatus();
  } catch (e) { $('accountStatus').textContent = '⚠️ ' + e.message; }
});

// 내 스레드 계정(OAuth) 연동 해제
$('oauthDisconnect')?.addEventListener('click', async () => {
  if (!confirm('내 스레드 계정 연결을 해제할까요?')) return;
  try {
    await fetch('/auth/logout', { method: 'POST' });
    $('oauthNote').textContent = '연결을 해제했어요. 다시 연결할 수 있어요.';
    refreshStatus();
  } catch (e) { $('oauthNote').textContent = '⚠️ ' + e.message; }
});

// 연동 완료하고 돌아온 경우 안내
if (new URLSearchParams(location.search).get('connected') === '1') {
  showView('account');
  setTimeout(() => { $('oauthNote') && ($('oauthNote').textContent = '🎉 스레드 계정이 연결됐어요!'); }, 300);
  history.replaceState(null, '', location.pathname);
}

// ---------------------------------------------------------------- 키워드 추천
$('recommendBtn').addEventListener('click', async () => {
  const persona = $('persona').value.trim();
  if (!persona) { $('status').textContent = '페르소나를 먼저 입력해 주세요.'; return; }
  savePersona();
  const btn = $('recommendBtn'); btn.disabled = true; btn.textContent = '추천 중…';
  try {
    const r = await fetch('/api/recommend', { method: 'POST', headers: aiHeaders(), body: JSON.stringify({ persona }) });
    const d = await safeJson(r);
    if (d.error) $('status').textContent = '⚠️ ' + d.error; else renderChips(d.keywords || []);
  } catch (e) { $('status').textContent = '⚠️ ' + e.message; }
  btn.disabled = false; btn.textContent = '✨ 키워드 추천받기';
});
function renderChips(keywords) {
  const box = $('keywordChips');
  if (!keywords.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="chips-hint">키워드 하나를 클릭하면 ④ 검색어에 들어가요. 다른 걸 누르면 그걸로 바뀝니다.</div>` +
    keywords.map((k) => `<span class="chip" data-kw="${esc(k.keyword)}" title="${esc(k.reason || '')}"><span class="check">✓</span>${esc(k.keyword)}</span>`).join('');
  box.querySelectorAll('.chip').forEach((el) => el.addEventListener('click', () => {
    // 단일 선택: 다른 칩 해제 후 이 칩만 선택, ④ 검색어에 반영(교체)
    box.querySelectorAll('.chip').forEach((c) => c.classList.remove('selected'));
    el.classList.add('selected');
    $('keyword').value = el.getAttribute('data-kw');
  }));
}

// ---------------------------------------------------------------- 초보 스타터: 카테고리/랜덤 키워드
const CATEGORIES = ['자기계발', '재테크·절약', '일상·공감', '요리·살림', '뷰티·패션', '건강·운동', '육아', '직장·커리어', '연애', 'IT·트렌드', '여행', '책·기록'];
(function initCategories() {
  const box = $('catChips');
  if (!box) return;
  box.innerHTML = CATEGORIES.map((c) => `<span class="cat-chip" data-cat="${esc(c)}">${esc(c)}</span>`).join('');
  box.querySelectorAll('.cat-chip').forEach((el) => el.addEventListener('click', () => {
    box.querySelectorAll('.cat-chip').forEach((x) => x.classList.remove('active'));
    el.classList.add('active');
    fetchStarterKeywords(el.getAttribute('data-cat'));
  }));
})();
$('randomKwBtn').addEventListener('click', () => {
  $('catChips').querySelectorAll('.cat-chip').forEach((x) => x.classList.remove('active'));
  fetchStarterKeywords('');
});
async function fetchStarterKeywords(category) {
  const st = $('starterStatus');
  st.textContent = category ? `‘${category}’ 키워드 추천 중…` : '랜덤 키워드 추천 중…';
  $('keywordChips').innerHTML = '';
  try {
    const r = await fetch('/api/keywords', { method: 'POST', headers: aiHeaders(), body: JSON.stringify({ category }) });
    const d = await safeJson(r);
    if (d.error) { st.textContent = '⚠️ ' + d.error; return; }
    renderChips(d.keywords || []);
    st.textContent = (category ? `‘${category}’ ` : '랜덤 ') + `키워드 ${(d.keywords || []).length}개 추천됨 — 아래에서 클릭해 검색하세요`;
    $('keywordChips').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) { st.textContent = '⚠️ ' + e.message; }
}

// ---------------------------------------------------------------- 검색
let searchTimer = null, searchStart = 0, latestSearchMsg = '검색을 시작합니다…';
function renderSearchStatus() {
  const sec = Math.floor((Date.now() - searchStart) / 1000);
  $('status').textContent = `🔎 검색 중 (${sec}초) · ${latestSearchMsg}`;
}
function stopSearchTimer() { if (searchTimer) { clearInterval(searchTimer); searchTimer = null; } }

$('searchBtn').addEventListener('click', () => {
  const keyword = $('keyword').value.trim();
  if (!keyword) { $('status').textContent = '키워드를 입력해 주세요.'; return; }
  const minViews = $('minViews').value || 0, maxPosts = $('maxPosts').value || 5;
  $('searchBtn').disabled = true; $('results').innerHTML = ''; startPreview();
  latestSearchMsg = '페이지 여는 중…'; searchStart = Date.now();
  stopSearchTimer(); searchTimer = setInterval(renderSearchStatus, 1000); renderSearchStatus();
  const es = new EventSource('/api/search-stream?' + new URLSearchParams({ keyword, minViews, maxPosts, headless: 'true' }));
  es.addEventListener('status', (e) => { latestSearchMsg = JSON.parse(e.data); renderSearchStatus(); });
  es.addEventListener('result', (e) => render(JSON.parse(e.data)));
  es.addEventListener('done', (e) => {
    const sec = Math.floor((Date.now() - searchStart) / 1000);
    stopSearchTimer();
    $('status').textContent = `✅ 완료 · ${JSON.parse(e.data).count}개 글 (${sec}초 소요)`;
    es.close(); stopPreview(); $('searchBtn').disabled = false;
  });
  es.addEventListener('error', (e) => { let m = '검색 실패'; try { m = JSON.parse(e.data); } catch (_) {} stopSearchTimer(); $('status').textContent = '⚠️ ' + m; es.close(); stopPreview(); $('searchBtn').disabled = false; });
});

let lastItems = [];
const analyses = {};
function render(items) {
  lastItems = items; for (const k in analyses) delete analyses[k];
  const el = $('results');
  if (!items.length) { el.innerHTML = '<div class="empty">조건에 맞는 글이 없습니다.</div>'; return; }
  el.innerHTML = items.map((it, idx) => {
    const replies = (it.commentThreads || []).map((r) => `<div class="reply"><span class="ra">${esc(r.author)}</span>${esc(r.text)}</div>`).join('');
    return `<div class="card" data-idx="${idx}">
      <div class="author"><a href="${esc(it.url)}" target="_blank">${esc(it.author) || '작성자'}</a></div>
      <div class="body">${esc(it.text)}</div>
      <div class="metrics">
        <span class="views">조회수 <b>${num(it.views)}</b></span>
        <span>좋아요 <b>${num(it.likes)}</b></span>
        <span>답글 <b>${num(it.replies)}</b></span>
        <span>리포스트 <b>${num(it.reposts)}</b></span>
        <span>공유 <b>${num(it.shares)}</b></span>
      </div>
      ${replies ? `<div class="replies"><h4>연결된 스레드 · 댓글 (${it.commentThreads.length})</h4>${replies}</div>` : ''}
      <button class="analyze-btn" data-idx="${idx}">🔍 왜 터졌나 분석</button>
      <div class="analysis-slot"></div>
    </div>`;
  }).join('');
  el.querySelectorAll('.analyze-btn').forEach((btn) => btn.addEventListener('click', () => analyzeCard(btn)));
}

async function analyzeCard(btn) {
  const idx = +btn.getAttribute('data-idx'); const post = lastItems[idx]; const slot = btn.nextElementSibling;
  btn.disabled = true; btn.classList.add('loading'); btn.innerHTML = '<span class="spin"></span>분석 중…';
  try {
    const r = await fetch('/api/analyze', { method: 'POST', headers: aiHeaders(), body: JSON.stringify({ post }) });
    const d = await safeJson(r);
    if (d.error) { slot.innerHTML = `<div class="analysis">⚠️ ${esc(d.error)}</div>`; btn.disabled = false; btn.classList.remove('loading'); btn.textContent = '🔍 왜 터졌나 분석'; return; }
    analyses[idx] = d;
    slot.innerHTML = renderAnalysis(d) + `<button class="to-studio-btn" data-idx="${idx}">✍️ 이 프레임으로 스튜디오에서 글 생성 →</button>`;
    slot.querySelector('.to-studio-btn').addEventListener('click', () => toStudio(idx));
    btn.style.display = 'none';
  } catch (e) { slot.innerHTML = `<div class="analysis">⚠️ ${esc(e.message)}</div>`; btn.disabled = false; btn.classList.remove('loading'); btn.textContent = '🔍 왜 터졌나 분석'; }
}
function renderAnalysis(a) {
  const psy = (a.psychology || []).map((p) => `<li><span class="principle">${esc(p.principle)}</span> — ${esc(p.explanation)}</li>`).join('');
  const bench = (a.benchmark || []).map((b) => `<li>${esc(b)}</li>`).join('');
  const s = a.structure || {};
  return `<div class="analysis">
    <div class="blk"><h5>글 유형</h5><span class="tag">${esc(a.type || '-')}</span></div>
    <div class="blk"><h5>후킹 요소</h5>${esc(a.hook || '-')}</div>
    <div class="blk"><h5>심리학적 이유</h5><ul>${psy || '<li>-</li>'}</ul></div>
    <div class="blk"><h5>글 구조·형식</h5><div>형식: ${esc(s.format || '-')}</div><div>길이/호흡: ${esc(s.length || '-')}</div><div>톤: ${esc(s.tone || '-')}</div><div>흐름: ${esc(s.breakdown || '-')}</div></div>
    <div class="blk"><h5>벤치마킹 포인트</h5><ul>${bench || '<li>-</li>'}</ul></div>
    <div class="blk"><h5>총평</h5>${esc(a.summary || '-')}</div>
  </div>`;
}

// ---------------------------------------------------------------- 스튜디오
let craftFrame = null, craftOriginal = '';
function toStudio(idx) {
  craftFrame = analyses[idx] || null;
  craftOriginal = (lastItems[idx] || {}).text || '';
  // 스튜디오로 넘어가기 전에 멀티 스레드 여부를 먼저 물어봄 (제작에서 다시 생성하는 이중 작업 방지)
  const multi = confirm('멀티 스레드(댓글로 여러 개 이어지는 글)로 작성할까요?\n\n[확인] 멀티 스레드   /   [취소] 단일 글');
  $('craftMulti').checked = multi;
  $('craftFrameTag').hidden = false;
  $('craftFrameTag').textContent = '프레임 적용: ' + (craftFrame && craftFrame.type ? craftFrame.type : '분석 글') + (multi ? ' · 멀티' : ' · 단일');
  $('craftContent').value = '';
  $('craftPost').textContent = '';
  $('craftThreadExtra').innerHTML = '';
  $('craftFooterCard').hidden = true;
  showView('craft');
  // 아무것도 안 적어도 프레임+페르소나로 바로 자동 생성 (원하면 내용 적고 '다시 생성')
  runCraftGenerate();
}

$('craftGenBtn').addEventListener('click', runCraftGenerate);

async function runCraftGenerate() {
  const userContent = $('craftContent').value.trim();
  // 프레임(분석 글)이 있으면 아무것도 안 적어도 자동 생성 허용
  if (!userContent && !craftFrame) { $('craftGenNote').textContent = '전달할 내용을 넣거나, 분석에서 프레임을 가져와 주세요.'; return; }

  const btn = $('craftGenBtn'); btn.disabled = true; btn.textContent = '생성 중…';
  $('craftGenNote').textContent = '생성 중… (웹 검색 켜면 더 걸려요)';
  try {
    const body = { analysis: craftFrame, userContent, footer: $('footer').value.trim(), persona: $('persona').value.trim(), originalText: craftOriginal, multiThread: $('craftMulti').checked, useWeb: $('craftWeb').checked };
    const r = await fetch('/api/generate', { method: 'POST', headers: aiHeaders(), body: JSON.stringify(body) });
    const d = await safeJson(r);
    if (d.error) { $('craftGenNote').textContent = '⚠️ ' + d.error; }
    else {
      $('craftPost').textContent = d.post || '';
      renderThreadExtra(d.thread || []);
      if (d.footer) { $('craftFooterCard').hidden = false; $('craftFooter').textContent = d.footer; }
      updateFooterSeq();
      updateCounts();
      $('craftGenNote').textContent = d.appliedFrame ? ('적용 프레임: ' + d.appliedFrame) : '생성 완료';
    }
  } catch (e) { $('craftGenNote').textContent = '⚠️ ' + e.message; }
  btn.disabled = false; btn.textContent = '다시 생성';
}

// 이어지는 글(댓글) 카드 하나 생성 (번호 배지 + 삭제 버튼 + 편집영역)
function makeContinuation(text) {
  const div = document.createElement('div');
  div.className = 'thread-card cont';
  div.innerHTML = '<span class="seq-badge"></span><button class="tx-del" title="삭제" type="button">×</button><div class="tx-body thread-body" contenteditable="true"></div><span class="char-count"></span>';
  div.querySelector('.tx-body').textContent = text || '';
  div.querySelector('.tx-del').addEventListener('click', () => { div.remove(); renumberThread(); updateCounts(); });
  return div;
}

// 각 글 카드의 글자수 표시 (스레드 500자 제한, 초과 시 빨강)
const CHAR_LIMIT = 500;
function updateCounts() {
  document.querySelectorAll('#view-craft .thread-card').forEach((card) => {
    const body = card.querySelector('#craftPost, .tx-body, #craftFooter');
    const cc = card.querySelector('.char-count');
    if (!body || !cc) return;
    const n = (body.innerText || '').replace(/\n$/, '').length;
    cc.textContent = `${n}/${CHAR_LIMIT}` + (n > CHAR_LIMIT ? ` · ${n - CHAR_LIMIT}자 초과` : '');
    cc.classList.toggle('over', n > CHAR_LIMIT);
  });
}
// 편집(입력)할 때마다 글자수 갱신
$('view-craft').addEventListener('input', updateCounts);
// 생성 결과의 연결글들을 렌더
function renderThreadExtra(arr) {
  const box = $('craftThreadExtra');
  box.innerHTML = '';
  (arr || []).forEach((t) => box.appendChild(makeContinuation(t)));
  renumberThread();
  updateCounts();
}
// 이어지는 글/꼬리말 번호 다시 매김 (원글 1, 이어글 2·3·…, 꼬리말 = 마지막)
function renumberThread() {
  const cards = [...$('craftThreadExtra').querySelectorAll('.thread-card')];
  cards.forEach((c, i) => { const b = c.querySelector('.seq-badge'); if (b) b.textContent = String(i + 2); });
  const seq = $('craftFooterSeq'); if (seq) seq.textContent = String(1 + cards.length + 1);
}
const updateFooterSeq = renumberThread; // 이전 이름 호환

// "＋ 꼬리말(다음 댓글) 추가" → 누를 때마다 이어지는 글 카드를 계속 추가 (무한)
$('addReplyBtn').addEventListener('click', () => {
  $('craftMulti').checked = true; // 직접 추가 시 멀티 스레드 자동 체크
  const div = makeContinuation('');
  $('craftThreadExtra').appendChild(div);
  renumberThread();
  updateCounts();
  div.querySelector('.tx-body').focus();
});

// 본문 복사
$('copyPostBtn').addEventListener('click', () => {
  const { posts, footer } = collectCraft();
  if (!posts.length) { $('craftNote').textContent = '복사할 본문이 없습니다. 먼저 생성하세요.'; return; }
  const text = posts.join('\n\n') + (footer ? ('\n\n' + footer) : '');
  navigator.clipboard.writeText(text).then(() => {
    $('craftNote').textContent = '📋 복사됨 ✓ (본문 + 꼬리말)';
    setTimeout(() => { $('craftNote').textContent = ''; }, 2000);
  });
});

// 발행할 posts/footer 수집
function collectCraft() {
  const posts = [];
  const main = $('craftPost').innerText.trim();
  if (main) posts.push(main);
  $('craftThreadExtra').querySelectorAll('.tx-body').forEach((t) => { const v = t.innerText.trim(); if (v) posts.push(v); });
  // 꼬리말: 화면의 꼬리말 카드가 있으면 그 내용, 없으면 저장해둔 '기본 꼬리말'을 사용(항상 적용)
  const cardFooter = $('craftFooterCard').hidden ? '' : $('craftFooter').innerText.trim();
  const footer = cardFooter || $('footer').value.trim();
  return { posts, footer };
}
// 500자 초과한 글이 있으면 개수 반환 (발행/예약 전 가드)
function overLimitCount(posts, footer) {
  return [...posts, footer].filter((t) => t && t.length > 500).length;
}

// 임시저장 / 불러오기 (브라우저 localStorage)
$('draftSaveBtn').addEventListener('click', () => {
  const { posts, footer } = collectCraft();
  if (!posts.length && !$('craftContent').value.trim()) { $('craftNote').textContent = '저장할 내용이 없어요. 먼저 생성하거나 입력하세요.'; return; }
  const draft = {
    content: $('craftContent').value,
    post: $('craftPost').innerText, thread: posts.slice(1), footer,
    footerShown: !$('craftFooterCard').hidden, savedAt: Date.now(),
  };
  try { localStorage.setItem('craftDraft', JSON.stringify(draft)); $('craftNote').textContent = '💾 임시저장됨 (' + new Date().toLocaleTimeString('ko-KR') + ')'; }
  catch (e) { $('craftNote').textContent = '⚠️ 저장 실패: ' + e.message; }
});
$('draftLoadBtn').addEventListener('click', () => {
  let d; try { d = JSON.parse(localStorage.getItem('craftDraft') || 'null'); } catch (e) { d = null; }
  if (!d) { $('craftNote').textContent = '임시저장된 글이 없어요.'; return; }
  $('craftContent').value = d.content || '';
  $('craftPost').textContent = d.post || '';
  renderThreadExtra(d.thread || []);
  if (d.footerShown && d.footer) { $('craftFooterCard').hidden = false; $('craftFooter').textContent = d.footer; }
  else { $('craftFooterCard').hidden = true; }
  updateFooterSeq();
  updateCounts();
  $('craftNote').textContent = '📂 임시저장 글을 불러왔어요 (' + new Date(d.savedAt).toLocaleString('ko-KR') + ')';
});

// 지금 발행
$('publishNowBtn').addEventListener('click', () => {
  const { posts, footer } = collectCraft();
  if (!posts.length) { $('craftNote').textContent = '발행할 본문이 없습니다.'; return; }
  const over = overLimitCount(posts, footer);
  if (over) { $('craftNote').textContent = `⚠️ 500자를 넘는 글이 ${over}개 있어요. 빨간 글자수 부분을 500자 이내로 줄여야 게시돼요.`; return; }
  const preview = posts.join('\n---\n') + (footer ? `\n\n[꼬리말] ${footer}` : '');
  if (!confirm('아래 내용을 실제 스레드에 발행합니다.\n\n' + preview + '\n\n계속할까요?')) return;
  const cnt = posts.length + (footer ? 1 : 0);
  $('publishNowBtn').disabled = true; $('publishNowBtn').textContent = '⏳ 게시 중…';
  $('craftNote').className = 'gen-note'; $('craftNote').textContent = '발행 준비 중…'; startPreview();
  const es = new EventSource('/api/publish-stream?' + new URLSearchParams({ posts: JSON.stringify(posts), footer, dryRun: 'false' }));
  es.addEventListener('status', (e) => { $('craftNote').textContent = JSON.parse(e.data); });
  es.addEventListener('done', () => {
    // done은 원글+꼬리글 체인이 실제로 다 전송된 뒤에만 옴 (백그라운드 전송 대기 포함)
    $('craftNote').className = 'gen-note success';
    $('craftNote').textContent = cnt > 1 ? `🎉 게시 완료! 원글 + 꼬리글 ${cnt - 1}개가 스레드에 연결 발행됐어요.` : '🎉 게시 완료! 스레드에 발행됐어요.';
    es.close(); stopPreview(); $('publishNowBtn').disabled = false; $('publishNowBtn').textContent = '🚀 지금 발행';
  });
  es.addEventListener('error', (e) => { let m = '발행 실패'; try { m = JSON.parse(e.data); } catch (_) {} $('craftNote').className = 'gen-note fail'; $('craftNote').textContent = '⚠️ ' + m; es.close(); stopPreview(); $('publishNowBtn').disabled = false; $('publishNowBtn').textContent = '🚀 지금 발행'; });
});

// 예약 등록
$('scheduleToggle').addEventListener('click', () => { const s = $('scheduleInline'); s.hidden = !s.hidden; });
$('scheduleSave').addEventListener('click', async () => {
  const { posts, footer } = collectCraft();
  if (!posts.length) { $('craftNote').textContent = '예약할 본문이 없습니다.'; return; }
  const over = overLimitCount(posts, footer);
  if (over) { $('craftNote').textContent = `⚠️ 500자를 넘는 글이 ${over}개 있어요. 줄인 뒤 예약해 주세요.`; return; }
  const when = $('scheduleWhen').value;
  if (!when) { $('craftNote').textContent = '예약 시각을 선택해 주세요.'; return; }
  try {
    const r = await fetch('/api/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ posts, footer, multiThread: $('craftMulti').checked, when: new Date(when).toISOString() }) });
    const d = await safeJson(r);
    if (d.error) $('craftNote').textContent = '⚠️ ' + d.error;
    else { $('craftNote').textContent = '🕒 예약 등록됨 · 캘린더에서 확인하세요'; $('scheduleInline').hidden = true; }
  } catch (e) { $('craftNote').textContent = '⚠️ ' + e.message; }
});

// ---------------------------------------------------------------- 캘린더(예약 목록)
let schedules = [];
function toLocalInput(iso) { const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }

async function loadSchedules() {
  const el = $('scheduleList');
  try {
    const r = await fetch('/api/schedules'); schedules = await safeJson(r);
    if (!Array.isArray(schedules) || !schedules.length) { el.innerHTML = '<div class="empty">예약된 글이 없습니다.</div>'; return; }
    el.innerHTML = schedules.map((s) => {
      const when = new Date(s.when).toLocaleString('ko-KR');
      const preview = (s.posts || []).join(' / ').slice(0, 80);
      const stTxt = { pending: '대기', publishing: '발행 중', done: '완료', error: '실패' }[s.status] || s.status;
      const editable = s.status === 'pending' || s.status === 'error';
      return `<div class="sch-item" data-id="${s.id}">
        <div class="sch-main"><div class="when">${esc(when)}</div><div class="txt">${esc(preview)}</div></div>
        <div class="sch-side"><span class="st ${s.status}">${stTxt}</span>
          <div class="sch-btns">${editable ? `<button class="sch-edit" data-id="${s.id}">수정</button>` : ''}<button class="sch-del" data-id="${s.id}">삭제</button></div>
        </div>
      </div>`;
    }).join('');
    el.querySelectorAll('.sch-del').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('이 예약을 삭제할까요?')) return;
      await fetch('/api/schedule/' + b.getAttribute('data-id'), { method: 'DELETE' }); loadSchedules();
    }));
    el.querySelectorAll('.sch-edit').forEach((b) => b.addEventListener('click', () => openSchEdit(b.getAttribute('data-id'))));
  } catch (e) { el.innerHTML = '<div class="empty">목록을 불러오지 못했습니다.</div>'; }
}

function openSchEdit(id) {
  const s = schedules.find((x) => x.id === id); if (!s) return;
  const item = document.querySelector(`.sch-item[data-id="${id}"]`);
  const content = (s.posts || []).join('\n===\n');
  item.innerHTML = `<div class="sch-edit-form">
    <label>📅 발행 시각</label>
    <input type="datetime-local" class="e-when" value="${toLocalInput(s.when)}" />
    <label>📝 내용 <span class="muted-inline">(글이 여러 개면 <code>===</code> 만 있는 줄로 구분)</span></label>
    <textarea class="e-posts" rows="6">${esc(content)}</textarea>
    <label>🔗 꼬리말(첫 댓글)</label>
    <textarea class="e-footer" rows="3">${esc(s.footer || '')}</textarea>
    <div class="sch-edit-actions"><button class="e-save primary-btn small">저장</button><button class="e-cancel ghost-btn">취소</button></div>
    <div class="e-note gen-note"></div>
  </div>`;
  item.querySelector('.e-cancel').onclick = () => loadSchedules();
  item.querySelector('.e-save').onclick = async () => {
    const when = item.querySelector('.e-when').value;
    const posts = item.querySelector('.e-posts').value.split(/\n\s*===\s*\n/).map((t) => t.trim()).filter(Boolean);
    const footer = item.querySelector('.e-footer').value;
    if (!when || !posts.length) { item.querySelector('.e-note').textContent = '시각과 내용을 모두 입력해 주세요.'; return; }
    try {
      const r = await fetch('/api/schedule/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ when: new Date(when).toISOString(), posts, footer }) });
      const d = await safeJson(r);
      if (d.error) { item.querySelector('.e-note').textContent = '⚠️ ' + d.error; return; }
      loadSchedules();
    } catch (e) { item.querySelector('.e-note').textContent = '⚠️ ' + e.message; }
  };
}

// ---------------------------------------------------------------- 주제 추천
function loadTopicsStore() { try { return JSON.parse(localStorage.getItem('topics') || '[]'); } catch (e) { return []; } }
function saveTopicsStore(list) { try { localStorage.setItem('topics', JSON.stringify(list)); } catch (e) {} }

function renderTopics() {
  const p = ($('persona').value || '').trim();
  $('topicsBrand').textContent = p ? (p.length > 34 ? p.slice(0, 34) + '…' : p) : '페르소나 미설정';
  const list = loadTopicsStore();
  $('topicsCount').textContent = list.length;
  const el = $('topicsList');
  if (!list.length) { el.innerHTML = '<div class="empty">아직 추천된 주제가 없어요. “AI에게 주제 추천 받기”를 눌러보세요.</div>'; return; }
  el.innerHTML = list.map((t, i) => `
    <div class="topic-card" data-id="${t.id}">
      <div class="topic-top">
        <span class="topic-num">${i + 1}</span>
        <span class="topic-cat">${esc(t.cat || '카테고리 없음')}</span>
        <button class="topic-del" data-id="${t.id}" title="삭제">🗑️</button>
      </div>
      <div class="topic-title">${esc(t.title)}</div>
      <div class="topic-desc">${esc(t.description || '')}</div>
      <div class="topic-foot">
        <span class="topic-tag">AI 추천 · ${esc(t.tag || '')}</span>
        <button class="topic-make" data-id="${t.id}">이 주제로 콘텐츠 만들기 ✏️</button>
      </div>
    </div>`).join('');
  el.querySelectorAll('.topic-del').forEach((b) => b.addEventListener('click', () => {
    saveTopicsStore(loadTopicsStore().filter((x) => x.id !== b.getAttribute('data-id'))); renderTopics();
  }));
  el.querySelectorAll('.topic-make').forEach((b) => b.addEventListener('click', () => {
    const t = loadTopicsStore().find((x) => x.id === b.getAttribute('data-id'));
    if (!t) return;
    craftFrame = null; craftOriginal = '';
    $('craftFrameTag').hidden = false; $('craftFrameTag').textContent = '주제: ' + (t.title.length > 18 ? t.title.slice(0, 18) + '…' : t.title);
    $('craftContent').value = t.title + (t.description ? ('\n\n(방향: ' + t.description + ')') : '');
    $('craftPost').textContent = ''; $('craftThreadExtra').innerHTML = '';
    showView('craft'); $('craftContent').focus();
  }));
}

$('topicsGenBtn').addEventListener('click', async () => {
  const persona = $('persona').value.trim();
  if (!persona) { $('topicsStatus').textContent = '먼저 분석 탭에서 페르소나를 입력해 주세요.'; return; }
  const btn = $('topicsGenBtn'); btn.disabled = true; btn.textContent = '추천 중…';
  $('topicsStatus').textContent = 'AI가 주제를 추천하는 중…';
  try {
    const r = await fetch('/api/topics', { method: 'POST', headers: aiHeaders(), body: JSON.stringify({ persona }) });
    const d = await safeJson(r);
    if (d.error) { $('topicsStatus').textContent = '⚠️ ' + d.error; }
    else {
      const store = loadTopicsStore();
      (d.topics || []).forEach((t) => store.push({ id: 'tp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), title: t.title, description: t.description, tag: t.tag, cat: '카테고리 없음' }));
      saveTopicsStore(store); $('topicsStatus').textContent = `✅ ${(d.topics || []).length}개 주제 추가됨`; renderTopics();
    }
  } catch (e) { $('topicsStatus').textContent = '⚠️ ' + e.message; }
  btn.disabled = false; btn.textContent = '✨ AI에게 주제 추천 받기';
});

$('topicsAddBtn').addEventListener('click', () => {
  const title = prompt('직접 추가할 주제 제목을 입력하세요');
  if (!title || !title.trim()) return;
  const store = loadTopicsStore();
  store.push({ id: 'tp_' + Date.now(), title: title.trim(), description: '', tag: '직접 추가', cat: '카테고리 없음' });
  saveTopicsStore(store); renderTopics();
});

refreshStatus();

// ---------------------------------------------------------------- 시작 가이드: 예시 문장 복사
document.querySelectorAll('.copy-prompt').forEach((b) => b.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(b.previousElementSibling.textContent); b.textContent = '복사됨'; }
  catch (e) { b.textContent = '직접 선택해 주세요'; }
  setTimeout(() => { b.textContent = '복사'; }, 1800);
}));

// ---------------------------------------------------------------- 시작 가이드: 내 페르소나 만들기 (이 브라우저에만 저장)
(() => {
  const F = [['pfWho', '나는'], ['pfReader', '읽을 사람'], ['pfTopic', '주로 하는 이야기'], ['pfTone', '말투'],
    ['pfFacts', '써도 되는 실제 경험'], ['pfFooter', '꼬리말'], ['pfAvoid', '쓰지 않을 것']];
  const KEY = 'threadsPersona';
  const val = (id) => $(id).value.trim();
  const build = () => {
    const rows = F.filter(([id]) => val(id)).map(([id, l]) => `- ${l}: ${val(id)}`);
    return `[내 스레드 페르소나]\n${rows.join('\n')}\n\n앞으로 이 대화에서 스레드 글을 쓸 때 이 내용을 기준으로 해줘. 여기에 없는 경험이나 숫자는 지어내지 말고, 필요하면 나에게 물어봐.`;
  };
  const render = () => { $('pfOut').value = build(); };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    F.forEach(([id]) => { if (saved[id]) $(id).value = saved[id]; });
  } catch (e) {}
  render();
  $('pform').addEventListener('input', () => {
    render(); $('pfNote').textContent = '';
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(F.map(([id]) => [id, $(id).value])))); } catch (e) {}
  });
  $('pfCopy').addEventListener('click', async () => {
    const miss = ['pfWho', 'pfReader', 'pfTopic'].find((id) => !val(id));
    if (miss) { $('pfNote').textContent = '필수 칸 3개를 먼저 채워주세요.'; $(miss).focus(); return; }
    try { await navigator.clipboard.writeText($('pfOut').value); $('pfNote').textContent = '복사했어요. Claude 새 대화에 붙여넣으세요.'; }
    catch (e) { $('pfOut').select(); $('pfNote').textContent = '자동 복사가 안 돼요. 선택된 글을 직접 복사해주세요.'; }
  });
})();
