FROM node:22-alpine
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/services/reputation-service/package.json apps/services/reputation-service/package.json
COPY apps/services/identity-service/package.json apps/services/identity-service/package.json
COPY apps/services/registration-service/package.json apps/services/registration-service/package.json
COPY apps/services/notifications-service/package.json apps/services/notifications-service/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci --workspace @minka/reputation-service
COPY apps/services/reputation-service apps/services/reputation-service
WORKDIR /workspace/apps/services/reputation-service
RUN REPUTATION_DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build
ENV NODE_ENV=production
EXPOSE 3012
CMD ["npm", "run", "start:prod"]
