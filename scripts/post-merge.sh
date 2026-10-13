#!/bin/bash
set -e

npm install --no-audit --no-fund
echo "Source/production database migrations skipped. Prepare the isolated setup-only launch; production schema changes require approved Publish."
