// publisher.js
// 저장된 로그인 세션으로 Threads에 글 발행 (Playwright)
// ---------------------------------------------------------------------------
// Threads 작성 UI 셀렉터는 변경될 수 있어 이 블록에 모아둠. 발행이 안 되면 여기 조정.
// ---------------------------------------------------------------------------
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SESSION_PATH = path.join(__dirname, 'session.json');
const BASE = 'https://www.threads.com';

const CONTEXT_OPTS = {
  viewport: { width: 1280, height: 900 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  locale: 'ko-KR',
};

// 작성 UI에서 시도할 셀렉터 후보들 (텍스트/aria 기반, 위에서부터 시도)
const SEL = {
  // 새 스레드 작성 버튼 / 진입점 (svg 자체가 아니라 클릭 가능한 부모를 겨냥)
  composeTriggers: [
    'div[role="button"]:has(svg[aria-label="만들기"])',
    'a[role="link"]:has(svg[aria-label="만들기"])',
    'div[role="button"]:has(svg[aria-label="새로운 스레드 게시물 만들기"])',
    'text=무슨 생각을 하고 계신가요?',
    'text=새로운 스레드',
  ],
  // 로그인/계속 유도 모달 닫기 버튼
  modalClose: ['div[role="dialog"] svg[aria-label="닫기"]', 'svg[aria-label="닫기"]', 'svg[aria-label="Close"]', 'div[aria-label="닫기"]'],
  // 본문 입력 editable
  editors: [
    'div[contenteditable="true"]',
    'textarea',
    'p[data-lexical-text="true"]',
  ],
  // "스레드에 추가"(멀티 스레드 연결)
  addToThread: ['text=스레드에 추가', 'div[aria-label="추가"]', 'text=Add to thread'],
  // 최종 게시 버튼
  postButtons: ['div[role="button"]:has-text("게시")', 'text=게시', 'div[role="button"]:has-text("Post")'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchBrowser(headless) {
  const base = { headless, args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'] };
  try { return await chromium.launch({ ...base, channel: 'msedge' }); }
  catch (e) { return await chromium.launch(base); }
}

function hasSession() { return fs.existsSync(SESSION_PATH); }

function startFrames(page, onFrame, intervalMs = 600) {
  if (!onFrame) return () => {};
  let stopped = false;
  (async function loop() {
    while (!stopped) {
      try { if (!page.isClosed()) onFrame(await page.screenshot({ type: 'jpeg', quality: 45 })); }
      catch (e) {}
      await sleep(intervalMs);
    }
  })();
  return () => { stopped = true; };
}

// 로그인/계속 유도 모달 닫기 (DOM 클릭으로 오버레이 가로챔 우회)
async function dismissModal(page) {
  await page.evaluate(() => {
    const svg = document.querySelector('svg[aria-label="닫기"], svg[aria-label="Close"]');
    if (svg) { const b = svg.closest('[role="button"], button, a') || svg.parentElement; if (b) b.click(); }
  }).catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(500);
}

// 마지막(=현재) contenteditable 에디터에 포커스 후 입력
async function typeIntoLastEditor(page, text) {
  await page.evaluate(() => {
    const eds = document.querySelectorAll('div[contenteditable="true"]');
    const ed = eds[eds.length - 1];
    if (ed) ed.focus();
  });
  await sleep(200);
  await page.keyboard.type(text, { delay: 8 });
}

// "스레드에 추가" 버튼을 DOM 클릭 (span이 아니라 role=button 조상을 누름)
async function clickAddToThread(page) {
  return page.evaluate(() => {
    const el = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && /스레드에 추가/.test(e.textContent || ''));
    if (!el) return false;
    const btn = el.closest('[role="button"], button');
    if (!btn) return false;
    btn.click();
    return true;
  });
}

// "게시" 버튼을 DOM 클릭 (보이는 것 중 마지막 = 작성창의 게시)
async function clickPost(page) {
  return page.evaluate(() => {
    const leafs = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.textContent || '').trim() === '게시');
    const btns = leafs.map((e) => e.closest('[role="button"], button')).filter(Boolean).filter((b) => b.offsetParent !== null);
    const btn = btns[btns.length - 1];
    if (!btn) return false;
    btn.click();
    return true;
  });
}

// 정확히 일치하는 텍스트의 버튼을 DOM 클릭
async function clickTextButton(page, text) {
  return page.evaluate((t) => {
    const leafs = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.textContent || '').trim() === t);
    const btns = leafs.map((e) => e.closest('[role="button"], button')).filter(Boolean).filter((b) => b.offsetParent !== null);
    const btn = btns[btns.length - 1]; if (!btn) return false; btn.click(); return true;
  }, text);
}

