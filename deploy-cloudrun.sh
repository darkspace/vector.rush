#!/usr/bin/env bash
# ==============================================================================
# vector.rush Cloud Deployment Script (Firebase Hosting CDN + Regional Cloud Run)
#
# Architecture:
#   - Frontend (`public/` + `/servers.json`) -> Firebase Hosting global CDN
#     (https://vector-rush-server.web.app)
#   - Authoritative Game Server (`dist/server/` -> `wss://` + `/api/*`) ->
#     Google Cloud Run (supports multi-region NA / Europe / Asia deployments)
#
# Usage:
#   ./deploy-cloudrun.sh [options]
#
# Options:
#   --deploy                  Deploy both Cloud Run server and Firebase Hosting (default)
#   --server-only             Deploy only the Cloud Run WebSocket/API simulation server
#   --frontend-only           Deploy only the static frontend (`public/` + `regions.json`)
#                             to Firebase Hosting CDN
#   --project <project-id>    Google Cloud Project ID (default: active gcloud project)
#   --region <region>         Cloud Run region (default: us-central1)
#   --service <name>          Cloud Run service name (default: vector-rush)
#   --site <site-id>          Firebase Hosting site ID (default: vector-rush-server)
#   --bucket <bucket-name>    Mount a GCS bucket at /mnt/data to persist leaderboard.json
#                             (default: vector-rush-server-data)
#   --min-instances <count>   Minimum instances (default: 0 for scale-to-zero; 1 for always-warm)
#   --cpu <vcpus>             vCPU allocation (default: 2)
#   --memory <mem>            Memory allocation (default: 1Gi)
#   --inactivity-minutes <m>  Inactivity ejection timeout in minutes; 0 disables (default: 20)
#   --setup-apis              Enable required GCP/Firebase APIs and create GCS bucket if missing
#   --logs, -l, -f            Stream live Cloud Run server logs
#   --restart, -r             Trigger a fresh Cloud Run revision restart
#   --clear-leaderboard, -c   Clear remote leaderboard data and restart the Cloud Run service
#   -h, --help                Show this help message
#
# Examples:
#   ./deploy-cloudrun.sh                                          # Deploy Cloud Run + Firebase Hosting
#   ./deploy-cloudrun.sh --frontend-only                          # Fast static frontend + regions.json deploy
#   ./deploy-cloudrun.sh --server-only                            # Deploy Cloud Run server only
#   ./deploy-cloudrun.sh --region europe-west1 \
#     --bucket vector-rush-eu-data --setup-apis --server-only     # Spin up a Europe Cloud Run server
#   ./deploy-cloudrun.sh --logs                                   # Stream live Cloud Run logs
#   ./deploy-cloudrun.sh --restart                                # Restart Cloud Run instance
# ==============================================================================

set -euo pipefail

SERVICE_NAME="${SERVICE_NAME:-vector-rush}"
FIREBASE_SITE="${FIREBASE_SITE:-vector-rush-server}"
REGION="${REGION:-us-central1}"
PROJECT_ID="${PROJECT_ID:-}"
BUCKET_NAME="${BUCKET_NAME:-vector-rush-server-data}"
CPU="${CPU:-2}"
MEMORY="${MEMORY:-1Gi}"
CONCURRENCY="${CONCURRENCY:-250}"
MIN_INSTANCES="${MIN_INSTANCES:-0}"
MAX_INSTANCES="${MAX_INSTANCES:-1}"
TIMEOUT="${TIMEOUT:-3600}"
INACTIVITY_MINUTES="${INACTIVITY_MINUTES:-20}"

OPT_DEPLOY=false
OPT_SERVER_ONLY=false
OPT_FRONTEND_ONLY=false
OPT_LOGS=false
OPT_RESTART=false
OPT_CLEAR_LEADERBOARD=false
OPT_SETUP_APIS=false

