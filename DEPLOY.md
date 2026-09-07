# 배포 가이드 — 항시 열림(클라우드) + 각자 자기 스레드 계정 연동

두 가지가 필요해요: **① Meta(스레드) 앱** — 사용자들이 자기 계정으로 로그인/발행하게 해주는 열쇠, **② 클라우드 호스팅** — PC 안 켜도 24시간 열려 있게.

---

## 1단계. Meta(스레드) 앱 만들기  ← 가장 먼저, 리드타임 김

1. https://developers.facebook.com → 로그인 → **My Apps → Create App**
2. 유즈케이스에서 **Threads** 선택 → 앱 이름 짓고 생성
3. 좌측 **Threads → Use case → Customize / Settings** 로 가면:
   - **Threads App ID**, **Threads App Secret** 확인 → 배포 시 환경변수로 넣음
   - **Redirect Callback URLs** 에 배포 주소의 콜백을 등록:
     `https://<내-배포-도메인>/auth/threads/callback`
     (예: `https://threads-studio.onrender.com/auth/threads/callback`)
4. **권한(scope):** `threads_basic`, `threads_content_publish`
5. **테스터 추가:** 앱 심사 전에도 **본인 + 지정 테스터**는 바로 사용 가능.
   Threads 계정 소유자를 **Roles → Threads testers** 에 추가하고, 그 계정의
   Threads 앱 설정에서 **테스터 초대 수락**.
6. **앱 심사(App Review):** 테스터가 아닌 **일반 대중**에게 열려면 `threads_content_publish`
   권한 심사 + 앱 공개가 필요 (개인정보처리방침 URL 등 준비, 수일~ 소요).
   → 처음엔 테스터로 시작하고, 사용자가 늘면 심사 넣으면 됩니다.

---

## 2단계. 클라우드 배포 (Render 예시 — Docker + 영구 디스크)

> Railway/Fly.io도 동일 개념. 여기선 대시보드가 쉬운 **Render** 기준.

1. 이 폴더를 **GitHub 저장소**에 올림 (private 가능).
   - `config.json`, `session.json`, `data.json` 은 `.dockerignore`/`.gitignore`로 **제외**(비밀).
2. https://render.com → 로그인 → **New → Blueprint** → 방금 올린 저장소 선택.
   - 저장소의 `render.yaml`을 읽어 서비스 + 1GB 영구 디스크(`/data`)를 자동 구성.
   - 플랜은 **Starter 이상**(무료는 15분 후 잠들어서 "항시"가 안 됨).
3. 대시보드 **Environment** 에서 비밀값 입력:
   - `THREADS_APP_ID` = (1단계의 App ID)
   - `THREADS_APP_SECRET` = (1단계의 App Secret)
   - `THREADS_REDIRECT_URI` = `https://<서비스도메인>/auth/threads/callback`
   - `SESSION_SECRET` = (render가 자동 생성. 안 되면 아무 랜덤 문자열)
4. 배포 완료 후 나온 도메인(예: `https://threads-studio.onrender.com`)의
   **콜백 주소를 1단계 Redirect URLs에 그대로 등록**(정확히 일치해야 함).
5. (선택) **도메인 연결:** Render의 Custom Domain에 구매한 도메인 연결 → HTTPS 자동.

### 검색(잘 터진 글 분석) 기능을 클라우드에서 쓰려면
- 검색은 **공용 크롤러**(소유자 스레드 로그인 세션)를 씁니다.
- 이 PC에서 한 번 **로컬 로그인 세션 저장**을 해서 만들어진 `session.json` 을
  배포 서버의 `/data/session.json` 위치(영구 디스크)에 올려두면 됩니다.
- 없으면 **발행/연동은 정상 동작**하고, 검색만 "세션 없음" 안내가 나옵니다.
  (리눅스 데이터센터 IP는 스레드가 봇으로 차단할 수 있어, 검색은 배포 후 실제 점검 필요.)

---

## 환경변수 요약
| 변수 | 용도 | 예시 |
|---|---|---|
| `THREADS_APP_ID` | 스레드 앱 ID | `123456...` |
| `THREADS_APP_SECRET` | 스레드 앱 시크릿(비밀) | `abcd...` |
| `THREADS_REDIRECT_URI` | OAuth 콜백(정확히 일치) | `https://도메인/auth/threads/callback` |
| `SESSION_SECRET` | 로그인 쿠키 서명 | (랜덤) |
| `DATA_PATH` | 사용자 토큰/예약 저장 | `/data/data.json` (볼륨) |
| `PORT` | 호스트가 자동 지정 | (건드리지 않음) |

## 동작 방식(중요)
- **AI(추천·분석·생성)**: 각 사용자가 브라우저에 넣은 **자기 Anthropic 키**로 호출 → 소유자 AI 비용 0.
- **발행/예약**: 각 사용자가 연동한 **자기 스레드 계정(OAuth 토큰)** 으로 공식 API 발행. 원글+꼬리글은 답글 체인으로 연결.
- **검색**: 서버의 공용 크롤러(소유자 세션) 1개로 전원 제공.
- 토큰은 서버 볼륨(`data.json`)에 저장, Anthropic 키는 서버에 저장 안 함(브라우저만).

## 로컬에서 미리 테스트(선택)
`config.json` 에 아래를 넣고 서버 재시작하면, 배포 전에 OAuth 흐름을 시험할 수 있어요
(단, 콜백 URL이 매번 바뀌는 임시 터널이면 그때그때 Redirect URLs에 등록해야 함):
```json
{
  "threadsAppId": "...",
  "threadsAppSecret": "...",
  "threadsRedirectUri": "https://<현재-터널>/auth/threads/callback",
  "sessionSecret": "아무 랜덤 문자열"
}
```