// 내 핸들(@아이디) 얻기 (프로필 링크에서)
async function getMyHandle(page) {
  return page.evaluate(() => {
    const h = [...document.querySelectorAll('a[href^="/@"]')].map((a) => a.getAttribute('href')).find((x) => /^\/@[^/]+$/.test(x));
    return h ? h.slice(1) : null;
  });
}

// 특정 글 페이지에서 답글(첫 댓글) 작성
async function postReply(page, text) {
  let focused = await page.evaluate(() => {
    const ed = [...document.querySelectorAll('div[contenteditable="true"]')].find((e) => /답글/.test(e.getAttribute('aria-placeholder') || ''));
    if (ed) { ed.focus(); return true; }
    return false;
  });
  if (!focused) {
    await page.evaluate(() => { const el = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && /답글 남기기|답글하기/.test(e.textContent || '')); if (el) { const b = el.closest('[role="button"], button, a'); if (b) b.click(); } });
    await sleep(1500);
    focused = await page.evaluate(() => { const ed = document.querySelector('div[contenteditable="true"]'); if (ed) { ed.focus(); return true; } return false; });
  }
  if (!focused) return false;
  await page.keyboard.type(text, { delay: 8 });
  await sleep(900);
  let sub = await clickPost(page);
  if (!sub) sub = await clickTextButton(page, '답글');
  // 제출 확인: 답글창이 비면 성공
  for (let i = 0; i < 12; i++) {
    await sleep(500);
    const empty = await page.evaluate(() => { const ed = document.querySelector('div[contenteditable="true"]'); return ed ? (ed.innerText || '').trim().length < 5 : true; }).catch(() => false);
    if (empty) return true;
  }
  return false;
}

// 방금 올린 내 글에 첫 댓글(꼬리말) 달기. 고정글 오인을 피하려 본문 스니펫으로 확인.
async function addFirstComment(page, text, mainSnippet) {
  const handle = await getMyHandle(page);
  if (!handle) return false;
  await page.goto(`${BASE}/${handle}`, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const links = await page.evaluate((h) => {
    const set = [];
    [...document.querySelectorAll('a[href*="/post/"]')].forEach((a) => {
      const rel = a.getAttribute('href') || '';
      if (rel.startsWith(`/${h}/post/`) && !set.includes(rel)) set.push(rel);
    });
    return set.slice(0, 4);
  }, handle);
  const snip = (mainSnippet || '').slice(0, 12);
  for (const rel of links) {
    await page.goto(BASE + rel, { waitUntil: 'domcontentloaded' });
    await sleep(3000);
    if (snip) {
      const match = await page.evaluate((s) => (document.body.innerText || '').includes(s), snip).catch(() => false);
      if (!match) continue; // 방금 올린 글이 아니면(고정글 등) 다음 후보로
    }
    return await postReply(page, text);
  }
  return false;
}

// 작성 버튼을 DOM 클릭으로 연다 (포인터 가로챔 무시)
async function openComposer(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('svg[aria-label="만들기"], svg[aria-label="새로운 스레드 게시물 만들기"]');
    if (!svg) return false;
    const btn = svg.closest('[role="button"], a, button');
    if (!btn) return false;
    btn.click();
    return true;
  });
}

// 후보 셀렉터를 순서대로 시도해 첫 번째로 보이는 것 반환
async function firstVisible(page, selectors, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const sel of selectors) {
      try {
        const loc = page.locator(sel).first();
        if (await loc.isVisible({ timeout: 300 }).catch(() => false)) return loc;
      } catch (e) {}
    }
    await sleep(300);
  }
  return null;
}

/**
 * Threads에 스레드 발행
 * @param {string[]} posts  본문 + 연결 스레드(댓글로 이어지는 글)들. posts[0]가 원글.
 * @param {string}   footer 꼬리말(있으면 마지막 연결 글로 추가)
 * @param {boolean}  dryRun 실제 '게시'는 누르지 않고 작성까지만 (테스트용)
 */
