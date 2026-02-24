#!/usr/bin/env bash
set -euo pipefail

IMAGE_NAME="claude-pulse"
CONTAINER_NAME="claude-pulse"
VOLUME_NAME="claude-pulse-data"
VOLUME_MOUNT="/root/.claude-pulse"
PORT="18888:18888"

usage() {
    cat <<EOF
Usage: $(basename "$0") [COMMAND]

Manage the Claude Pulse Docker container.

Commands:
  build     Build the Docker image
  start     Build (if needed) and run the container (default)
  stop      Stop and remove the container
  logs      Follow container logs
  restart   Stop, rebuild, and start the container
  status    Show whether the container is running
  help      Show this help message

If no command is given, defaults to 'start'.

Environment:
  ANTHROPIC_API_KEY   Passed into the container when set
EOF
}

docker_build() {
    echo "Building image '${IMAGE_NAME}'..."
    docker build -t "${IMAGE_NAME}" .
    echo "Build complete."
}

container_exists() {
    docker ps -a --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"
}

container_running() {
    docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"
}

docker_stop() {
    if container_exists; then
        echo "Stopping and removing container '${CONTAINER_NAME}'..."
        docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1
        echo "Container removed."
    else
        echo "Container '${CONTAINER_NAME}' does not exist."
    fi
}

docker_start() {
    # Build if image does not exist
    if ! docker image inspect "${IMAGE_NAME}" >/dev/null 2>&1; then
        docker_build
    fi

    # Remove existing container if present
    if container_exists; then
        echo "Existing container found. Removing..."
        docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1
    fi

    echo "Starting container '${CONTAINER_NAME}'..."

    local env_args=()
    if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
        env_args+=(-e "ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}")
    fi

    docker run -d \
        --name "${CONTAINER_NAME}" \
        -p "${PORT}" \
        -v "${VOLUME_NAME}:${VOLUME_MOUNT}" \
        "${env_args[@]+"${env_args[@]}"}" \
        "${IMAGE_NAME}"

    echo "Container '${CONTAINER_NAME}' is running on port 18888."
}

docker_logs() {
    docker logs -f "${CONTAINER_NAME}"
}

docker_restart() {
    docker_stop
    docker_build
    docker_start
}

docker_status() {
    if container_running; then
        echo "Container '${CONTAINER_NAME}' is running."
        docker ps --filter "name=${CONTAINER_NAME}" --format "table {{.ID}}\t{{.Status}}\t{{.Ports}}"
    elif container_exists; then
        echo "Container '${CONTAINER_NAME}' exists but is not running."
        docker ps -a --filter "name=${CONTAINER_NAME}" --format "table {{.ID}}\t{{.Status}}\t{{.Ports}}"
    else
        echo "Container '${CONTAINER_NAME}' does not exist."
    fi
}

# Default to 'start' when no subcommand is given
COMMAND="${1:-start}"

case "${COMMAND}" in
    build)   docker_build   ;;
    start)   docker_start   ;;
    stop)    docker_stop     ;;
    logs)    docker_logs     ;;
    restart) docker_restart  ;;
    status)  docker_status   ;;
    help|-h|--help) usage    ;;
    *)
        echo "Unknown command: ${COMMAND}" >&2
        usage >&2
        exit 1
        ;;
esac
