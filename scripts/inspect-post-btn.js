// 작성창의 "게시" 버튼을 정밀 점검 (게시하지 않음)
const { chromium } = require('playwright');
const path = require('path');
const SESSION = path.join(__dirname, '..', 'session.json');
const BASE = 'https://www.threads.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  await p.keyboard.type('게시버튼 점검용 임시 텍스트', { delay: 10 });
  await sleep(1500);

  const info = await p.evaluate(() => {
    const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();
    const leafs = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && clean(e.textContent) === '게시');
    const out = leafs.map((leaf) => {
      const btn = leaf.closest('[role="button"], button');
      const r = btn ? btn.getBoundingClientRect() : null;
      // 조상 중 dialog 여부
      let inDialog = false; let n = btn;
      while (n) { if (n.getAttribute && n.getAttribute('role') === 'dialog') { inDialog = true; break; } n = n.parentElement; }
      return {
        btnRole: btn && btn.getAttribute('role'),
        ariaDisabled: btn && btn.getAttribute('aria-disabled'),
        ariaLabel: btn && btn.getAttribute('aria-label'),
        tabindex: btn && btn.getAttribute('tabindex'),
        visible: btn ? (btn.offsetParent !== null) : false,
        inDialog,
        rect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
        pointer: btn ? getComputedStyle(btn).pointerEvents : null,
      };
    });
    return { count: leafs.length, buttons: out, viewport: { w: window.innerWidth, h: window.innerHeight } };
  });
  console.log(JSON.stringify(info, null, 2));
  await b.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
