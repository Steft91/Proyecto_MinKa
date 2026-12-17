#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"
compose=(docker compose -p minka-s3-test -f deploy/docker-compose.s3-test.yml)

export NODE_ENV=test
export DATABASE_URL='postgresql://minka_s3_test:minka_s3_test_only@127.0.0.1:55432/s3_blockers_api?schema=public'
export IDENTITY_DATABASE_URL='postgresql://minka_s3_test:minka_s3_test_only@127.0.0.1:55432/s3_blockers_identity?schema=public'
export REGISTRATION_DATABASE_URL='postgresql://minka_s3_test:minka_s3_test_only@127.0.0.1:55432/s3_blockers_registration?schema=public'
export REPUTATION_DATABASE_URL='postgresql://minka_s3_test:minka_s3_test_only@127.0.0.1:55432/s3_blockers_reputation?schema=public'
export NOTIFICATIONS_DATABASE_URL='postgresql://minka_s3_test:minka_s3_test_only@127.0.0.1:55432/s3_blockers_notifications?schema=public'
export IDENTITY_SERVICE_TOKEN='fixture-identity-token'
export IDENTITY_STATE_TOKEN='fixture-identity-state-token'
export REGISTRATION_SERVICE_TOKEN='fixture-registration-token'
export REPUTATION_SERVICE_TOKEN='fixture-reputation-token'
export NOTIFICATIONS_SERVICE_TOKEN='fixture-notifications-token'
export IDENTITY_GATEWAY_ONLY=true
export GMAIL_ACCESS_TOKEN=''
export GMAIL_REFRESH_TOKEN=''
export GOOGLE_CLIENT_ID=''
export GOOGLE_CLIENT_SECRET=''
export GEMINI_API_KEY=''
export MINKA_EVALUATION_URL=''
export MINKA_EVALUATION_TOKEN=''
export MINKA_EVALUATION_CALLBACK_TOKEN=''
export MINKA_NOTIFICATIONS_URL=''
export MINKA_NOTIFICATIONS_TOKEN=''

"${compose[@]}" up -d --wait
container_id="$("${compose[@]}" ps -q postgres-s3-test)"
for database in s3_blockers_api s3_blockers_identity s3_blockers_registration s3_blockers_reputation s3_blockers_notifications; do
  exists="$(docker exec "$container_id" psql -U minka_s3_test -d minka_s3_test -tAc "SELECT 1 FROM pg_database WHERE datname = '$database'")"
  if [[ "$exists" != 1 ]]; then
    docker exec "$container_id" createdb -U minka_s3_test "$database"
  fi
done

npm run build:api
npm run build:identity
npm run build:registration
npm run build:reputation
npm run build:notifications
npm --workspace apps/api run db:migrate
npm --workspace @minka/identity-service run db:migrate
npm --workspace @minka/registration-service run db:migrate
npm --workspace @minka/reputation-service run db:migrate
npm --workspace @minka/notifications-service run db:migrate
npm --workspace apps/api run db:seed

if [[ "${COVERAGE:-0}" == 1 ]]; then
  node --experimental-test-coverage --test apps/api/test/sprint3-events.integration.mjs
else
  node --test apps/api/test/sprint3-events.integration.mjs
fi
