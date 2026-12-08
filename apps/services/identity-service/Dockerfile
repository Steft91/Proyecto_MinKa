FROM node:22-alpine
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/services/identity-service/package.json apps/services/identity-service/package.json
COPY apps/services/registration-service/package.json apps/services/registration-service/package.json
COPY apps/services/reputation-service/package.json apps/services/reputation-service/package.json
COPY apps/services/notifications-service/package.json apps/services/notifications-service/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci --workspace @minka/identity-service
COPY apps/services/identity-service apps/services/identity-service
COPY packages/contracts packages/contracts
WORKDIR /workspace/apps/services/identity-service
RUN IDENTITY_DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build
ENV NODE_ENV=production
EXPOSE 3010
CMD ["npm", "run", "start:prod"]
