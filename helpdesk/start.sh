#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

web_port=${HELPDESK_WEB_PORT:-5180}
api_port=${HELPDESK_API_PORT:-5081}
export ConnectionStrings__Helpdesk="Host=127.0.0.1;Port=5433;Database=helpdesk;Username=helpdesk;Password=helpdesk_local"
export DemoMode=true
export HELPDESK_API_URL="http://127.0.0.1:$api_port"
export SecureCookies=false
if [[ ${CODESPACES:-false} == true ]]; then
    export SecureCookies=true
    export __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="${CODESPACE_NAME}-$web_port.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
fi

docker compose up -d --wait
dotnet build server/Helpdesk.csproj
npm --prefix web ci

dotnet server/bin/Debug/net10.0/Helpdesk.dll --urls "$HELPDESK_API_URL" &
api_pid=$!
web_pid=
cleanup() {
    kill "$api_pid" 2>/dev/null || true
    if [[ -n "$web_pid" ]]; then kill "$web_pid" 2>/dev/null || true; fi
    wait 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for ((attempt = 0; attempt < 60; attempt++)); do
    if curl --noproxy '*' -fsS --max-time 2 "$HELPDESK_API_URL/api/demo" >/dev/null 2>&1; then break; fi
    if ! kill -0 "$api_pid" 2>/dev/null; then echo 'The API exited before starting.' >&2; exit 1; fi
    sleep 0.5
done
if (( attempt == 60 )); then echo 'The API did not start in time.' >&2; exit 1; fi

echo "Open forwarded port $web_port in Codespaces, or http://localhost:$web_port locally."
(cd web && exec node node_modules/vite/bin/vite.js --host 0.0.0.0 --port "$web_port" --strictPort) &
web_pid=$!
wait -n "$api_pid" "$web_pid"
