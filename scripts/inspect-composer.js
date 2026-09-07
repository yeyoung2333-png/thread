const { chromium } = require('playwright');
const path = require('path');
const SESSION = path.join(__dirname, '..', 'session.json');
(async () => {
  const b = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ storageState: SESSION, locale: 'ko-KR', viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto('https://www.threads.com', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3500);
  // 모달 닫기
  await p.evaluate(() => { const s = document.querySelector('svg[aria-label="닫기"]'); if (s) (s.closest('[role=button],button,a') || s.parentElement).click(); });
  await p.waitForTimeout(600);
  // 작성 열기
  const opened = await p.evaluate(() => { const s = document.querySelector('svg[aria-label="만들기"]'); if (!s) return false; const b = s.closest('[role=button],a,button'); if (b) { b.click(); return true; } return false; });
  console.log('opened:', opened);
  await p.waitForTimeout(3000);

  const info = await p.evaluate(() => {
    const out = {};
    out.dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => (d.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60));
    out.contenteditable = document.querySelectorAll('div[contenteditable="true"]').length;
    out.textareas = document.querySelectorAll('textarea').length;
    out.lexical = document.querySelectorAll('[data-lexical-editor="true"], p[data-lexical-text="true"]').length;
    // 편집 가능해 보이는 요소들
    out.editables = Array.from(document.querySelectorAll('[contenteditable="true"], textarea, [role="textbox"]')).map((e) => ({
      tag: e.tagName, role: e.getAttribute('role'), ce: e.getAttribute('contenteditable'),
      ph: e.getAttribute('aria-placeholder') || e.getAttribute('placeholder') || '',
    }));
    // 게시/스레드추가 버튼 후보
    out.buttons = Array.from(document.querySelectorAll('[role="button"], button')).map((b) => (b.innerText || '').replace(/\s+/g, ' ').trim()).filter((t) => /게시|스레드에 추가|추가|Post/.test(t)).slice(0, 8);
    return out;
  });
  console.log(JSON.stringify(info, null, 2));
  await b.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