show_help() {
	cat <<EOF
vector.rush Cloud Deployment Script (Firebase Hosting CDN + Regional Cloud Run)

Usage:
  $0 [options]

Options:
  --deploy                    Deploy both Cloud Run server and Firebase Hosting (default)
  --server-only               Deploy only the Cloud Run WebSocket/API server
  --frontend-only             Deploy only public/ + regions.json to Firebase Hosting CDN
  --project <project-id>      GCP Project ID (defaults to active 'gcloud config get-value project')
  --region <region>           Cloud Run region (default: $REGION)
  --service <name>            Cloud Run service name (default: $SERVICE_NAME)
  --site <site-id>            Firebase Hosting site ID (default: $FIREBASE_SITE)
  --bucket <bucket-name>      Mount a GCS bucket to persist leaderboard.json (default: $BUCKET_NAME)
  --min-instances <0|1>       Min instances: 0 scales to zero when idle (default), 1 keeps warm 24/7
  --cpu <count>               vCPUs for main thread + worker pool (default: $CPU)
  --memory <size>             Memory limit (default: $MEMORY)
  --inactivity-minutes <min>  Inactivity ejection timeout in minutes; 0 disables (default: $INACTIVITY_MINUTES)
  --setup-apis                Enable required GCP & Firebase APIs (and create --bucket if missing)
  -l, --logs, -f              Stream live Cloud Run service logs
  -r, --restart               Restart the Cloud Run service (roll out a fresh revision)
  -c, --clear-leaderboard     Clear leaderboard data (deletes GCS leaderboard.json if --bucket is
                              provided) and restart the service
  -h, --help                  Show this help message

Examples:
  $0                                                              # Full deploy (Cloud Run + Firebase Hosting)
  $0 --frontend-only                                              # Fast static frontend / regions.json update
  $0 --server-only                                                # Update Cloud Run simulation server only
  $0 --region asia-northeast1 --bucket vr-asia-data --setup-apis --server-only
  $0 --logs                                                       # Stream live Cloud Run logs
EOF
}

while [[ $# -gt 0 ]]; do
	case "$1" in
		--deploy)
			OPT_DEPLOY=true
			shift
			;;
		--server-only)
			OPT_SERVER_ONLY=true
			shift
			;;
		--frontend-only|--hosting-only)
			OPT_FRONTEND_ONLY=true
			shift
			;;
		--project|-p)
			PROJECT_ID="$2"
			shift 2
			;;
		--region)
			REGION="$2"
			shift 2
			;;
		--service|-s)
			SERVICE_NAME="$2"
			shift 2
			;;
		--site)
			FIREBASE_SITE="$2"
			shift 2
			;;
		--bucket|-b)
			BUCKET_NAME="$2"
			shift 2
			;;
		--min-instances)
			MIN_INSTANCES="$2"
			shift 2
			;;
		--cpu)
			CPU="$2"
			shift 2
			;;
		--memory)
			MEMORY="$2"
			shift 2
			;;
		--inactivity-minutes)
			INACTIVITY_MINUTES="$2"
			shift 2
			;;
		--setup-apis)
			OPT_SETUP_APIS=true
			shift
			;;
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
		-h|--help)
			show_help
			exit 0
			;;
		*)
			echo "Error: Unknown option '$1'" >&2
			echo "" >&2
			show_help >&2
			exit 1
			;;
	esac
done

if [ "$OPT_SERVER_ONLY" = true ] && [ "$OPT_FRONTEND_ONLY" = true ]; then
	echo "Error: Cannot combine --server-only and --frontend-only (omit both to deploy both)." >&2
	exit 1
fi

if ! command -v node >/dev/null 2>&1 && [ -x "$HOME/.local/bin/node" ]; then
	export PATH="$HOME/.local/bin:$PATH"
fi

if ! command -v gcloud >/dev/null 2>&1 && [ -x "$HOME/google-cloud-sdk/bin/gcloud" ]; then
	export PATH="$HOME/google-cloud-sdk/bin:$PATH"
fi

if ! command -v gcloud >/dev/null 2>&1; then
	echo "Error: 'gcloud' CLI is not installed or not in PATH." >&2
	echo "Install it from: https://cloud.google.com/sdk/docs/install" >&2
	exit 1
fi

if [ -z "$PROJECT_ID" ]; then
	PROJECT_ID="$(gcloud config get-value project 2>/dev/null || true)"
fi

if [ -z "$PROJECT_ID" ] || [ "$PROJECT_ID" = "(unset)" ]; then
	echo "Error: No Google Cloud project specified and no active gcloud project found." >&2
	echo "Run: gcloud config set project <PROJECT_ID>  or pass --project <PROJECT_ID>" >&2
	exit 1
