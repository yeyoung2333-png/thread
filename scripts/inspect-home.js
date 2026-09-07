const { chromium } = require('playwright');
const path = require('path');
const SESSION = path.join(__dirname, '..', 'session.json');
(async () => {
  const b = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ storageState: SESSION, locale: 'ko-KR', viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto('https://www.threads.com', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3500);

  const info = await p.evaluate(() => {
    const out = {};
    // 다이얼로그
    out.dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => (d.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80));
    // 닫기 후보
    out.closeAria = Array.from(document.querySelectorAll('svg[aria-label]')).map((s) => s.getAttribute('aria-label')).filter((a) => /닫기|Close|취소/.test(a));
    // 만들기 아이콘의 클릭 가능한 부모 체인
    const mk = document.querySelector('svg[aria-label="만들기"], svg[aria-label="새로운 스레드 게시물 만들기"]');
    if (mk) {
      let n = mk, chain = [];
      for (let i = 0; i < 5 && n; i++) { chain.push({ tag: n.tagName, role: n.getAttribute && n.getAttribute('role'), href: n.getAttribute && n.getAttribute('href') }); n = n.parentElement; }
      out.makeChain = chain;
    } else out.makeChain = 'NO 만들기';
    // 상단 작성 프롬프트
    out.hasPrompt = /무슨 생각/.test(document.body.innerText);
    // 모달로 추정되는 텍스트
    out.hasContinue = /계속하기|소통해보세요|로그인/.test(document.body.innerText);
    // 모든 aria-label 버튼 상위 20
    out.allAria = Array.from(document.querySelectorAll('svg[aria-label]')).map((s) => s.getAttribute('aria-label')).slice(0, 25);
    return out;
  });
  console.log(JSON.stringify(info, null, 2));
  await b.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
