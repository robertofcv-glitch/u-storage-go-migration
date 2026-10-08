#!/bin/bash
set -e

npm install --no-audit --no-fund
if [[ "${MIGRATION_MODE:-}" == "true" || "${NODE_ENV:-}" == "production" || "${REPLIT_DEPLOYMENT:-}" == "1" ]]; then
  echo "Database migrations skipped: migration isolation or production runtime."
else
  npm run db:migrate
fi