fi

GCLOUD_COMMON_ARGS=(--project "$PROJECT_ID" --region "$REGION")
FRONTEND_URL="https://${FIREBASE_SITE}.web.app"

if [ "$OPT_SERVER_ONLY" = true ] || [ "$OPT_FRONTEND_ONLY" = true ]; then
	OPT_DEPLOY=true
fi

# Default to deploy if no specific action flag was given
if [ "$OPT_DEPLOY" = false ] && [ "$OPT_LOGS" = false ] && [ "$OPT_RESTART" = false ] && [ "$OPT_CLEAR_LEADERBOARD" = false ] && [ "$OPT_SETUP_APIS" = false ]; then
	OPT_DEPLOY=true
fi

# ------------------------------------------------------------------------------
# Optional Step: Enable APIs & Create GCS Bucket
# ------------------------------------------------------------------------------
if [ "$OPT_SETUP_APIS" = true ]; then
	echo "==> Enabling required Google Cloud & Firebase APIs for project '$PROJECT_ID'..."
	gcloud services enable \
		run.googleapis.com \
		cloudbuild.googleapis.com \
		artifactregistry.googleapis.com \
		storage.googleapis.com \
		firebase.googleapis.com \
		firebasehosting.googleapis.com \
		--project "$PROJECT_ID"

	if [ -n "$BUCKET_NAME" ]; then
		if gcloud storage buckets describe "gs://$BUCKET_NAME" --project "$PROJECT_ID" >/dev/null 2>&1; then
			echo "==> GCS bucket 'gs://$BUCKET_NAME' already exists."
		else
			echo "==> Creating GCS bucket 'gs://$BUCKET_NAME' in region '$REGION'..."
			gcloud storage buckets create "gs://$BUCKET_NAME" \
				--project "$PROJECT_ID" \
				--location "$REGION" \
				--uniform-bucket-level-access
			if [ -f "data/leaderboard.json" ]; then
				echo "==> Seeding initial data/leaderboard.json into 'gs://$BUCKET_NAME/leaderboard.json'..."
				gcloud storage cp "data/leaderboard.json" "gs://$BUCKET_NAME/leaderboard.json" --project "$PROJECT_ID"
			fi
		fi
	fi

	if [ "$OPT_LOGS" = false ] && [ "$OPT_RESTART" = false ] && [ "$OPT_CLEAR_LEADERBOARD" = false ]; then
		OPT_DEPLOY=true
	fi
fi

# ------------------------------------------------------------------------------
# Action: View Logs Only
# ------------------------------------------------------------------------------
if [ "$OPT_LOGS" = true ] && [ "$OPT_DEPLOY" = false ] && [ "$OPT_RESTART" = false ] && [ "$OPT_CLEAR_LEADERBOARD" = false ]; then
	echo "==> Streaming live Cloud Run logs for '$SERVICE_NAME' in $REGION (Ctrl+C to stop)..."
	gcloud beta run services logs tail "$SERVICE_NAME" "${GCLOUD_COMMON_ARGS[@]}" || \
		gcloud run services logs read "$SERVICE_NAME" "${GCLOUD_COMMON_ARGS[@]}" --limit 100
	exit 0
fi

# ------------------------------------------------------------------------------
# Action: Clear Leaderboard
# ------------------------------------------------------------------------------
if [ "$OPT_CLEAR_LEADERBOARD" = true ]; then
	if [ -n "$BUCKET_NAME" ]; then
		echo "==> Removing persistent leaderboard file gs://$BUCKET_NAME/leaderboard.json..."
		gcloud storage rm -f "gs://$BUCKET_NAME/leaderboard.json" --project "$PROJECT_ID" 2>/dev/null || true
	fi
	if [ "$OPT_DEPLOY" = false ]; then
		OPT_RESTART=true
	fi
fi

