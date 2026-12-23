# Threads 스튜디오 - 클라우드 배포용 (경량)
# 클라우드에선 발행=공식 Threads API(브라우저 불필요) + AI 생성만 담당.
# 검색/크롤(Playwright+Chromium)은 로컬 전용 → 여기선 Chromium 미설치로 가볍게.
FROM node:20-bookworm-slim

WORKDIR /app

# 의존성 (postinstall의 Chromium 다운로드는 생략 → 빌드 빠르고 이미지 작음)
COPY package*.json ./
RUN npm install --omit=dev --ignore-scripts

# 앱 소스
COPY . .

ENV NODE_ENV=production
ENV PORT=3000
# 디스크 없이도 쓰기 가능한 임시 경로(무료 티어). 유료+디스크 쓰면 env로 /data/data.json 덮어쓰기.
ENV DATA_PATH=/tmp/data.json

EXPOSE 3000
CMD ["node", "server.js"]
