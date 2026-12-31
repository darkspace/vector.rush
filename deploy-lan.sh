#!/usr/bin/env bash
# ==============================================================================
# vector.rush Production Deployment Script
# Builds the local TypeScript project and deploys the runtime bundle over SSH
# to a 24/7 Linux server on your LAN, preserving the remote leaderboard data
# and managing the server as a 24/7 systemd service.
#
# Usage:
#   ./deploy-lan.sh [options] <user@remote-ip> [port] [remote-dir]
#
# Options:
#   --logs, -l, -f            View and stream live server logs in realtime (Ctrl+C to exit)
#   --restart, -r             Restart remote systemd service without deploying files
#   --clear-leaderboard, -c   Clear remote leaderboard data (stops server, deletes
#                             data/leaderboard.json, restarts server)
#   --deploy                  Perform full deploy (default when no action flag is specified)
#   --inactivity-minutes <m>  Inactivity ejection timeout in minutes; 0 disables (default: 0)
#   -h, --help                Show this help message
#
# Examples:
#   ./deploy-lan.sh user@server
#   ./deploy-lan.sh --logs user@server
#   ./deploy-lan.sh -l user@server
#   ./deploy-lan.sh user@server 8000 /opt/vector-rush
#   ./deploy-lan.sh --restart user@server
#   ./deploy-lan.sh --clear-leaderboard user@server
#   ./deploy-lan.sh user@server --clear-leaderboard --deploy
# ==============================================================================

set -euo pipefail

SERVICE_NAME="vector-rush"
SERVER_PORT="8000"
REMOTE_DIR="/opt/vector-rush"
INACTIVITY_MINUTES="${INACTIVITY_MINUTES:-0}"

OPT_LOGS=false
OPT_RESTART=false
OPT_CLEAR_LEADERBOARD=false
OPT_DEPLOY=false

POSITIONAL_ARGS=()

show_help() {
	cat <<EOF
vector.rush Server Management & Deployment Script

Usage:
  $0 [options] <user@remote-host> [port] [remote-dir]

Options:
  -l, --logs, -f             View and stream live server logs in realtime (Ctrl+C to exit)
  -r, --restart              Restart the remote server service only (no build or file sync)
  -c, --clear-leaderboard    Clear leaderboard data (stops server, removes
                             data/leaderboard.json, and restarts server)
      --deploy               Perform full build, file sync, and deployment (default)
      --inactivity-minutes <min>  Inactivity ejection timeout in minutes; 0 disables (default: $INACTIVITY_MINUTES)
  -h, --help                 Show this help message

Arguments:
  <user@remote-host>         SSH target (e.g. user@server)
  [port]                     Server port (default: 8000)
  [remote-dir]               Remote installation directory (default: /opt/vector-rush)

Examples:
  $0 user@server                          # Full build & deployment
  $0 --logs user@server                   # View & stream live server logs in realtime
  $0 -l user@server                       # Same as above
  $0 --restart user@server                # Restart server service
  $0 --restart --logs user@server         # Restart server and tail logs
  $0 --clear-leaderboard user@server      # Wipe leaderboard & restart
  $0 user@server --clear-leaderboard      # Same as above
  $0 user@server --clear-leaderboard --deploy  # Deploy fresh build & wipe leaderboard
  $0 user@server --deploy --logs          # Deploy fresh build & tail logs
EOF
}

while [[ $# -gt 0 ]]; do
	case "$1" in
		-l|--log|--logs|-f|--follow)
			OPT_LOGS=true
			shift
			;;
		-r|--restart)
			OPT_RESTART=true
			shift
			;;
		-c|--clear-leaderboard|--reset-leaderboard)
			OPT_CLEAR_LEADERBOARD=true
			shift
			;;
		--deploy)
			OPT_DEPLOY=true
			shift
			;;
		--inactivity-minutes)
			INACTIVITY_MINUTES="$2"
			shift 2
			;;
		-h|--help)
			show_help
			exit 0
			;;
		-*)
			echo "Error: Unknown option '$1'" >&2
			echo "" >&2
			show_help >&2
			exit 1
			;;
		*)
			POSITIONAL_ARGS+=("$1")
			shift
			;;
	esac
done

