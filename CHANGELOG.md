# Quack Connect 1.6.0 — Quack Connect identity

Quack Connect puts an SSH, SFTP and WebDAV address book in the GNOME Shell 50 panel. Search for a host, open a terminal, browse remote files, or copy a mounted project path for another application.

![Quack Connect panel with sample connections](docs/panel.png)

## Breaking change: new extension ID

1.6.0 drops the old Afterhours SSH identity in preparation for extensions.gnome.org.

- Extension ID: `afterhours-ssh@project-afterhours` → `quack-connect@projectafterhours.github.io`
- Settings: `/org/gnome/shell/extensions/afterhours-ssh/` → `/org/gnome/shell/extensions/quack-connect/`

The new version installs as a separate extension and starts with an empty address book. Before upgrading, export a **Full JSON backup** from the old version, then follow [Upgrading from 1.5.x](README.md#upgrading-from-15x). Address books and full backups made by any earlier version still import.

## Changes

- The SSH disconnect watcher is now written in GJS (`session.js`) and sends its alert directly over D-Bus. Python and `gdbus` are no longer needed.
- Preferences-only modules moved to `prefs/`. The package no longer includes the README or unused artwork.
- JSON exports always use the `quack-connect-2` format.
- The metadata declares clipboard use and links to this repository.
- Grouped panel rows keep their rounded shape under the Shell submenu theme.
- Tests no longer need GVfs, so the GitHub build check runs on standard runners. Version tags publish the extension zip as a GitHub Release.

## Installation

Download the file ending in `.shell-extension.zip` and follow the [installation instructions](README.md#requirements-and-installation).

## Limitations

- Only GNOME Shell 50 is targeted. Mounting requires SFTP or WebDAV, GVfs and its FUSE bridge. Files uses its own authentication settings. Use an SSH alias for shared settings.
- The local path lasts only while mounted. Apps may need separate access. Selecting a folder does not limit the remote account's permissions. Unmount disconnects the whole share.
- A socket badge cannot confirm authentication or tunnel health. No badge means no confirmed match.
- Address books contain private connection details. Keep exports out of public repositories and issue reports.
