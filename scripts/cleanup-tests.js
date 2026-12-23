// 내가 만든 테스트 글만 안전하게 삭제 (대괄호 테스트 태그로 식별). 실제 글은 건드리지 않음.
const path = require('path');
const { chromium } = require('playwright');
const SESSION = path.join(__dirname, '..', 'session.json');
const BASE = 'https://www.threads.com';
const HANDLE = '@yeyoung.long';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 이 문자열 중 하나라도 글에 있으면 '테스트 글'로 간주해 삭제. (전부 대괄호 테스트 태그)
const MARKERS = ['DELETEME', '[진실', '[3분석', '[반복', '[DBG', '[반영속도', '[마무리확인', '[댓글진단', '[연결스레드검증', '[꼬리말검증', '[자동발행', '[클릭관찰', '[자동체인검증', '[진단]', '[검증', '862178'];
const isTest = (txt) => MARKERS.some((m) => txt.includes(m));

async function openPostMenuAndDelete(p) {
  // 원글(맨 위) ⋯ 열기 (오른쪽 컬럼 x>850, 헤더 아래 y>60, 최상단)
  const opened = await p.evaluate(() => {
    const list = [...document.querySelectorAll('svg[aria-label="더 보기"]')].map((s) => s.closest('[role=button],button')).filter(Boolean)
      .map((b) => ({ b, r: b.getBoundingClientRect() })).filter((z) => z.r.x > 850 && z.r.y > 60).sort((a, c) => a.r.y - c.r.y);
    if (!list[0]) return false; list[0].b.click(); return true;
  });
  if (!opened) return false;
  await sleep(1200);
  const clickedDel = await p.evaluate(() => { const el = [...document.querySelectorAll('[role=menuitem]')].find((m) => (m.innerText || '').trim() === '삭제'); if (el) { el.click(); return true; } return false; });
  if (!clickedDel) { await p.keyboard.press('Escape').catch(() => {}); return false; }
  await sleep(1200);
  // 확인 다이얼로그의 삭제 버튼
  const confirmed = await p.evaluate(() => { const btns = [...document.querySelectorAll('[role=button],button')].filter((b) => (b.textContent || '').trim() === '삭제' && b.offsetParent !== null); const b = btns[btns.length - 1]; if (b) { b.click(); return true; } return false; });
  await sleep(3000);
  return confirmed;
}

(async () => {
  const b = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ storageState: SESSION, locale: 'ko-KR', viewport: { width: 1280, height: 1000 } });
  const p = await ctx.newPage();
  let deleted = 0, scanned = 0;
  for (let iter = 0; iter < 60; iter++) {
    await p.goto(`${BASE}/${HANDLE}`, { waitUntil: 'domcontentloaded' }); await sleep(3500);
    const urls = [...new Set(await p.evaluate((h) => [...document.querySelectorAll(`a[href*="/${h}/post/"]`)].map((x) => x.href), HANDLE))].slice(0, 12);
    let target = null;
    for (const u of urls) {
      await p.goto(u, { waitUntil: 'domcontentloaded' }); await sleep(2500);
      const txt = await p.evaluate(() => document.body.innerText || '');
      scanned++;
      if (isTest(txt)) { target = u; break; }
    }
    if (!target) { console.log('더 이상 테스트 글 없음. 종료.'); break; }
    await p.goto(target, { waitUntil: 'domcontentloaded' }); await sleep(3000);
    const ok = await openPostMenuAndDelete(p);
    // 삭제 확인: 다시 열어서 사라졌는지
    const gone = await p.goto(target, { waitUntil: 'domcontentloaded' }).then(() => sleep(2500)).then(() => p.evaluate(() => /페이지를 사용할 수 없|찾을 수 없|isn't available|not available/.test(document.body.innerText || '') || !document.querySelector('div[contenteditable]') && document.body.innerText.length < 400)).catch(() => true);
    if (ok) { deleted++; console.log(`삭제 ${deleted}: ${target}`); }
    else { console.log(`삭제 실패(건너뜀): ${target}`); }
  }
  console.log(`\n완료. 삭제 ${deleted}건.`);
  await b.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
