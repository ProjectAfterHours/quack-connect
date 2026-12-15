#!/bin/sh
set -eu
cd "$(dirname "$0")"
glib-compile-schemas --strict --dry-run schemas
gjs -m tests/model.js
gjs -m tests/csv.js
python3 -I tests/session.py
out="$(pwd)/afterhours-ssh@project-afterhours.shell-extension.zip"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
glib-compile-schemas --targetdir="$temp" schemas
GSETTINGS_SCHEMA_DIR="$temp" GSETTINGS_BACKEND=memory gjs -m tests/backup.js
zip -q "$temp/package.zip" metadata.json extension.js model.js prefs.js editor.js extras.js backup.js alerts.js session.py quack.wav csv.js Quack-Template.csv Quack-Test.csv stylesheet.css device-computer-symbolic.svg device-router-symbolic.svg device-wifi-symbolic.svg project-link-symbolic.svg quack-panel-symbolic.svg quack-panel.svg schemas/*.xml LICENSE README.md
mv "$temp/package.zip" "$out"
unzip -tq "$out"
