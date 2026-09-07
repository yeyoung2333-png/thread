// crawler.js
// Threads 크롤러 (Playwright 기반)
// -----------------------------------------------------------------------------
// DOM 셀렉터/정규식은 Threads UI 변경에 따라 조정이 필요할 수 있어 이 상단 블록에
// 모아 두었습니다. 화면이 바뀌어 값이 안 잡히면 여기만 손보면 됩니다.
// -----------------------------------------------------------------------------

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SESSION_PATH = path.join(__dirname, 'session.json');
const BASE = 'https://www.threads.com';

// 로그인 완료를 판정하는 쿠키 이름 (인스타그램 인증 세션)
const AUTH_COOKIE = 'sessionid';

// 공용 브라우저 실행.
// 일부 Windows 환경에서 Playwright 번들 chrome.exe가 VC++ 런타임(side-by-side)
// 문제로 실행되지 않으므로, 시스템에 설치된 Edge(msedge)를 우선 사용하고
// 실패하면 번들 Chromium으로 폴백한다.
async function launchBrowser(headless) {
  const base = {
    headless,
    args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
  };
  try {
    return await chromium.launch({ ...base, channel: 'msedge' });
  } catch (e) {
    console.log('[launch] msedge 실패, 번들 Chromium으로 폴백:', e.message.split('\n')[0]);
    return await chromium.launch(base);
  }
}

const CONTEXT_OPTS = {
  viewport: { width: 1280, height: 900 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  locale: 'ko-KR',
};

// -----------------------------------------------------------------------------
// 유틸
// -----------------------------------------------------------------------------

function hasSession() {
  return fs.existsSync(SESSION_PATH);
}

// "1.2만", "1.2K", "3,456", "2.3M" 등 → 정수
function parseCount(raw) {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/,/g, '').replace(/\s/g, '');
  if (!s) return null;
  const m = s.match(/([\d.]+)\s*(만|천|억|K|k|M|m|B|b)?/);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (isNaN(n)) return null;
  const unit = m[2];
  const mult = {
    천: 1e3, 만: 1e4, 억: 1e8,
    K: 1e3, k: 1e3, M: 1e6, m: 1e6, B: 1e9, b: 1e9,
  };
  if (unit && mult[unit]) n *= mult[unit];
  return Math.round(n);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 페이지를 주기적으로 캡처해 onFrame(jpegBuffer)으로 전달. 정지 함수를 반환.
function startFrames(page, onFrame, intervalMs = 600) {
  if (!onFrame) return () => {};
  let stopped = false;
  (async function loop() {
    while (!stopped) {
      try {
        if (!page.isClosed()) {
          const buf = await page.screenshot({ type: 'jpeg', quality: 45 });
          if (!stopped) onFrame(buf);
        }
      } catch (e) { /* 내비게이션 중 캡처 실패는 무시 */ }
      await sleep(intervalMs);
    }
  })();
  return () => { stopped = true; };
}

// -----------------------------------------------------------------------------
// 로그인 세션 저장
// -----------------------------------------------------------------------------
// headed 브라우저로 로그인 창을 띄우고, 사용자가 로그인하면 sessionid 쿠키를
// 감지해 storageState 를 session.json 으로 저장한다.
async function saveLoginSession({ onStatus, onFrame } = {}) {
  const say = (m) => { if (onStatus) onStatus(m); console.log('[login]', m); };

  const browser = await launchBrowser(false);
  const context = await browser.newContext(CONTEXT_OPTS);
  const page = await context.newPage();
  const stopFrames = startFrames(page, onFrame);

  say('로그인 창을 여는 중...');
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  say('열린 창에서 스레드에 로그인해 주세요. (최대 5분 대기)');

  const deadline = Date.now() + 5 * 60 * 1000;
  let loggedIn = false;
  while (Date.now() < deadline) {
    if (page.isClosed()) break;
    const cookies = await context.cookies();
    const auth = cookies.find((c) => c.name === AUTH_COOKIE && c.value);
    if (auth) { loggedIn = true; break; }
    await sleep(2000);
  }

  if (!loggedIn) {
    stopFrames();
    await browser.close();
    throw new Error('로그인이 감지되지 않았습니다. 다시 시도해 주세요.');
  }

  // 게시(쓰기) 권한까지 확립됐는지 threads.com 홈에서 확인.
  // 인스타 로그인만으론 "게시물을 올리려면 가입하세요"가 떠서 발행이 안 되므로,
  // 작성창에 입력 가능한(게시 가능) 상태가 될 때까지 대기.
  say('스레드 게시 권한 확인 중... (열린 창에서 로그인을 끝까지 완료해 주세요)');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await sleep(3000);

  const postDeadline = Date.now() + 3 * 60 * 1000;
  let canPost = false;
  while (Date.now() < postDeadline) {
    if (page.isClosed()) break;
    // 가입/로그인 유도 대문이 없으면 게시 가능 상태로 간주
    const blocked = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="dialog"]'))
        .some((d) => /가입하세요|소통해보세요|로그인/.test(d.innerText || ''))
    ).catch(() => true);
    if (!blocked) { canPost = true; break; }
    say('스레드 로그인(게시 권한) 대기 중... 창에서 "Instagram으로 계속하기"까지 완료해 주세요.');
    await sleep(3000);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(2000);
  }

  // 연동된 계정 핸들(@아이디) 추출 (프로필 링크에서)
  let handle = null;
  try {
    handle = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href^="/@"]'));
      for (const a of links) {
        const m = (a.getAttribute('href') || '').match(/^\/(@[^/]+)/);
        if (m) return m[1];
      }
      return null;
    });
  } catch (e) {}

  await context.storageState({ path: SESSION_PATH });
  if (canPost) say(`✅ 로그인 세션 저장 완료 (게시 권한 확인됨)${handle ? ' · ' + handle : ''}.`);
  else say('⚠️ 세션은 저장했지만 게시 권한 확인에 실패했습니다. 크롤링은 가능하나 발행은 안 될 수 있어요.');
  await sleep(800);
  stopFrames();
  await browser.close();
  return { ok: true, canPost, handle };
}

