# Shared helpers for the Grok Desktop Herdr dev view. Sourced by gd-* scripts.
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.grok/bin:$PATH"
GD_REPO=${GD_REPO:-$HOME/repos/grok-desktop-badwifi}
GD_WS_LABEL="Grok Desktop"
GD_TAB_LABEL="Dev"
GD_APP_LOG=${GD_APP_LOG:-/tmp/gd-mike-app.log}
GD_BIN=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")

die() { echo "gd: $*" >&2; exit 1; }
gd_ws()  { herdr workspace list | jq -r --arg l "$GD_WS_LABEL" '.result.workspaces[]|select(.label==$l)|.workspace_id' | head -1; }
gd_tab() { herdr tab list --workspace "$1" | jq -r --arg l "$GD_TAB_LABEL" '.result.tabs[]|select(.label==$l)|.tab_id' | head -1; }
# gd_pane <label-or-id>  -> pane id (label match inside the Grok Desktop workspace); empty if none
gd_pane() {
  case "$1" in w*:p*) echo "$1"; return;; esac
  local ws; ws=$(gd_ws); [ -n "$ws" ] || return 0
  herdr pane list --workspace "$ws" | jq -r --arg l "$1" '.result.panes[]|select(.label==$l)|.pane_id' | head -1
}
# gd_split <from-pane> <right|down> <ratio> <cwd> <label> [KEY=VAL ...] -> new pane id
gd_split() {
  local from=$1 dir=$2 ratio=$3 cwd=$4 label=$5; shift 5
  local args=() kv; for kv in "$@"; do args+=(--env "$kv"); done
  local id; id=$(herdr pane split "$from" --direction "$dir" --ratio "$ratio" --cwd "$cwd" "${args[@]}" --no-focus | jq -r '.result.pane.pane_id')
  [ -n "$id" ] && [ "$id" != null ] || die "split failed"
  herdr pane rename "$id" "$label" >/dev/null
  echo "$id"
}