# ------------------------------------------------------------------------------
# Action: Restart Service Only
# ------------------------------------------------------------------------------
if [ "$OPT_RESTART" = true ] && [ "$OPT_DEPLOY" = false ]; then
	echo "==> Restarting Cloud Run service '$SERVICE_NAME' in $REGION (rolling out new revision)..."
	gcloud run services update "$SERVICE_NAME" \
		"${GCLOUD_COMMON_ARGS[@]}" \
		--update-env-vars "RESTART_EPOCH=$(date +%s)"
	echo "==> Service '$SERVICE_NAME' restarted."
	if [ "$OPT_LOGS" = true ]; then
		gcloud beta run services logs tail "$SERVICE_NAME" "${GCLOUD_COMMON_ARGS[@]}"
	fi
	exit 0
fi

# ------------------------------------------------------------------------------
# Action: Deployment (Cloud Run Server + Firebase Hosting Static Frontend)
# ------------------------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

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
	echo "==> [Build] Building local TypeScript server + client & public bundle..."
	npm run build
else
	echo "==> [Build] Local build verified (up to date)."
fi

SERVICE_URL=""

if [ "$OPT_FRONTEND_ONLY" = false ]; then
	echo "==> [Cloud Run] Deploying simulation server '$SERVICE_NAME' (project: $PROJECT_ID, region: $REGION, inactivity: ${INACTIVITY_MINUTES}m)..."
	ENV_VARS="NODE_ENV=production,SERVER_REGION=$REGION,FRONTEND_URL=$FRONTEND_URL,INACTIVITY_TIMEOUT_MINUTES=$INACTIVITY_MINUTES"
	DEPLOY_ARGS=(
		"$SERVICE_NAME"
		--source .
		--quiet
		"${GCLOUD_COMMON_ARGS[@]}"
		--allow-unauthenticated
		--execution-environment gen2
		--cpu "$CPU"
		--memory "$MEMORY"
		--concurrency "$CONCURRENCY"
		--min-instances "$MIN_INSTANCES"
		--max-instances "$MAX_INSTANCES"
		--timeout "$TIMEOUT"
	)

	if [ -n "$BUCKET_NAME" ]; then
		echo "    Mounting GCS bucket 'gs://$BUCKET_NAME' at /mnt/data for persistent leaderboard & private rooms..."
		ENV_VARS="${ENV_VARS},LEADERBOARD_FILE=/mnt/data/leaderboard.json,PRIVATE_ROOMS_DIR=/mnt/data/rooms"
		DEPLOY_ARGS+=(
			--add-volume "name=leaderboard-vol,type=cloud-storage,bucket=$BUCKET_NAME"
			--add-volume-mount "volume=leaderboard-vol,mount-path=/mnt/data"
		)
	fi

	DEPLOY_ARGS+=(--set-env-vars "$ENV_VARS")

	gcloud run deploy "${DEPLOY_ARGS[@]}"
	SERVICE_URL="$(gcloud run services describe "$SERVICE_NAME" "${GCLOUD_COMMON_ARGS[@]}" --format='value(status.url)' 2>/dev/null || true)"
fi

if [ "$OPT_SERVER_ONLY" = false ]; then
	echo "==> [Firebase Hosting] Deploying static frontend (public/ + regions.json) to https://${FIREBASE_SITE}.web.app..."
	node "$SCRIPT_DIR/scripts/deploy-firebase-hosting.mjs" \
		--project "$PROJECT_ID" \
		--site "$FIREBASE_SITE" \
		--public-dir "$SCRIPT_DIR/public" \
		--regions-file "$SCRIPT_DIR/regions.json"
fi

echo ""
echo "==> Deployment complete!"
if [ "$OPT_SERVER_ONLY" = false ]; then
	echo "    Frontend (Firebase CDN): $FRONTEND_URL"
fi
if [ "$OPT_FRONTEND_ONLY" = false ] && [ -n "$SERVICE_URL" ]; then
	echo "    Game Server ($REGION):   $SERVICE_URL"
fi
if [ "$OPT_FRONTEND_ONLY" = false ] && [ -z "$BUCKET_NAME" ]; then
	echo "    Note: Leaderboard is stored in container memory (ephemeral). Pass --bucket <gcs-bucket> to persist it."
fi

if [ "$OPT_LOGS" = true ]; then
	echo "==> Streaming live Cloud Run logs (Ctrl+C to stop)..."
	gcloud beta run services logs tail "$SERVICE_NAME" "${GCLOUD_COMMON_ARGS[@]}"
fi
