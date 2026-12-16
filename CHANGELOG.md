# Quack Connect 1.6.0 — Quack Connect identity

Quack Connect puts an SSH, SFTP, WebDAV and FTP address book in the GNOME Shell 50 panel. Search for a host, open a terminal, browse remote files, or copy a mounted project path for another application.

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

## New and improved

- **FTP and FTPS:** new connection types for FTPS with explicit TLS, FTPS with implicit TLS and plain FTP, including anonymous FTP. They open in Files and support Browse, project folders and eject, like WebDAV. Plain FTP shows a warning icon.
- **Eject button:** while an SFTP, WebDAV or FTP connection is mounted, its panel row shows an eject button, like Files.
- **Project folders:** the chooser starts at the connection's path and can go up to the top of the share. Unmounting keeps the selected project folder, so the chain link returns to it after remounting.
- **ddterm:** SSH launches work when ddterm is not already running (ddterm 64.1 otherwise crashes on a cold start with a command), and tabs are titled `SSH · <connection name>`.
- **Scrolling list:** the panel menu shows every connection in one scrolling list instead of pages of six with a More connections button. Keyboard navigation scrolls the focused row into view.
- **Groups:** an open group keeps its full height and rounded corners on short screens and under Blur my Shell's popup styles, and the list still scrolls with the pointer over it.
- Manage Connections uses Quack's own chain icon instead of the icon theme's link icon.
- `tools/headless-test.sh` loads a build into an isolated headless GNOME Shell, optionally with other extensions, for testing without touching your session.
- README: troubleshooting for repeated WebDAV sign-in prompts, including username case and applications that restore old tabs.

## Installation

Download the file ending in `.shell-extension.zip` and follow the [installation instructions](README.md#requirements-and-installation).

## Limitations

- Only GNOME Shell 50 is targeted. Mounting requires SFTP or WebDAV, GVfs and its FUSE bridge. Files uses its own authentication settings. Use an SSH alias for shared settings.
- The local path lasts only while mounted. Apps may need separate access. Selecting a folder does not limit the remote account's permissions. Unmount disconnects the whole share.
- A socket badge cannot confirm authentication or tunnel health. No badge means no confirmed match.
- Address books contain private connection details. Keep exports out of public repositories and issue reports.
