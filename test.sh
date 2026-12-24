#!/bin/sh
# Run every suite. Integration and browser tests need the lab (lab/up.sh); they skip otherwise.
set -e
cd "$(dirname "$0")"
echo "== PHP unit";        vendor/bin/phpunit
echo "== client unit";     (cd client && npx tsc --noEmit && npx vitest run)
echo "== sync lab";        [ -d /srv/lab/cypht ] && lab/sync.sh || true
# Browser tests mark mail read; start every run from the same seeded mailboxes.
echo "== reseed lab";      [ -d /srv/lab/cypht ] && python3 lab/seed.py >/dev/null || true
echo "== integration";     python3 -m pytest -q tests/integration
echo "== upstream repro"; python3 -m pytest -q tests/upstream
echo "== browser";         python3 -m pytest -q tests/e2e
