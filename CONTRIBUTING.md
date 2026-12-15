# Contributing

Use GNOME Shell 50. Run `sh build.sh` from a clean checkout with GJS, GLib schema tools, zip and unzip installed. Include regression tests in `tests/model.js` for changes to parsing, export or command construction.

For UI changes, use a disposable desktop session and synthetic profiles. Check new and edited entries, search, group navigation, cancellation, and disable and enable. For SFTP, verify that the picker opens on the correct server, that a second share stays separate, and that cancellation leaves existing mounts intact. Use a disposable folder for write tests.

For upgrade tests, save a dummy profile in the previous version, install the new complete archive with `gnome-extensions install --force`, start a new session and verify the profile and panel menu. Avoid replacing a running Shell's mapped schema file in place.

Report the OS, GNOME version, Quack version, steps and expected behavior. Redact usernames, hostnames, keys and project paths. Never attach a real address book.
