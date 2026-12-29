# Railway-ready production image for Rackline Cloud
FROM node:22-bookworm

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    git \
    htop \
    iproute2 \
    jq \
    nano \
    openssh-client \
    procps \
    python3 \
    python3-pip \
    tar \
    tmux \
    util-linux \
    && rm -rf /var/lib/apt/lists/*

# Install official sshx binary directly into /usr/local/bin
RUN curl -sSf https://sshx.io/get | sh || true

WORKDIR /app

# Copy package manifests first for layer caching
COPY package.json .npmrc ./
COPY package-lock.json* ./

# Force devDependencies install even if Railway injects NODE_ENV=production during build
RUN NODE_ENV=development npm install --include=dev --legacy-peer-deps --no-audit --no-fund

COPY . .

# Compile Vite frontend and bundle Express server into server.js
RUN npm run build

# Ensure default persistent directory exists
RUN mkdir -p /data/workspaces

ENV NODE_ENV=production
ENV PORT=3000
ENV WORKSPACES_DIR=/data/workspaces

EXPOSE 3000

CMD ["node", "server.js"]
