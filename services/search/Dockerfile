# Nevarro newsletter search service (Python · FastAPI).
# Build context is this directory:
#   docker build -t nevarro-search services/search
FROM python:3.12-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

COPY requirements.txt ./
RUN pip install -r requirements.txt

# Chromium for the crawl job's headless harvest of JS-heavy discovery pages
# (Substack/beehiiv). Only `python -m app.crawl.run` uses it; the API never
# renders, and the crawler degrades to plain HTTP if it's absent — so if the
# image size matters, move the crawler to its own image and drop this stanza.
#
# The OS packages are installed explicitly rather than via
# `playwright install --with-deps`. Playwright does not recognise Debian as a
# supported distro, so `--with-deps` silently falls back to its Ubuntu 20.04
# package list — and `python:3.12-slim` has since moved from bookworm to
# Debian 13 (trixie), where those names (`ttf-unifont`,
# `ttf-ubuntu-font-family`, `libasound2` without the `t64` suffix) do not
# exist. The result was `E: Package ... has no installation candidate` and a
# **build that fails outright**, on amd64 as well as arm64. Nothing caught it
# because no CI job had ever built this image.
#
# Keep this list in step with `playwright install-deps --dry-run chromium`,
# minus the CJK/emoji font packages the headless crawler does not need.
RUN apt-get update && apt-get install -y --no-install-recommends \
      libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 \
      libcairo2 libcups2t64 libdbus-1-3 libdrm2 libfontconfig1 libfreetype6 \
      libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0 libx11-6 \
      libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 \
      libxrandr2 fonts-liberation fonts-unifont \
    && rm -rf /var/lib/apt/lists/*
RUN python -m playwright install chromium

# Bake the semantic model into the image and turn semantic search ON in prod:
# it broadens results by matching meaning, not just keywords (an "aviation" query
# also surfaces newsletters about aircraft/airlines/pilots that never say
# "aviation"). The model2vec static model (~30MB, no torch) is baked so there's no
# cold-start download. CI/dev leave SEMANTIC_ENABLED off (config default) so
# `pytest` never downloads weights.
ENV HF_HUB_DISABLE_TELEMETRY=1 \
    SEMANTIC_ENABLED=true \
    LIVE_SEARCH_ENABLED=true \
    LOGO_SWEEP_ENABLED=true \
    TREND_REFRESH_ENABLED=true \
    ENVIRONMENT=production
RUN python -c "from model2vec import StaticModel; StaticModel.from_pretrained('minishlab/potion-base-8M')"

COPY app ./app
COPY data ./data

EXPOSE 8090

# Railway injects PORT; default to 8090 locally.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8090}"]
