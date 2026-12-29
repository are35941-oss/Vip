# Railway-ready production image for Rackline Cloud
# Includes real bash, git, python3, curl, tmux, procps, and the official sshx binary.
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
    tmux \
    && rm -rf /var/lib/apt/lists/*

# Install official sshx binary so live collaborative SSHX sessions work out of the box on Railway
RUN curl -sSf https://sshx.io/get | sh -s install || true

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY . .

# Compile Vite frontend and bundle Express server into server.js
RUN npm run build

# Persistent directory (mount a Railway Volume at /data and set WORKSPACES_DIR=/data/workspaces)
RUN mkdir -p /data/workspaces

ENV NODE_ENV=production
ENV PORT=3000
ENV WORKSPACES_DIR=/data/workspaces

EXPOSE 3000

CMD ["node", "server.js"]
