# 🧵 Threads 키워드 분석기

Playwright로 Threads를 스크롤하며 키워드 관련 글을 수집하고, 본문·연결된 댓글 스레드·조회수·좋아요·리포스트·공유 지표를 화면에서 조회하는 로컬 웹앱.

## 실행

```bash
npm install      # 최초 1회 (Chromium 자동 설치)
npm start        # http://localhost:3000
```

## 사용법

1. 브라우저에서 `http://localhost:3000` 접속
2. 우측 상단 **API 키** → Anthropic API 키 입력·저장 (키워드 추천·글 분석에 필요, `config.json`에 저장)
3. **로그인 세션 저장** 클릭 → 뜬 창에서 Threads 로그인 → `session.json`에 세션 저장
4. (선택) **내 페르소나** 입력 후 **키워드 추천받기** → 추천 키워드 칩 클릭 시 검색어에 자동 입력
5. 키워드 입력, **최소 조회수** 설정 후 **검색**
6. 수집된 글이 카드로 표시됨 (연결된 댓글은 첫 글부터 최대 10개)
7. 각 카드의 **🔍 왜 터졌나 분석** → 행동·마케팅 심리학 관점의 이유 + 글 구조/형식/유형 분석

- 크롤링 과정은 우측 **실시간 미리보기** 패널에 그대로 스트리밍됨 (헤드리스라도 화면 확인 가능)
- Windows 기본 **Edge**를 구동함 (번들 Chromium이 VC++ 런타임 문제로 안 뜨는 환경 대응). Edge가 없으면 번들 Chromium으로 폴백.

## 필요한 것

- Node.js
- Anthropic API 키 (키워드 추천·글 분석 기능)
- Threads(인스타그램) 로그인 계정

## 구조

| 파일 | 역할 |
|------|------|
| `server.js` | Express + SSE(실시간 진행상황) + 프레임 스트리밍 |
| `crawler.js` | Playwright 크롤링. **DOM 셀렉터는 파일 상단에 모아둠** |
| `llm.js` | Claude API 호출(키워드 추천·글 분석), API 키 관리 |
| `public/` | 프론트엔드 화면(좌: 컨트롤/결과, 우: 실시간 미리보기) |
| `session.json` | 저장된 로그인 세션 (git 제외) |
| `config.json` | Anthropic API 키 (git 제외) |

## 셀렉터 튜닝

Threads UI가 바뀌면 조회수/좋아요 등이 `—`로 나올 수 있습니다.
`crawler.js`의 `extractPost` / `extractMetrics`와 상단 상수를 조정하세요.
각 글의 `_debug` 필드에 원본 aria-label과 텍스트가 담겨 있어 참고용으로 씁니다.

## 배포 (추후)

이 구조 그대로 Electron으로 감싸면 `.exe` 설치파일로 배포 가능합니다.
(`server.js`를 메인 프로세스에서 띄우고 창에서 `localhost:3000`을 로드)
