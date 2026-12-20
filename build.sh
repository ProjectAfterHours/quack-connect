#!/bin/sh
set -eu
cd "$(dirname "$0")"
uuid=$(sed -n 's/^ *"uuid": "\(.*\)",$/\1/p' metadata.json)
glib-compile-schemas --strict --dry-run schemas
gjs -m tests/model.js
gjs -m tests/csv.js
gjs -m tests/console.js
# A pipe on stdin lets the test check that ssh inherits it.
echo | gjs -m tests/session.js
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
glib-compile-schemas --targetdir="$temp" schemas
GSETTINGS_SCHEMA_DIR="$temp" GSETTINGS_BACKEND=memory gjs -m tests/backup.js
# Runtime files only. The schema ships as XML; GNOME Shell compiles it on install.
zip -q "$temp/package.zip" metadata.json extension.js model.js alerts.js session.js askpass.js secrets.js line.js console.js prefs.js \
    prefs/editor.js prefs/extras.js prefs/backup.js prefs/csv.js prefs/lines.js prefs/router.js \
    stylesheet.css quack.wav Quack-Template.csv Quack-Test.csv \
    quack-panel-symbolic.svg project-link-symbolic.svg \
    device-computer-symbolic.svg device-router-symbolic.svg device-wifi-symbolic.svg \
    schemas/*.gschema.xml LICENSE
mv "$temp/package.zip" "$uuid.shell-extension.zip"
unzip -tq "$uuid.shell-extension.zip"
