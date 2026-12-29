#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

# Reuse the isolated database setup, migrations, and synthetic API seed unless
# the caller already ran the integration step in this same job/container.
if [[ "${SKIP_S3_INTEGRATION:-0}" != "1" ]]; then
  npm run test:s3:integration
fi

export DATABASE_URL='postgresql://minka_s3_test:minka_s3_test_only@127.0.0.1:55432/s3_blockers_api?schema=public'
export GOOGLE_CLIENT_ID=''
export GOOGLE_CLIENT_SECRET=''
export GEMINI_API_KEY=''
export GMAIL_ACCESS_TOKEN=''
export GMAIL_REFRESH_TOKEN=''
export IDENTITY_SERVICE_URL=''
export REGISTRATION_SERVICE_URL=''
export REPUTATION_SERVICE_URL=''
export NOTIFICATIONS_SERVICE_URL=''
export MINKA_EVALUATION_URL=''
export MINKA_EVALUATION_TOKEN=''
export MINKA_EVALUATION_CALLBACK_TOKEN=''
export MINKA_NOTIFICATIONS_URL=''
export MINKA_NOTIFICATIONS_TOKEN=''

npm --workspace apps/web run test:e2e -- "$@"