// 연동 해제: 저장된 세션 삭제
function clearSession() {
  try { if (fs.existsSync(SESSION_PATH)) fs.unlinkSync(SESSION_PATH); } catch (e) {}
  return true;
}

// -----------------------------------------------------------------------------
// 검색 페이지에서 게시물 permalink 수집
// -----------------------------------------------------------------------------
async function collectPostLinks(page, { maxPosts, scrolls, onStatus }) {
  const say = (m) => { if (onStatus) onStatus(m); };
  const seen = new Set();

  for (let i = 0; i < scrolls; i++) {
    const links = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('a[href*="/post/"]').forEach((a) => {
        try {
          const u = new URL(a.href);
          // /@user/post/CODE 형태만
          if (/\/post\/[^/]+/.test(u.pathname)) out.push(u.origin + u.pathname);
        } catch (e) {}
      });
      return out;
    });
    links.forEach((l) => seen.add(l));
    say(`스크롤 ${i + 1}/${scrolls} · 수집된 글 ${seen.size}개`);
    if (seen.size >= maxPosts) break;
    await page.mouse.wheel(0, 2200);
    await sleep(1500);
  }
  return Array.from(seen).slice(0, maxPosts);
}

// -----------------------------------------------------------------------------
// 개별 게시물 페이지에서 본문/지표/댓글 추출
// -----------------------------------------------------------------------------
async function extractPost(page, url, { maxReplies }) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await sleep(1800);

  const data = await page.evaluate((maxReplies) => {
    const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();

    // 게시물 컨테이너(article) 목록. 첫 번째가 원글, 이후가 연결된 답글.
    const articles = Array.from(document.querySelectorAll('div[data-pressable-container="true"]'));

    // fallback: article 태그
    const nodes = articles.length ? articles : Array.from(document.querySelectorAll('article'));

    function parseArticle(el) {
      const rawText = clean(el.innerText);
      // 작성자: 프로필 링크(/@user)의 첫 텍스트
      let author = '';
      const authorLink = el.querySelector('a[href^="/@"]');
      if (authorLink) author = clean(authorLink.textContent);

      // permalink
      let permalink = '';
      const pl = el.querySelector('a[href*="/post/"]');
      if (pl) permalink = pl.href;

      // 지표: 액션바 버튼(div[role=button]) 안의 svg[aria-label] + 버튼 텍스트(라벨+숫자)
      // 예: 버튼 텍스트 "좋아요3" → 라벨 "좋아요" 제거 → "3"
      const metrics = { likes: null, replies: null, reposts: null, shares: null };
      el.querySelectorAll('div[role="button"], a[role="link"], a[role="button"]').forEach((b) => {
        const svg = b.querySelector('svg[aria-label]');
        if (!svg) return;
        const label = svg.getAttribute('aria-label') || '';
        const numText = clean(b.textContent.replace(label, ''));
        let key = null;
        if (label.includes('좋아요') || /like/i.test(label)) key = 'likes';
        else if (label.includes('댓글') || label.includes('답글') || /comment|repl/i.test(label)) key = 'replies';
        else if (label.includes('리포스트') || /repost/i.test(label)) key = 'reposts';
        else if (label.includes('공유') || /share|send/i.test(label)) key = 'shares';
        if (key && metrics[key] === null) metrics[key] = numText || '0';
      });

      // 조회수: "251회" / "1.2만회" 패턴 (뒤에 한글이 오면 '~회의' 같은 단어이므로 제외)
      let viewsRaw = null;
      const vm = rawText.match(/([\d][\d.,]*\s*[만천억]?)\s*회(?![가-힣])/);
      if (vm) viewsRaw = vm[1];

      // 본문: 액션바 라벨/조회수/작성자 헤더/끝의 지표 숫자 제거
      let body = el.innerText;
      body = body.replace(/좋아요[\s\S]{0,60}?공유하기/g, ''); // 액션 라벨 묶음
      body = body.replace(/[\d][\d.,]*\s*[만천억]?\s*회(?![가-힣])/g, ''); // 조회수
      body = body.replace(/\s*번역\s*보기\s*/g, ' ');
      // 끝에 남는 지표 숫자 묶음(예: "32 16") 제거
      body = body.replace(/(?:\s+[\d][\d.,]*\s*[만천억]?){1,4}\s*$/g, '');
      body = clean(body);

      return { author, text: body, permalink, metrics, viewsRaw };
    }

    const main = nodes.length ? parseArticle(nodes[0]) : null;
    // 조회수는 보통 메인 글 상단 메타(컨테이너 밖)에 "N회"로 표시됨 → 페이지 첫 매치를 보강
    if (main && !main.viewsRaw) {
      const pv = document.body.innerText.match(/([\d][\d.,]*\s*[만천억]?)\s*회(?![가-힣])/);
      if (pv) main.viewsRaw = pv[1];
    }
    const replies = [];
    for (let i = 1; i < nodes.length && replies.length < maxReplies; i++) {
      const r = parseArticle(nodes[i]);
      if (r && r.text) replies.push({ author: r.author, text: r.text, permalink: r.permalink });
    }
    return { main, replies };
  }, maxReplies);

  return data;
}

