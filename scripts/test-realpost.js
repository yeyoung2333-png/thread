// 실제 게시가 되는지 진단 (테스트 글 1개 발행 시도). 성공하면 즉시 종료.
const { chromium } = require('playwright');
const path = require('path');
const SESSION = path.join(__dirname, '..', 'session.json');
const BASE = 'https://www.threads.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MARK = '[자동발행 테스트] 게시 동작 확인용 글입니다. 확인 후 삭제해 주세요.';

async function editorHasMark(p) {
  return p.evaluate((m) => [...document.querySelectorAll('div[contenteditable="true"]')].some((e) => (e.innerText || '').includes(m.slice(0, 12))), MARK);
}

(async () => {
  const b = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ storageState: SESSION, locale: 'ko-KR', viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(BASE, { waitUntil: 'domcontentloaded' });
  await sleep(3000);
  await p.evaluate(() => { const s = document.querySelector('svg[aria-label="닫기"]'); if (s) (s.closest('[role=button],button,a') || s.parentElement).click(); });
  await sleep(600);
  await p.evaluate(() => { const s = document.querySelector('svg[aria-label="만들기"]'); if (s) { const btn = s.closest('[role=button],a,button'); if (btn) btn.click(); } });
  await sleep(2500);
  await p.evaluate(() => { const eds = document.querySelectorAll('div[contenteditable="true"]'); const ed = eds[eds.length - 1]; if (ed) ed.focus(); });
  await p.keyboard.type(MARK, { delay: 8 });
  await sleep(1500);

  const tryClickLast = () => p.evaluate(() => {
    const leafs = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.textContent || '').trim() === '게시');
    const btns = leafs.map((e) => e.closest('[role="button"], button')).filter(Boolean).filter((x) => x.offsetParent !== null);
    const btn = btns[btns.length - 1]; if (!btn) return false; btn.click(); return true;
  });
  const btnRects = () => p.evaluate(() => {
    const leafs = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.textContent || '').trim() === '게시');
    return leafs.map((e) => { const btn = e.closest('[role="button"], button'); const r = btn && btn.getBoundingClientRect(); return r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null; }).filter(Boolean);
  });

  let result = 'none';
  // A) DOM 클릭(마지막 게시)
  await tryClickLast(); await sleep(4000);
  if (!(await editorHasMark(p))) { result = 'A: DOM 클릭(마지막)'; }
  else {
    // B) Ctrl+Enter
    await p.evaluate(() => { const eds = document.querySelectorAll('div[contenteditable="true"]'); const ed = eds[eds.length - 1]; if (ed) ed.focus(); });
    await p.keyboard.press('Control+Enter'); await sleep(4000);
    if (!(await editorHasMark(p))) { result = 'B: Ctrl+Enter'; }
    else {
      // C) 실제 마우스 클릭 (각 게시 버튼 좌표)
      const rects = await btnRects();
      for (const r of rects) { await p.mouse.click(r.x, r.y); await sleep(3500); if (!(await editorHasMark(p))) { result = 'C: 마우스 클릭 @' + r.x + ',' + r.y; break; } }
    }
  }
  console.log('발행 결과:', result === 'none' ? '❌ 어떤 방법도 게시 안 됨(글 여전히 작성창에 있음)' : ('✅ 게시됨 → 방법 ' + result));
  await sleep(1500);
  await b.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
