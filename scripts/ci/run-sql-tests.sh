#!/usr/bin/env bash
# Runs every supabase/tests/*.sql file in its own transaction (rolled back).
# A test fails by raising an exception; psql stops on the first error.
set -euo pipefail
: "${PGURL:?set PGURL}"
shopt -s nullglob
files=(supabase/tests/*.sql)
[ ${#files[@]} -gt 0 ] || { echo "no SQL tests"; exit 0; }
for f in "${files[@]}"; do
  echo "== $f"
  { echo "begin;"; cat "$f"; echo; echo "rollback;"; } | psql "$PGURL" -v ON_ERROR_STOP=1 -q -X
done
echo "all SQL tests passed (${#files[@]} files)"