async function publishThread({ posts = [], footer = '', dryRun = false, headless = false, onStatus, onFrame } = {}) {
  const say = (m) => { if (onStatus) onStatus(m); console.log('[publish]', m); };
  if (!hasSession()) throw new Error('로그인 세션이 없습니다. 먼저 로그인해 주세요.');

  // 원글 + 꼬리글(연결 스레드)들. 꼬리말도 마지막 연결 글로 포함 → 원글 밑에 댓글처럼 연달아 붙음.
  const parts = posts.map((p) => (p || '').trim()).filter(Boolean);
  if (footer && footer.trim()) parts.push(footer.trim());
  if (!parts.length) throw new Error('발행할 내용이 없습니다.');

  const browser = await launchBrowser(headless);
  const context = await browser.newContext({ ...CONTEXT_OPTS, storageState: SESSION_PATH });
  const page = await context.newPage();
  const stopFrames = startFrames(page, onFrame);

  try {
    say('스레드 홈으로 이동...');
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await sleep(2500);

    // 로그인/계속 유도 모달이 있으면 닫기 (클릭 가로챔 방지)
    await dismissModal(page);

    say('작성 창 여는 중...');
    const opened = await openComposer(page);
    if (!opened) throw new Error('작성 버튼(만들기)을 찾지 못했습니다. (셀렉터 조정 필요)');
    await sleep(1800);

    // 첫 본문 입력 (에디터 준비 확인 후 마지막 에디터에 입력)
    const editor = await firstVisible(page, SEL.editors, 5000);
    if (!editor) throw new Error('본문 입력창을 찾지 못했습니다. (SEL.editors 조정 필요)');
    say(`본문 입력 (1/${parts.length})`);
    await typeIntoLastEditor(page, parts[0]);
    await sleep(700);

    // 연결 스레드 추가 (DOM 클릭으로 "스레드에 추가" → 새 에디터에 입력)
    for (let i = 1; i < parts.length; i++) {
      const added = await clickAddToThread(page);
      if (!added) { say('연결 스레드 버튼을 못 찾아 이어쓰기 중단'); break; }
      await sleep(1000);
      say(`연결 스레드 입력 (${i + 1}/${parts.length})`);
      await typeIntoLastEditor(page, parts[i]);
      await sleep(600);
    }

    if (dryRun) {
      say('DRY RUN: 게시하지 않고 작성까지만 완료했습니다.');
      await sleep(1200);
      return { ok: true, dryRun: true, parts };
    }

    // 게시: 클릭 → 실제 발행됐는지 확인 → 안 됐으면 폴백 재시도 (완전 자동 발행 보장)
    const marker = (parts[0] || '').slice(0, 12);
    const stillDrafting = async () => page.evaluate((m) =>
      [...document.querySelectorAll('div[contenteditable="true"]')].some((e) => (e.innerText || '').includes(m)), marker);

    // 게시가 반영되면(작성창이 닫히면) 최대한 빨리 감지 (0.5초 간격 폴링)
    const waitPosted = async (tries) => {
      for (let i = 0; i < tries; i++) { await sleep(500); if (!(await stillDrafting().catch(() => false))) return true; }
      return false;
    };

    say('게시하는 중...');
    const found = await clickPost(page);
    if (!found) throw new Error('게시 버튼을 찾지 못했습니다. (작성창 게시 버튼 셀렉터 조정 필요)');
    let done = await waitPosted(16); // 최대 ~8초 (작성창이 닫히면 = 게시 시작됨)

    if (!done) {
      say('발행 확인 중 → 단축키로 재시도...');
      await page.evaluate(() => { const eds = document.querySelectorAll('div[contenteditable="true"]'); const ed = eds[eds.length - 1]; if (ed) ed.focus(); }).catch(() => {});
      await page.keyboard.press('Control+Enter').catch(() => {});
      done = await waitPosted(8);
    }
    if (!done) {
      say('게시 재시도(클릭)...');
      await clickPost(page);
      done = await waitPosted(8);
    }

    // ★중요: 연결 스레드(원글+꼬리글)는 '원글 먼저 → 꼬리글 순차'로 백그라운드 전송된다.
    // 작성창은 원글이 접수되면 바로 닫히지만(낙관적 UI), 꼬리글 요청은 아직 전송 중일 수 있다.
    // 여기서 브라우저를 곧장 닫으면 꼬리글 요청이 취소돼 '원글만' 올라가는 문제가 있었다.
    // → 세그먼트 수에 비례해 백그라운드 전송이 끝날 때까지 넉넉히 기다린 뒤 종료한다.
    const continuations = Math.max(0, parts.length - 1);
    if (done && continuations > 0) {
      const settleMs = 3000 * continuations + 2000; // 꼬리글 1개당 ~3초 + 여유 2초
      say(`연결 스레드 전송 마무리 대기 (${Math.round(settleMs / 1000)}초, 꼬리글 ${continuations}개)...`);
      await sleep(settleMs);
    }
    say(done ? '✅ 발행 완료.' : '⚠️ 게시 버튼은 눌렀지만 발행 확인에 실패했어요. 스레드 앱에서 확인해 주세요.');
    return { ok: true, dryRun: false, posted: done, parts };
  } finally {
    stopFrames();
    await sleep(300);
    await browser.close();
  }
}

module.exports = { publishThread };