if [ ${#POSITIONAL_ARGS[@]} -lt 1 ]; then
	show_help
	exit 1
fi

REMOTE_TARGET="${POSITIONAL_ARGS[0]}"

if [ ${#POSITIONAL_ARGS[@]} -ge 2 ]; then
	arg2="${POSITIONAL_ARGS[1]}"
	if [[ "$arg2" =~ ^[0-9]+$ ]]; then
		SERVER_PORT="$arg2"
		if [ ${#POSITIONAL_ARGS[@]} -ge 3 ]; then
			REMOTE_DIR="${POSITIONAL_ARGS[2]}"
		fi
	else
		REMOTE_DIR="$arg2"
	fi
fi

if [ "$OPT_RESTART" = true ] && [ "$OPT_CLEAR_LEADERBOARD" = true ]; then
	echo "Error: Cannot combine --restart and --clear-leaderboard (clearing the leaderboard automatically restarts the server)." >&2
	exit 1
fi

if [ "$OPT_RESTART" = true ] && [ "$OPT_DEPLOY" = true ]; then
	echo "Error: Cannot combine --restart and --deploy (deployment already includes a service restart)." >&2
	exit 1
fi

# ------------------------------------------------------------------------------
# Action 1: View Remote Logs Only
# ------------------------------------------------------------------------------
if [ "$OPT_LOGS" = true ] && [ "$OPT_DEPLOY" = false ] && [ "$OPT_RESTART" = false ] && [ "$OPT_CLEAR_LEADERBOARD" = false ]; then
	echo "==> Streaming live logs for service '$SERVICE_NAME' on $REMOTE_TARGET (Ctrl+C to stop)..."
	ssh -t "$REMOTE_TARGET" "journalctl -u \"$SERVICE_NAME\" -n 100 -f || sudo journalctl -u \"$SERVICE_NAME\" -n 100 -f"
	exit 0
fi

# ------------------------------------------------------------------------------
# Action 2: Restart Remote Service Only
# ------------------------------------------------------------------------------
if [ "$OPT_RESTART" = true ]; then
	echo "==> Restarting systemd service '$SERVICE_NAME' on $REMOTE_TARGET..."
	ssh -t "$REMOTE_TARGET" "bash -c '
		set -euo pipefail
		echo \"--> Restarting $SERVICE_NAME...\"
		sudo systemctl restart \"$SERVICE_NAME\"
		sudo systemctl status \"$SERVICE_NAME\" --no-pager -l
	'"
	echo ""
	echo "==> Service '$SERVICE_NAME' restarted successfully on $REMOTE_TARGET."
	if [ "$OPT_LOGS" = true ]; then
		echo "==> Streaming live logs for service '$SERVICE_NAME' on $REMOTE_TARGET (Ctrl+C to stop)..."
		ssh -t "$REMOTE_TARGET" "journalctl -u \"$SERVICE_NAME\" -n 50 -f || sudo journalctl -u \"$SERVICE_NAME\" -n 50 -f"
	else
		echo "    View live logs anytime with: $0 --logs $REMOTE_TARGET"
	fi
	exit 0
fi

# ------------------------------------------------------------------------------
# Action 3: Clear Leaderboard Only (Stop -> Delete -> Start)
# ------------------------------------------------------------------------------
if [ "$OPT_CLEAR_LEADERBOARD" = true ] && [ "$OPT_DEPLOY" = false ]; then
	echo "==> Clearing leaderboard on $REMOTE_TARGET..."
	echo "    Remote directory: $REMOTE_DIR"
	echo "    Service name:     $SERVICE_NAME"
	ssh -t "$REMOTE_TARGET" "bash -c '
		set -euo pipefail
		echo \"--> [1/3] Stopping $SERVICE_NAME...\"
		sudo systemctl stop \"$SERVICE_NAME\"

		echo \"--> [2/3] Deleting $REMOTE_DIR/data/leaderboard.json...\"
		sudo rm -f \"$REMOTE_DIR/data/leaderboard.json\"

		echo \"--> [3/3] Starting $SERVICE_NAME...\"
		sudo systemctl start \"$SERVICE_NAME\"
		sudo systemctl status \"$SERVICE_NAME\" --no-pager -l
	'"
	echo ""
	echo "==> Leaderboard cleared and service '$SERVICE_NAME' restarted successfully on $REMOTE_TARGET."
	if [ "$OPT_LOGS" = true ]; then
		echo "==> Streaming live logs for service '$SERVICE_NAME' on $REMOTE_TARGET (Ctrl+C to stop)..."
		ssh -t "$REMOTE_TARGET" "journalctl -u \"$SERVICE_NAME\" -n 50 -f || sudo journalctl -u \"$SERVICE_NAME\" -n 50 -f"
	else
		echo "    View live logs anytime with: $0 --logs $REMOTE_TARGET"
	fi
	exit 0
fi

# ------------------------------------------------------------------------------
# Action 3: Full Deploy (Build -> Rsync -> Dependencies & Service Setup -> Restart)
# ------------------------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1 && [ -x "$HOME/.local/bin/node" ]; then
	export PATH="$HOME/.local/bin:$PATH"
fi

needs_build() {
	if [ ! -f "$SCRIPT_DIR/dist/server/server.js" ] || \
	   [ ! -f "$SCRIPT_DIR/public/index.html" ] || \
	   [ ! -d "$SCRIPT_DIR/public/js" ] || \
	   [ ! -d "$SCRIPT_DIR/public/assets/meshes" ]; then
		return 0
	fi
	if [ -n "$(find "$SCRIPT_DIR/src" "$SCRIPT_DIR/assets" "$SCRIPT_DIR/tsconfig.json" "$SCRIPT_DIR/tsconfig.client.json" "$SCRIPT_DIR/tsconfig.server.json" "$SCRIPT_DIR/vite.config.ts" \( -newer "$SCRIPT_DIR/dist/server/server.js" -o -newer "$SCRIPT_DIR/public/index.html" \) -print -quit 2>/dev/null)" ]; then
		return 0
	fi
	return 1
}

if needs_build; then
	echo "==> [1/4] Building local TypeScript project & public bundle in $SCRIPT_DIR..."
	npm run build
else
	echo "==> [1/4] Local build (public/ and dist/) is up to date."
fi

echo "==> [2/4] Preparing remote directory ($REMOTE_DIR) on $REMOTE_TARGET..."
if [[ "$REMOTE_TARGET" == *@* ]]; then
	REMOTE_USER="${REMOTE_TARGET%@*}"
else
	REMOTE_USER="$(ssh "$REMOTE_TARGET" 'id -un')"
fi
if [ -z "$REMOTE_USER" ]; then
	echo "Error: Could not determine remote user for '$REMOTE_TARGET'." >&2
	exit 1
fi
ssh -t "$REMOTE_TARGET" "if [ ! -d '$REMOTE_DIR' ] || [ ! -w '$REMOTE_DIR' ]; then sudo mkdir -p '$REMOTE_DIR/data' && sudo chown -R '$REMOTE_USER:$REMOTE_USER' '$REMOTE_DIR'; else mkdir -p '$REMOTE_DIR/data'; fi"

echo "==> [3/4] Syncing runtime files (public/ & dist/) to $REMOTE_TARGET:$REMOTE_DIR..."
# Note: excludes 'data/leaderboard.json' so production high scores are preserved across deployments
# unless --clear-leaderboard was explicitly passed.
rsync -avzc --delete \
	--exclude 'node_modules/' \
	--exclude 'data/leaderboard.json' \
	--exclude '.git*' \
	"$SCRIPT_DIR/package.json" \
	"$SCRIPT_DIR/package-lock.json" \
	"$SCRIPT_DIR/public" \
	"$SCRIPT_DIR/dist" \
	"$REMOTE_TARGET:$REMOTE_DIR/"

echo "==> [4/4] Installing production dependencies and restarting systemd service ($SERVICE_NAME)..."
ssh -t "$REMOTE_TARGET" "bash -c '
	set -euo pipefail
	cd \"$REMOTE_DIR\"
	npm install --omit=dev --no-audit --no-fund

	SERVICE_FILE=\"/etc/systemd/system/${SERVICE_NAME}.service\"
	sudo tee \"\$SERVICE_FILE\" > /dev/null <<EOF
[Unit]
Description=vector.rush Multiplayer Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$REMOTE_USER
WorkingDirectory=$REMOTE_DIR
Environment=NODE_ENV=production
Environment=PORT=$SERVER_PORT
Environment=INACTIVITY_TIMEOUT_MINUTES=$INACTIVITY_MINUTES
ExecStart=/usr/bin/env node $REMOTE_DIR/dist/server/server.js
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

	sudo systemctl daemon-reload
	sudo systemctl enable \"$SERVICE_NAME\"

	if [ \"$OPT_CLEAR_LEADERBOARD\" = true ]; then
		echo \"--> Stopping service to clear leaderboard...\"
		sudo systemctl stop \"$SERVICE_NAME\" || true
		echo \"--> Deleting leaderboard file ($REMOTE_DIR/data/leaderboard.json)...\"
		sudo rm -f \"$REMOTE_DIR/data/leaderboard.json\"
	fi

	sudo systemctl restart \"$SERVICE_NAME\"
	sudo systemctl status \"$SERVICE_NAME\" --no-pager -l
'"

echo ""
if [ "$OPT_CLEAR_LEADERBOARD" = true ]; then
	echo "==> Deployment complete and leaderboard cleared! Server is running 24/7 on $REMOTE_TARGET (port $SERVER_PORT)."
else
	echo "==> Deployment complete! Server is running 24/7 on $REMOTE_TARGET (port $SERVER_PORT)."
fi

if [ "$OPT_LOGS" = true ]; then
	echo "==> Streaming live logs for service '$SERVICE_NAME' on $REMOTE_TARGET (Ctrl+C to stop)..."
	ssh -t "$REMOTE_TARGET" "journalctl -u \"$SERVICE_NAME\" -n 50 -f || sudo journalctl -u \"$SERVICE_NAME\" -n 50 -f"
else
	echo "    View live logs anytime with: $0 --logs $REMOTE_TARGET"
fi
