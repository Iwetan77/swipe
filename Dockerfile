# The Swipe API as a container, for any host that runs one. docs/HOSTING.md has the steps.
FROM node:24-slim AS build
WORKDIR /swipe
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
COPY . .
RUN bash scripts/host/build.sh

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /swipe
# Litestream checks its bucket's certificate.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /swipe/apps/api/dist apps/api/dist
COPY --from=build /swipe/.host .host
COPY --from=build /swipe/scripts/host scripts/host
CMD ["bash", "scripts/host/start.sh"]
