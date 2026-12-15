#!/usr/bin/env bash
# TEST hygiene: back up and remove synthetic e2e / QA data (e2e-*@example.test, *@example.invalid).
# Usage: scripts/test-env/cleanup-e2e.sh [hours=0] [--dry-run]
# Needs C2B_SUPABASE_ACCESS_TOKEN (Management API). Refuses PROD. Backup JSON goes to $C2B_BACKUP_DIR
# (default /workspace/c2b-arch/backups). Notification rows (log-only e-mails) are counted, not backed up.
set -euo pipefail
REF="${C2B_TEST_REF:-qxymtmbdtlsuiuknpizl}"
[ "$REF" != "kcctcxoqtairukyjxblm" ] || { echo "refusing to touch PROD"; exit 1; }
HOURS="${1:-0}"; DRY=false; [ "${2:-}" = "--dry-run" ] && DRY=true
cd "$(dirname "$0")/../.."
q() { jq -n --arg q "$1" '{query:$q}' | curl -fsS -X POST -H "Authorization: Bearer $C2B_SUPABASE_ACCESS_TOKEN" \
  -H 'Content-Type: application/json' "https://api.supabase.com/v1/projects/$REF/database/query" -d @-; }
q "$(cat supabase/seed/test_cleanup_fn.sql)" >/dev/null
if [ "$DRY" = false ]; then
  DIR="${C2B_BACKUP_DIR:-/workspace/c2b-arch/backups}"; mkdir -p "$DIR"
  OUT="$DIR/test-e2e-cleanup-$(date -u +%Y%m%dT%H%M%SZ).json"
  q "$(cat scripts/test-env/cleanup_backup.sql)" > "$OUT"; chmod 600 "$OUT"
  echo "backup: $OUT ($(wc -c < "$OUT") bytes)"
fi
q "select public.c2b_test_cleanup($HOURS, $DRY) as result;" | jq -c '.[0].result'
