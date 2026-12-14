FROM node:26.12.1-slim AS deps

RUN npm install --global corepack@0.36.0 && corepack enable

WORKDIR /financier
COPY ./package.json /financier/package.json

WORKDIR /financier/api
COPY ./api/package.json ./api/pnpm-lock.yaml ./api/pnpm-workspace.yaml ./

RUN pnpm install --prod --frozen-lockfile

FROM node:26.12.1-slim

WORKDIR /financier

COPY --chown=node:node ./dist /financier/dist
COPY --chown=node:node ./docs /financier/docs
COPY --chown=node:node ./api/package.json ./api/index.js ./api/app.js /financier/api/
COPY --from=deps --chown=node:node /financier/api/node_modules /financier/api/node_modules

WORKDIR /financier/api

USER node

EXPOSE 8080

CMD ["node", "./index.js"]