// -----------------------------------------------------------------------------
// 메인: 키워드 검색 → 수집 → 추출 → 필터
// -----------------------------------------------------------------------------
async function searchKeyword({
  keyword,
  minViews = 0,
  maxPosts = 20,
  maxReplies = 10,
  scrolls = 8,
  headless = true,
  onStatus,
  onFrame,
} = {}) {
  const say = (m) => { if (onStatus) onStatus(m); console.log('[search]', m); };

  if (!hasSession()) {
    throw new Error('저장된 로그인 세션이 없습니다. 먼저 "로그인 세션 저장"을 눌러 주세요.');
  }

  const browser = await launchBrowser(headless);
  const context = await browser.newContext({ ...CONTEXT_OPTS, storageState: SESSION_PATH });
  const page = await context.newPage();
  const stopFrames = startFrames(page, onFrame);

  const results = [];
  try {
    const searchUrl = `${BASE}/search?q=${encodeURIComponent(keyword)}&serp_type=default`;
    say(`검색 페이지 이동: ${keyword}`);
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await sleep(2500);

    const links = await collectPostLinks(page, { maxPosts, scrolls, onStatus });
    say(`총 ${links.length}개 글 상세 수집 시작`);

    for (let i = 0; i < links.length; i++) {
      const url = links[i];
      say(`(${i + 1}/${links.length}) 상세 분석 중...`);
      try {
        const { main, replies } = await extractPost(page, url, { maxReplies });
        if (!main) continue;
        const m = main.metrics || {};
        const views = parseCount(main.viewsRaw);

        const item = {
          url,
          author: main.author,
          text: main.text,
          views,
          likes: parseCount(m.likes),
          replies: parseCount(m.replies),
          reposts: parseCount(m.reposts),
          shares: parseCount(m.shares),
          commentThreads: replies,
          _debug: { viewsRaw: main.viewsRaw },
        };

        // 최소 조회수 필터 (views 를 못 읽은 글은 minViews=0 일 때만 포함)
        if (minViews > 0) {
          if (views == null || views < minViews) continue;
        }
        results.push(item);
      } catch (e) {
        say(`상세 수집 실패: ${url} (${e.message})`);
      }
    }
  } finally {
    stopFrames();
    await browser.close();
  }

  // 조회수 내림차순 정렬(값 없는 건 뒤로)
  results.sort((a, b) => (b.views || 0) - (a.views || 0));
  say(`완료: ${results.length}개 글`);
  return results;
}

module.exports = { saveLoginSession, searchKeyword, hasSession, clearSession, parseCount, SESSION_PATH };
