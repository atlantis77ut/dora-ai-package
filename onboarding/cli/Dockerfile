# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 ustauretim
FROM node:22-alpine

WORKDIR /app/onboarding/cli

COPY package.json ./
COPY bin ./bin
COPY src ./src
COPY tools ./tools

RUN mkdir -p /app/.dora-onboarding /app/web-data \
    && chown -R 1000:1000 /app

USER 1000:1000
ENV NODE_ENV=production

ENTRYPOINT ["node", "bin/dora-onboard.mjs"]
CMD ["--help"]
