FROM node:24-bookworm-slim@sha256:cb4e8f7c443347358b7875e717c29e27bf9befc8f5a26cf18af3c3dec80e58c5

RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --gid 10001 aegis \
  && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin aegis \
  && corepack enable

COPY verify-runtime.sh /usr/local/bin/aegis-verify-runtime
RUN chmod 0555 /usr/local/bin/aegis-verify-runtime

WORKDIR /workspace
USER 10001:10001

ENV CI=true \
    NODE_ENV=test \
    HOME=/tmp/aegis-home \
    npm_config_update_notifier=false \
    npm_config_fund=false

CMD ["node", "--version"]
