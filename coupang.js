// coupang.js
// 쿠팡 링크(브랜드스토어/상품)에서 상품 정보 추출.
// www.coupang.com/vp 상품페이지는 봇 차단(Access Denied)될 수 있어, OG 메타 우선 + 폴백 처리.
const { chromium } = require('playwright');

async function launchBrowser() {
  const base = { headless: true, args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'] };
  try { return await chromium.launch({ ...base, channel: 'msedge' }); }
  catch (e) { return await chromium.launch(base); }
}

async function crawlCoupang(url, { onStatus } = {}) {
  const say = (m) => { if (onStatus) onStatus(m); console.log('[coupang]', m); };
  const browser = await launchBrowser();
  const ctx = await browser.newContext({
    locale: 'ko-KR',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });
  const page = await ctx.newPage();
  try {
    say('쿠팡 상품 페이지 여는 중...');
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3500);

    // 지연 로딩 콘텐츠(상세/리뷰)까지 불러오도록 스크롤
    say('상세 정보 로딩(스크롤)...');
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, 2500).catch(() => {});
      await page.waitForTimeout(700);
    }
    await page.waitForTimeout(800);

    const data = await page.evaluate(() => {
      const meta = (p) => {
        const el = document.querySelector(`meta[property="${p}"]`) || document.querySelector(`meta[name="${p}"]`);
        return el ? el.content : null;
      };
      const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();
      const bodyText = document.body.innerText || '';
      const blocked = /Access Denied|잠시 후 다시|접근이 거부|robot|captcha/i.test(bodyText.slice(0, 400));

      const NAV = /전체|검색어|장바구니|카테고리|로그인|고객센터|판매자|입점|쿠팡플레이|로켓와우 클럽|이용약관|사업자정보/;
      const products = Array.from(document.querySelectorAll('[class*=name], [class*=title], [class*=prod]'))
        .map((e) => clean(e.textContent))
        .filter((t) => t.length > 6 && t.length < 100 && !NAV.test(t));

      const prices = (bodyText.match(/[\d][\d,]{2,}\s*원/g) || []);
      // 평점/리뷰수 추정
      const rating = (bodyText.match(/[0-5]\.\d\s*(?:점|\/\s*5)?/) || [])[0] || null;
      const reviewCnt = (bodyText.match(/(?:리뷰|상품평)\s*[\d,]+|[\d,]+\s*(?:개의?\s*)?(?:리뷰|상품평)/) || [])[0] || null;

      // 상세 이미지 alt(상세페이지 설명이 이미지 alt에 들어있는 경우) + 상세 텍스트
      const imgAlts = Array.from(document.querySelectorAll('img[alt]'))
        .map((i) => clean(i.getAttribute('alt')))
        .filter((t) => t.length > 8 && !NAV.test(t));

      // 본문에서 네비게이션 제거한 의미있는 텍스트 라인
      const lines = bodyText.split('\n').map(clean)
        .filter((t) => t.length > 8 && !NAV.test(t));
      const pageText = Array.from(new Set(lines)).join('\n').slice(0, 3500);

      return {
        title: meta('og:title') || document.title || null,
        description: meta('og:description') || null,
        image: meta('og:image') || null,
        blocked,
        products: Array.from(new Set(products)).slice(0, 15),
        prices: Array.from(new Set(prices)).slice(0, 8),
        rating,
        reviewCnt,
        imgAlts: Array.from(new Set(imgAlts)).slice(0, 10),
        pageText,
        bodyLen: bodyText.length,
      };
    });
    data.url = url;
    // 아무 정보도 못 얻고 차단이면 에러로 처리
    if (data.blocked && !data.title && !data.description) {
      throw new Error('쿠팡이 접근을 차단했습니다. 이 링크는 자동 크롤링이 어려워요. 상품명·특징을 "강조하고 싶은 점"에 직접 적어주세요.');
    }
    say('상품 정보 추출 완료.');
    return data;
  } finally {
    await browser.close();
  }
}

module.exports = { crawlCoupang };
