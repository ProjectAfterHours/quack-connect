#!/bin/sh
# Load the built extension into an isolated headless GNOME Shell and report
# its state, then disable and re-enable it. Nothing touches your own session:
# settings, data, cache and the D-Bus session are all temporary.
#
# Usage: tools/headless-test.sh [PROFILES_JSON] [INSTRUMENT_SCRIPT]
#   PROFILES_JSON      address book to load (default: one demo connection)
#   INSTRUMENT_SCRIPT  optional script run as `python3 -I SCRIPT extension.js`
#                      to patch the test copy, e.g. to log with console.log()
#                      lines starting with QUACKTEST
# Set MONITOR=WIDTHxHEIGHT to change the virtual screen (default 1280x800).
# Set EXTRA_EXTENSIONS to space-separated UUIDs from ~/.local/share/gnome-shell/extensions to
# load alongside, and EXTRA_DCONF to a `dconf dump /` style file for their settings.
# Run `sh build.sh` first. Requires gnome-shell, dbus-run-session and unzip.
set -eu
cd "$(dirname "$0")/.."
uuid=$(sed -n 's/^ *"uuid": "\(.*\)",$/\1/p' metadata.json)
zip="$PWD/$uuid.shell-extension.zip"
profiles=${1:-'[{"id":"2ca5761a-b01a-446e-bccb-1629b6259b50","name":"Demo","host":"192.0.2.1","user":"demo","port":"","group":"","favorite":true}]'}
tmp=$(mktemp -d)
# The test session's document portal mounts a FUSE folder in the runtime directory and may
# still be running at exit, so detach it lazily before removing the folder.
cleanup() {
    fusermount3 -u -z "$tmp/run/doc" 2>/dev/null || fusermount -u -z "$tmp/run/doc" 2>/dev/null || true
    rm -rf "$tmp"
}
trap cleanup EXIT
mkdir -p "$tmp/data" "$tmp/config" "$tmp/cache" "$tmp/run"
chmod 700 "$tmp/run"
dir="$tmp/data/gnome-shell/extensions/$uuid"
mkdir -p "$dir"
unzip -q "$zip" -d "$dir"
glib-compile-schemas "$dir/schemas"
[ -n "${2:-}" ] && python3 -I "$2" "$dir/extension.js"
enabled="'$uuid'"
for extra in ${EXTRA_EXTENSIONS:-}; do
    cp -r "$HOME/.local/share/gnome-shell/extensions/$extra" "$tmp/data/gnome-shell/extensions/"
    enabled="$enabled, '$extra'"
done
[ -n "${EXTRA_DCONF:-}" ] && cp "$EXTRA_DCONF" "$tmp/extra.dconf"
printf '%s' "$profiles" > "$tmp/profiles.json"
cat > "$tmp/session.sh" <<EOF
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "[$enabled]"
[ -f "$tmp/extra.dconf" ] && dconf load / < "$tmp/extra.dconf"
gsettings --schemadir "$dir/schemas" set org.gnome.shell.extensions.quack-connect profiles "\$(cat "$tmp/profiles.json")"
gnome-shell --headless --wayland --virtual-monitor ${MONITOR:-1280x800} > "$tmp/shell.log" 2>&1 &
pid=\$!
sleep 16
echo "state: \$(gnome-extensions info $uuid | sed -n 's/ *State: //p')"
gnome-extensions disable $uuid; sleep 2
echo "after disable: \$(gnome-extensions info $uuid | sed -n 's/ *State: //p')"
gnome-extensions enable $uuid; sleep 2
echo "after enable: \$(gnome-extensions info $uuid | sed -n 's/ *State: //p')"
kill \$pid; wait \$pid 2>/dev/null || true
EOF
env -i HOME="$HOME" PATH="$PATH" USER="$USER" XDG_DATA_HOME="$tmp/data" XDG_CONFIG_HOME="$tmp/config" \
    XDG_CACHE_HOME="$tmp/cache" XDG_RUNTIME_DIR="$tmp/run" timeout 90 dbus-run-session -- sh "$tmp/session.sh" 2>"$tmp/session.log" |
    grep -E '^(state|after disable|after enable):'
grep -E 'QUACKTEST|JS ERROR|TypeError|ReferenceError|SyntaxError' "$tmp/shell.log" | sed 's/.*\(QUACKTEST\)/\1/' || true
