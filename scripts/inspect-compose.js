// Threads 작성창의 "스레드에 추가" / "게시" 버튼 구조 점검 (게시 안 함)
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
  // 모달 닫기
  await p.evaluate(() => { const s = document.querySelector('svg[aria-label="닫기"]'); if (s) (s.closest('[role=button],button,a') || s.parentElement).click(); });
  await sleep(600);
  // 작성 열기
  const opened = await p.evaluate(() => { const s = document.querySelector('svg[aria-label="만들기"]'); if (!s) return false; const btn = s.closest('[role=button],a,button'); if (btn) { btn.click(); return true; } return false; });
  console.log('composer opened:', opened);
  await sleep(2500);

  // 첫 에디터에 입력
  const typed = await p.evaluate(() => {
    const ed = document.querySelector('div[contenteditable="true"]');
    if (!ed) return false;
    ed.focus();
    return true;
  });
  if (typed) { await p.keyboard.type('테스트 첫 줄', { delay: 10 }); }
  await sleep(1500);

  const info = await p.evaluate(() => {
    const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();
    function describe(el) {
      if (!el) return null;
      const btn = el.closest('[role="button"], button');
      return {
        tag: el.tagName,
        text: clean(el.textContent).slice(0, 20),
        ownRole: el.getAttribute && el.getAttribute('role'),
        ariaDisabled: el.getAttribute && el.getAttribute('aria-disabled'),
        // 클릭 가능한 조상 버튼
        btnTag: btn && btn.tagName,
        btnRole: btn && btn.getAttribute('role'),
        btnAriaDisabled: btn && btn.getAttribute('aria-disabled'),
        btnDisabledAttr: btn ? btn.hasAttribute('disabled') : null,
        btnPointer: btn ? getComputedStyle(btn).pointerEvents : null,
      };
    }
    // "스레드에 추가" 텍스트를 가진 요소들
    const addEls = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && /스레드에 추가/.test(e.textContent || ''));
    const postEls = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && /^게시$/.test((e.textContent || '').trim()));
    return {
      editorCount: document.querySelectorAll('div[contenteditable="true"]').length,
      addToThread: addEls.slice(0, 3).map(describe),
      postBtn: postEls.slice(0, 3).map(describe),
      dialogTexts: [...document.querySelectorAll('[role="dialog"]')].map((d) => clean(d.innerText).slice(0, 50)),
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await b.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
