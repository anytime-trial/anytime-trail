# devcontainer 用の開発イメージ。依存パッケージは入れない（node_modules は名前付きボリュームに置き、
# devcontainer の postCreateCommand が npm ci する）。
FROM node:24-slim AS local

# Serena MCP サーバー用の Python パッケージマネージャー
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git jq openssh-client sqlite3 sudo tmux unzip && \
    groupmod -n user node && \
    usermod -l user -d /home/user -m node && \
    echo "user ALL=(ALL) NOPASSWD: ALL" >> /etc/sudoers && \
    rm -rf /var/lib/apt/lists/* && \
    curl --proto '=https' -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /usr/share/keyrings/githubcli-archive-keyring.gpg && \
    chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg && \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list && \
    apt-get update -qq && apt-get install -y -qq --no-install-recommends gh && \
    rm -rf /var/lib/apt/lists/*

# npm の global を user のホームに置く（sudo なしで入り、Claude Code が自動更新できる）
ENV NPM_CONFIG_PREFIX=/home/user/.npm-global
ENV PATH="/home/user/.npm-global/bin:/home/user/.local/bin:${PATH}"

# /home/user は usermod -m で /home/node から移したものなので、すでに UID 1000 の所有
RUN install -d -o user -g user \
      /home/user/.ssh /home/user/.claude /home/user/.npm-global /anytime-trail

USER user
WORKDIR /anytime-trail

# 版は固定しない
RUN npm install -g \
        @anthropic-ai/claude-code \
        @openai/codex \
        @google/gemini-cli

# Kiro CLI（npm 配布ではないため公式のインストールスクリプトで入れる。~/.local/bin/kiro-cli に置かれる）
# sh の既定ではパイプ先の bash が成功すると curl の失敗が隠れるため、pipefail 付きで実行し、最後に起動を確かめる
RUN bash -o pipefail -c 'curl -fsSL https://cli.kiro.dev/install | bash' && \
    kiro-cli --version

ENTRYPOINT ["sleep", "infinity"]
