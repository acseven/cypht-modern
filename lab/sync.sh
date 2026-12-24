#!/bin/sh
# LAB: copy the module into the lab Cypht and regenerate its config.
set -e
CYPHT=${CYPHT:-/srv/lab/cypht}
rm -rf "$CYPHT/modules/api_json"
cp -r "$(dirname "$0")/../modules/api_json" "$CYPHT/modules/api_json"
cd "$CYPHT" && php scripts/config_gen.php >/dev/null
# The new config has a new random SITE_ID, and php -S (opcache, revalidate_freq=2) keeps serving the old one for up to 2 s.
# A session that starts in that window gets a page key the next request rejects ({"status":"not callable"}).
# Wait the window out, then touch the server once so every later session starts on the new config.
sleep 3; curl -s -o /dev/null http://127.0.0.1:8080/ || true
echo "synced api_json into $CYPHT"
