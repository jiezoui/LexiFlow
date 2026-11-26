FROM node:24.14.1-bookworm-slim AS node

FROM python:3.11.16-slim-trixie

COPY --from=node /usr/local/bin/node /usr/local/bin/node

RUN sed -i 's|http://deb.debian.org|https://mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt requirements-linux.lock ./
RUN pip install --no-cache-dir \
    --index-url https://mirrors.aliyun.com/pypi/simple \
    -r requirements-linux.lock

ENV HF_HUB_DISABLE_XET=1 \
    HF_HUB_DOWNLOAD_TIMEOUT=600

COPY worker.py local_stream_proxy.py ./
CMD ["python", "-u", "worker.py"]
