# syntax=docker/dockerfile:1.7
# Build from the repository root. Ship the built workspace on non-root
# distroless Node because bundled imports reference its production dependencies.

ARG NODE_VERSION=26.13.1
# corepack pinned like everything else (.gitlab-ci.yml COREPACK_VERSION in step).
ARG COREPACK_VERSION=0.36.0
FROM node:${NODE_VERSION}-trixie AS builder
ARG COREPACK_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"
ENV CKJS_LINKING=dynamic BUILD_LIBRDKAFKA=1 \
    npm_config_build_from_source=true npm_config_nodedir=/usr/local
WORKDIR /repo
COPY . .
# pnpm comes from `packageManager` in package.json (corepack reads it), so the
# image, CI and local installs cannot drift. A newer corepack first (pinned): the one
# bundled with Node lags behind the npm registry's signing keys.
RUN npm install -g corepack@${COREPACK_VERSION} && corepack enable && corepack install
RUN --mount=type=cache,target=/pnpm/store \
    pnpm fetch --store-dir /pnpm/store
RUN --network=none --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm/store
# Build every package + the app (workspace packages emit their dist in place).
RUN pnpm build
# Strip the dev tools that ship via devDependencies: Go binaries — tsc
# (TypeScript 7 is native), oxlint's tsgolint, lefthook (git hooks) — and
# allure-commandline's Java jars. The running service (`node dist/main.js`)
# never invokes them, but grype flags their bundled Go stdlib / jar deps. Removing the .pnpm packages
# leaves every runtime dependency and the emitted dist untouched, so the image
# still boots, without the unreachable dev-tool CVEs.
# (A full pnpm-workspace prod prune is unreliable in Docker — `pnpm prune --prod`
# drops prod deps it can't see from the root manifest, and `pnpm install --prod`
# is a no-op once the dev tree exists — so we target the offenders directly.)
RUN rm -rf node_modules/.pnpm/@oxlint-tsgolint+linux-* \
           node_modules/.pnpm/@typescript+typescript-linux-* \
           node_modules/.pnpm/lefthook-linux-* \
           node_modules/.pnpm/lefthook-* \
           node_modules/.pnpm/allure-commandline@* \
 && rm -rf node_modules/.pnpm/@confluentinc+kafka-javascript@*/node_modules/@confluentinc/kafka-javascript/deps \
 && find node_modules/.pnpm/@confluentinc+kafka-javascript@*/node_modules/@confluentinc/kafka-javascript/build \
      -type f ! -name '*.node' ! -name '*.so*' -delete
RUN bash scripts/copy-native-runtime.sh \
    node_modules/.pnpm/@confluentinc+kafka-javascript@*/node_modules/@confluentinc/kafka-javascript \
    /native-libs
# distroless/nodejs ships node + glibc/libstdc++ — no shell, no package manager.
# The whole built workspace ships so the api's @base/* symlinks resolve to their
# in-place dist; the native @confluentinc/kafka-javascript addon (built on the
# matching glibc) loads against distroless' libstdc++.
FROM gcr.io/distroless/nodejs26-debian13:nonroot AS runtime

LABEL org.opencontainers.image.title="nodejs-basics-api" \
      org.opencontainers.image.description="Reference NestJS API over Postgres + Valkey + Kafka (nodejs-basics)" \
      org.opencontainers.image.vendor="wundernightmare" \
      org.opencontainers.image.source="https://github.com/wundernightmare/nodejs-basics" \
      org.opencontainers.image.licenses="UNLICENSED"

WORKDIR /repo/apps/api
COPY --from=builder /native-libs/ /
COPY --from=builder --chown=nonroot:nonroot /repo /repo

ENV NODE_ENV=production
# The build's identity: service.version in every log line and trace, and
# GET /version. CI passes them (--build-arg); a local build is "dev".
ARG SERVICE_VERSION=dev
ARG GIT_COMMIT=unknown
ENV SERVICE_VERSION=$SERVICE_VERSION GIT_COMMIT=$GIT_COMMIT
LABEL org.opencontainers.image.version=$SERVICE_VERSION \
      org.opencontainers.image.revision=$GIT_COMMIT
# HTTP API + the observability admin server (metrics/livez/readyz)
EXPOSE 3000 9090

USER nonroot
# distroless/nodejs ENTRYPOINT is the node binary; pass the entrypoint script.
CMD ["dist/main.js"]
