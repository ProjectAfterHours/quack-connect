# Quack Connect 1.7.0 — GNOME look and SFTP switch

Quack Connect puts an SSH, SFTP, WebDAV and FTP address book in the GNOME Shell 50 panel. This release makes the panel menu and preferences look and read like the rest of GNOME, and lets you turn off SFTP for devices that only support SSH.

![Quack Connect panel with sample connections](docs/panel.png)

## New

- **SFTP switch:** SSH connections have an **SFTP** switch in New and Edit Connection. Turn it off for routers, switches and other devices without SFTP to hide the folder and project link buttons. It is on by default, so existing connections are unchanged. The setting travels with JSON exports, full backups and a new optional **SFTP** column in CSV files. Older CSV files still import.

## GNOME look

- The panel menu and preferences use GNOME's own styles instead of custom pill shapes, tinted group bars and count bubbles.
- Panel buttons are plain icons that highlight on hover. Groups are plain rows with a folder icon and count.
- The connection list has a regular scrollbar, so hover highlights no longer run under it.
- Badges next to connection names use the standard 16 px menu icon size. The SSH transport badge is the standard two-arrow icon instead of "SSH ↔" text.
- **Manage Connections…** in the panel menu is now **Preferences**.
- Labels follow the GNOME writing style: title case for headings, switches and actions, "…" only on actions that ask for more input (**Delete…**, **Unmount…**) and no full stop on single sentences.

## Under the hood

- One shared helper replaces hand-written promise wrappers for mounting, unmounting, ddterm and the quack sound.
- The Blur my Shell corner workaround and duplicate style rules are gone. The extension's code is smaller than in 1.6.0.

## Upgrading

Install over 1.6.0 with `gnome-extensions install --force`, then log out and back in. The extension ID and settings are unchanged. Coming from 1.5.x, follow [Upgrading from 1.5.x](README.md#upgrading-from-15x).

## Installation

Download the file ending in `.shell-extension.zip` and follow the [installation instructions](README.md#requirements-and-installation).
