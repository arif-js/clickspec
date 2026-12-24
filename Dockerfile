# Builds and starts the clickspec MCP server over stdio, for MCP directories such as Glama.
# The project folder is /data; mount a repo there to use real recordings. Running tests needs
# a Playwright browser, which this image leaves out, so it is for listing, generating and reading.
FROM node:22-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@10.28.0
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm --filter "clickspec-mcp..." build
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production
USER node
CMD ["node", "packages/mcp/dist/bin.js", "--root", "/data"]
