#!/usr/bin/env bash
# Registers the Filmstrip Viewer helper with Chrome, Chromium and Thorium for your user, so
# the viewer can move pictures to the Trash, rename, move and copy them, turn JPEGs
# losslessly and show files in your file manager.
#
#   ./install-trash-helper.sh [EXTENSION_ID]   install (the ID is worked out if omitted)
#   ./install-trash-helper.sh --uninstall      remove it again
set -euo pipefail

HOST=com.filmstrip_viewer.trash
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
HELPER="$DIR/trash-helper.py"
TARGETS=(google-chrome google-chrome-beta google-chrome-unstable chromium thorium)

if [[ "${1:-}" == "--uninstall" ]]; then
  for t in "${TARGETS[@]}"; do rm -fv "$HOME/.config/$t/NativeMessagingHosts/$HOST.json"; done
  exit 0
fi

command -v python3 >/dev/null || { echo "The helper needs python3:  sudo pacman -S python"; exit 1; }
[[ -f "$HELPER" ]] || { echo "trash-helper.py should be next to this script ($DIR)"; exit 1; }

ID="${1:-}"
if [[ -z "$ID" ]]; then
  # Chrome derives an unpacked extension's ID from its folder's path.
  ID="$(printf '%s' "$DIR" | sha256sum | head -c 32 | tr '0-9a-f' 'a-p')"
fi
if [[ ! "$ID" =~ ^[a-p]{32}$ ]]; then
  echo "\"$ID\" isn't an extension ID (32 letters a-p, see chrome://extensions)"; exit 1
fi

chmod +x "$HELPER"
installed=0
for t in "${TARGETS[@]}"; do
  conf="$HOME/.config/$t"
  [[ -d "$conf" ]] || continue
  mkdir -p "$conf/NativeMessagingHosts"
  python3 - "$conf/NativeMessagingHosts/$HOST.json" "$HELPER" "$ID" "$HOST" <<'PY'
import json, sys
out, helper, ext_id, host = sys.argv[1:]
with open(out, "w") as fh:
    json.dump({
        "name": host,
        "description": "Filmstrip Viewer: Trash, rename, move, copy and turn pictures",
        "path": helper,
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{ext_id}/"],
    }, fh, indent=2)
PY
  echo "Installed for $t"
  installed=1
done

if (( ! installed )); then
  echo "Didn't find a Chrome, Chromium or Thorium settings folder in ~/.config. Start the browser once, then run this again."
  exit 1
fi
echo "Extension ID: $ID  (should match the one shown in chrome://extensions)"
echo "Done. The viewer can now use the Trash, rename, move, copy and turn files losslessly."
