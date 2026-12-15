#!/usr/bin/env bash
# Seeds the TEST project with synthetic demo data. Refuses to run against PROD.
# Needs C2B_SUPABASE_ACCESS_TOKEN (Management API) and C2B_DEMO_ACCOUNTS_FILE.
set -euo pipefail
REF="${C2B_TEST_REF:-qxymtmbdtlsuiuknpizl}"
[ "$REF" != "kcctcxoqtairukyjxblm" ] || { echo "refusing to seed PROD"; exit 1; }
cd "$(dirname "$0")/../.."
python3 scripts/test-env/seed_demo_users.py
SQL=$( { echo "begin; set local c2b.allow_demo_seed = 'yes';"; cat supabase/seed/test_demo.sql; cat supabase/seed/test_demo_support.sql; cat supabase/seed/test_demo_leads.sql; cat supabase/seed/test_cleanup_fn.sql; echo "commit;"; } )
jq -n --arg q "$SQL" '{query:$q}' | curl -fsS -X POST -H "Authorization: Bearer $C2B_SUPABASE_ACCESS_TOKEN" \
  -H 'Content-Type: application/json' "https://api.supabase.com/v1/projects/$REF/database/query" -d @- >/dev/null
echo "TEST seeded ($REF)"
