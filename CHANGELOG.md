# Quack Connect 1.5.8 — SSH and SFTP milestone

Quack Connect puts an SSH address book in the GNOME Shell 50 panel. Search for a host, open a terminal, browse remote files, or copy a mounted project path for your editor.

![Quack Connect panel with sample connections](docs/panel.png)

## Highlights

- Import CSV inventories with line-numbered validation and duplicate detection. Export as CSV by default or choose JSON backup. Download a [blank template](Quack-Template.csv) or [sample inventory](Quack-Test.csv).

- Use **Show project link** in New or Edit Connection to choose which devices show the chain icon. Routers, switches and firewalls hide it by default.

- Organize connections with favorites, collapsible groups, recent launches and device icons. Import literal OpenSSH aliases or transfer profiles through JSON.
- Choose OpenSSH defaults, password, SSH agent, identity file or user certificate for terminal sessions.
- Browse SFTP in Nautilus or use the chain link to select a remote folder and copy its GVfs path. Version 1.5.6 opens the picker on the selected server and keeps navigation on that mount.
- Optionally show established SSH sockets for numeric addresses without sending probes.

## Installation

Download the file ending in `.shell-extension.zip` and follow the [installation instructions](README.md#requirements-and-installation). The original Afterhours SSH identifier keeps upgrades compatible with existing profiles. GNOME extension version 14 corresponds to Quack Connect 1.5.8.

## Limitations

- Only GNOME Shell 50 is targeted. Mounting requires SFTP, GVfs and its FUSE bridge. Files uses its own authentication settings. Use an SSH alias for shared settings.
- The local path lasts only while mounted. Apps may need separate access. Selecting a folder does not limit the remote account's permissions. Unmount disconnects the whole share.
- A socket badge cannot confirm authentication or tunnel health. No badge means no confirmed match.
- Address books contain private connection details. Keep exports out of public repositories and issue reports.
