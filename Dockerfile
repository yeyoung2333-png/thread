# Threads 스튜디오 - 클라우드 배포용 이미지
# Playwright 공식 베이스(크롬+리눅스 의존성 포함) → 검색 크롤러가 클라우드에서 동작.
# 발행은 공식 Threads API(브라우저 불필요)라 안정적.
FROM mcr.microsoft.com/playwright:v1.47.0-jammy

WORKDIR /app

# 의존성 먼저 (레이어 캐시)
COPY package*.json ./
RUN npm install --omit=dev

# 앱 소스
COPY . .

ENV NODE_ENV=production
ENV PORT=3000
# 사용자 토큰/예약 저장 위치 — 반드시 영구 볼륨으로 마운트 (재배포/재시작에도 보존)
ENV DATA_PATH=/data/data.json

EXPOSE 3000
CMD ["node", "server.js"]
