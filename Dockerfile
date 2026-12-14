# Agent Reels: one container with Node, Chromium (via Playwright), ffmpeg and the free Kokoro voice.
FROM mcr.microsoft.com/playwright:v1.63.0-noble

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3-venv fonts-inter fonts-jetbrains-mono curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Free local voice (skip with TTS_PROVIDER=openai or elevenlabs)
RUN python3 -m venv /opt/voice && /opt/voice/bin/pip install --no-cache-dir kokoro-onnx soundfile
COPY scripts/setup-voice.sh scripts/
RUN sh scripts/setup-voice.sh /app/voice/models

COPY . .
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data KOKORO_PYTHON=/opt/voice/bin/python KOKORO_MODELS=/app/voice/models
VOLUME /data
EXPOSE 8787
CMD ["npm", "start"]
