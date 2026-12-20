#!/usr/bin/env bash
# templates/run-container.sh — run the full mutation audit in a capped container.
#
# Consumers copy this script to tools/mutation/run-container.sh and replace the
# pinned image digest below. Podman is resolved from PATH; all other host
# operations use fixed absolute paths or shell builtins.
set -euo pipefail

IMAGE="${MUTATION_IMAGE:-ghcr.io/markstanden/mutation-harness-node@sha256:<digest>}"
CONTAINER="${MUTATION_CONTAINER:-mutation-audit}"
HOST_TMP="${MUTATION_AUDIT_HOST_TMP:-/var/tmp/mutation-audit}"
AUDIT_TMP="/mutation-tmp"
CONFIG_PATH="tools/mutation/mutation.config.json"

FOREGROUND=0
FORCE=0
DRY=0

usage() {
	cat <<'EOF'
usage: tools/mutation/run-container.sh [--foreground|-f] [--force] [--dry] [--help|-h]

  --foreground, -f  run attached and remove the container on exit
  --force           forward --force to StrykerJS
  --dry             run only the StrykerJS dry run
  --help, -h        print this message

MUTATION_CONCURRENCY sets Stryker workers and container caps (default 4).
MUTATION_IMAGE, MUTATION_CONTAINER and MUTATION_AUDIT_HOST_TMP override defaults.
EOF
}

while [ "$#" -gt 0 ]; do
	case "$1" in
	--foreground | -f)
		FOREGROUND=1
		shift
		;;
	--force)
		FORCE=1
		shift
		;;
	--dry)
		DRY=1
		shift
		;;
	--help | -h)
		usage
		exit 0
		;;
	*)
		echo "unknown argument: $1" >&2
		usage >&2
		exit 2
		;;
	esac
done

CONCURRENCY="${MUTATION_CONCURRENCY:-4}"
if ! [[ "$CONCURRENCY" =~ ^[1-9][0-9]*$ ]]; then
	echo "MUTATION_CONCURRENCY must be a positive integer; got: $CONCURRENCY" >&2
	exit 2
fi

SCRIPT_DIR="$(cd -- "$(/usr/bin/dirname -- "${BASH_SOURCE[0]}")" && /bin/pwd -P)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && /bin/pwd -P)"

if ! podman image exists "$IMAGE" >/dev/null 2>&1; then
	echo "missing image $IMAGE; pull it with: podman pull $IMAGE" >&2
	exit 1
fi

if podman container exists "$CONTAINER" >/dev/null 2>&1; then
	if ! RUNNING="$(podman inspect --format '{{.State.Running}}' "$CONTAINER" 2>/dev/null)"; then
		echo "failed to inspect mutation container $CONTAINER" >&2
		exit 1
	fi
	if [ "$RUNNING" = "true" ]; then
		echo "mutation container $CONTAINER is already running" >&2
		exit 1
	fi
	if ! podman rm "$CONTAINER" >/dev/null 2>&1; then
		echo "failed to remove stale mutation container $CONTAINER" >&2
		exit 1
	fi
fi

/bin/mkdir -p "$HOST_TMP"

UID_VALUE="$(/usr/bin/id -u)"
GID_VALUE="$(/usr/bin/id -g)"
PODMAN_ARGS=(run)
if [ "$FOREGROUND" -eq 1 ]; then
	PODMAN_ARGS+=(--rm)
else
	PODMAN_ARGS+=(-d)
fi
PODMAN_ARGS+=(
	--name "$CONTAINER"
	--init
	--userns=keep-id
	--user "${UID_VALUE}:${GID_VALUE}"
	"--cpus=${CONCURRENCY}"
	"--memory=${CONCURRENCY}g"
	"--memory-swap=${CONCURRENCY}g"
	"--pids-limit=$((CONCURRENCY * 128))"
	-v "${REPO_ROOT}:/work:rw"
	-v "${HOST_TMP}:${AUDIT_TMP}:rw"
	-w /work
	-e HOME=/tmp
	-e "TMPDIR=${AUDIT_TMP}"
	-e "MUTATION_CONCURRENCY=${CONCURRENCY}"
	"$IMAGE"
)
if [ "$DRY" -eq 1 ]; then
	PODMAN_ARGS+=(dry --config "$CONFIG_PATH")
else
	PODMAN_ARGS+=(audit --config "$CONFIG_PATH")
	if [ "$FORCE" -eq 1 ]; then
		PODMAN_ARGS+=(--force)
	fi
fi

if [ "$FOREGROUND" -eq 1 ]; then
	exec podman "${PODMAN_ARGS[@]}"
fi

podman "${PODMAN_ARGS[@]}"
echo "started $CONTAINER; follow logs: podman logs -f $CONTAINER"
echo "stop gracefully: podman stop -t 120 $CONTAINER"
