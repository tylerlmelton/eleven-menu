#!/usr/bin/env bash
set -euo pipefail

UUID="eleven-menu@tylerlmelton"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${HOME}/.local/share/cinnamon/applets/${UUID}"

mkdir -p "$(dirname "${DEST_DIR}")"

if [ "${SRC_DIR}" = "${DEST_DIR}" ]; then
    echo "Eleven Menu is already located at ${DEST_DIR}"
else
    if [ -L "${DEST_DIR}" ] || [ -e "${DEST_DIR}" ]; then
        rm -rf "${DEST_DIR}"
    fi
    ln -s "${SRC_DIR}" "${DEST_DIR}"
    echo "Installed symlink: ${DEST_DIR} -> ${SRC_DIR}"
fi

echo ""
echo "Next steps:"
echo "  1. Open System Settings -> Applets -> Manage"
echo "  2. Find 'Eleven Menu' and click '+' to add it to your panel"
echo "  3. (Optional) Press Alt+F2, type 'r', and hit Enter to reload Cinnamon"
