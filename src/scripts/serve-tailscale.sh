#!/bin/sh
# Run on the machine that hosts the backend (the MacBook Air).
# Serves the FastAPI backend on this machine's Tailscale address only, so other
# devices on the venue Wi-Fi can't reach it; teammates on the tailnet can.
#
#   sh src/scripts/serve-tailscale.sh
#
# Then on the camera machine set API_TARGET=http://<printed address> in .env.local
# and run the client (cd src/client && npm run dev).
set -e

IP=$(tailscale ip -4 2>/dev/null | head -1)
if [ -z "$IP" ]; then
  echo "Tailscale is not connected. Open the Tailscale app and sign in, then try again." >&2
  exit 1
fi

PORT=${PORT:-5181}
cd "$(dirname "$0")/../server"
echo "Backend on http://$IP:$PORT  (set API_TARGET=http://$IP:$PORT on the camera machine)"
exec uv run uvicorn app.main:app --host "$IP" --port "$PORT"
