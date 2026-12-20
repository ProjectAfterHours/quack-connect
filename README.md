# Quack Connect · 1.7.0

<img src="quack-panel.svg" width="96" alt="Blue duck outline with a terminal prompt">

**Connect. Mount. Create.** A Project After Hours extension.

Quack Connect supports SSH, SFTP, WebDAV, FTP, FTPS and SMB. Version 1.6.0 has a new extension ID. If you used 1.5.x (Afterhours SSH), see [Upgrading from 1.5.x](#upgrading-from-15x).

A local connection manager for GNOME Shell 50. Select the monochrome duck icon on the top panel and choose New Connection. Give it a name and a host, IP address, or existing OpenSSH alias. Leave the user and port empty to inherit SSH defaults. Choose an existing group or type a new group name to organize entries and mark favorites to pin them above the folders.

New and Edit save valid changes automatically after a half-second pause or on close. Favorite changes save immediately. Invalid input leaves the last valid version in place. Close with the top-right button or Escape. Delete requires confirmation.

Expand groups with their chevrons in the panel or Preferences. Clear the Group field to ungroup a connection. For SSH profiles, select a row or the terminal icon to open SSH. The folder icon connects if needed and opens the SFTP login directory reported by the server in Files. The chain link independently manages your selected project. This requires Nautilus, the GVfs SFTP backend (gvfs-backends on Ubuntu) and a server supporting SFTP. Files handles authentication. SSH aliases are passed through and depend on local GVfs and SSH configuration. For devices without SFTP, such as most routers and switches, turn off **SFTP** in the connection editor to hide the folder and chain buttons. The terminal stays available.

All connections appear in one list that scrolls once it is longer than about eight rows. Search by name, address, username, port or group. Press Enter for a single match. Recent launches have a clock icon. Favorites stay pinned and are never duplicated in Recents. Preferences lets you edit or remove entries, clear recent launches by turning off history, and select ddterm instead of GNOME Terminal.

## WebDAV

Choose **WebDAV (HTTPS)** in New Connection. For example, enter `files.example.org` as the host, `/webdav/` as the remote path and your username. Leave the port blank for 443. Enter a plain folder path, including any spaces. Quack Connect encodes it for the URI. **WebDAV (HTTP)** uses port 80 by default and exposes traffic to the network. Use HTTPS for credentials and private files.

In New or Edit Connection, enter a starting path such as `/webdav/` and select **Browse…**. The browser shows the current remote path. Open a folder or use the up arrow within the mounted share. Choose **Use This Folder** to set the default for Files. Close the browser to discard navigation, or edit the path directly. On a server that restricts browsing above the current mount, enter the parent collection manually. A saved project link is separate from this default and remains usable on the same mount.

Select a WebDAV row or its folder button to open the configured directory in GNOME Files. The lock indicates an HTTPS profile. GNOME handles certificate warnings, sign-in and available password storage options. Verify an unfamiliar certificate with the administrator before accepting it. The extension does not bypass certificate checks or store a WebDAV password. SSH terminal actions and disconnect alerts apply only to SSH profiles.

Use the chain button to choose a project folder. The chooser starts at the configured path and can go up to the top of the mounted share. This requires the GVfs WebDAV backend and FUSE support. Unmounting affects the entire mount. Sign-in can be shared with other Files windows through GVfs.

### Troubleshooting repeated WebDAV sign-in prompts

Once you sign in, other applications reuse the mount without asking again, even if you chose **Forget password immediately**. GVfs shares a mount only when the address matches exactly, including the username and its capitalisation: `davs://alice@host/…`, `davs://Alice@host/…` and `davs://host/…` count as three different accounts. An application that opens a file through a different form of the address starts a new connection, which asks for the certificate and password again.

This usually happens after you change a connection's username or retry with a different one:

- Files keeps running in the background and may still hold windows on the old address. Quit it completely with `nautilus -q`, then open the connection again from the panel.
- Applications that restore their previous session, such as Text Editor, reopen files using the address they were first given. Close those tabs, or turn off session restore (`gsettings set org.gnome.TextEditor restore-session false`).

A self-signed server certificate is accepted per mount, so expect the certificate prompt again after unmounting or logging out. To avoid it, have the server use a certificate your system trusts.

Usernames are case-sensitive on most servers. To check credentials without Quack Connect or Files involved, run `curl -k -u USERNAME -o /dev/null -w "%{http_code}\n" -X PROPFIND -H "Depth: 0" https://HOST/PATH/`. `207` means the sign-in works and `401` means it was rejected.

## FTP and FTPS

Choose one of three FTP types in New Connection:

| Type | Encryption | Default port |
| --- | --- | --- |
| **FTPS (explicit TLS)** | TLS after `AUTH TLS`; the usual kind | 21 |
| **FTPS (implicit TLS)** | TLS from the first byte; older servers | 990 |
| **FTP** | None. Passwords and files cross the network in clear text | 21 |

Enter the server, a starting folder such as `/` and your username. Leave the username blank for anonymous FTP; GNOME offers an anonymous sign-in. FTP connections work like WebDAV: the row opens the folder in Files, **Browse…** picks the starting folder, the chain button manages a project folder and copies its local path, and the eject button unmounts. FTP has no terminal. GNOME handles certificates and sign-in, so a self-signed FTPS certificate is confirmed in a GNOME dialog. The [troubleshooting notes](#troubleshooting-repeated-webdav-sign-in-prompts) for repeated prompts apply to FTP too. Prefer FTPS; plain FTP shows a warning icon.

## SMB (Windows and Samba shares)

Choose **SMB (Windows share)** in New Connection for a Windows, Samba or NAS share. Enter the server and a path that starts with the share name, such as `/Public/` or `/Public/Projects/`. The default port is 445. SMB connections work like WebDAV and FTP: the row opens the share in Files, the chain button manages a project folder and copies its local path, and the eject button unmounts. GNOME asks for the username, domain and password, and can remember them in the keyring. To save a domain account in Quack, enter the username as `DOMAIN;username`. This requires the GVfs SMB backend (gvfs-backends on Ubuntu). Whether traffic is signed or encrypted depends on the server's SMB settings.

## Terminal servers (console lines)

A Cisco IOS router with an async serial module (for example a NIM-16A or NIM-24A with octal cables) can act as a console server: each line connects to a device's console port, and you reach that console by SSH to the router as `username:line`. Quack lists those lines by device name, so you don't have to remember which port is which.

1. Add the router as an SSH connection with the **Router** device icon and a username, and turn on **Terminal Server**. The user needs privilege level 15 on the router.
2. Open the router once from the menu and accept its host key. Quack refuses routers whose key it does not know.
3. In the connection editor, open **Console Lines**:
   - **Find Lines** reads `show line` and `show running-config | section ^line`: each line's port, line number, speed, whether it is in use, its `location` name and whether it is set up.
   - **Set Up Lines…** configures only the lines that are not set up yet: it adds `ssh` to `transport input` (it never removes a transport someone allowed), then `login local` (unless the line already has a login), `no exec`, `stopbits 1`, `flowcontrol none` and `exec-timeout 0 0`. It leaves the speed as it is, saves with `write memory` and reads the lines again to check.
   - **Identify Devices** connects to each set-up line that is not in use and reads the attached device's prompt, such as `c1300x-lab#`. It listens first and sends a single Enter only to a silent line. It leaves devices in ROMMON, a bootloader, starting up, a setup dialog or at `--More--` alone. A Linux-style prompt such as `firepower login:` gives the name without logging in. Devices at their own login prompt are answered with the saved device login (below). Only if some still sit at a login prompt does Quack ask for a device login; it then logs in to just those devices once, reads the prompt and sends `exit`. Skip it to leave them as **Asks for a login**. Names it finds for unnamed lines are written to the router as `location <name>` after you confirm. A named line whose device answers with a different name shows "answers as …". Lines that need you, such as **Asks for a login**, **Login refused**, **Wrong speed** or **Failed**, are listed at the end.
   - The pencil renames a line (`location`) and can give the line its own device login, for a device whose login differs from the default. **Test Login** checks a login before you save it: Quack opens the line, logs in, reads the prompt, sends `exit` and shows the result, such as **Logged in** or **Login refused**. It leaves a line that is in use alone. With the username empty it tests the default device login. The clear button runs `clear line` on a line that is in use.
   - **Logins** shows what is saved in GNOME Keyring: the router password and the **Default Device Login**, each with **Forget**.
4. Named lines appear in the menu right under their router: at the top level the router row expands to show them, and inside a group they follow the router as indented rows. Searching finds them by name or port. Select one to open it in the **Quack console**, a window with a terminal running `ssh -e none -l username:line router`:
   - **Break** sends a break, for example to reach ROMMON during a reload.
   - The menu has **Reconnect** and **Clear Line…** (runs `clear line` on the router, for a line someone left connected). When the session ends, a banner offers **Reconnect**.
   - The console needs VTE for GTK 4 (`gir1.2-vte-3.91` on Debian and Ubuntu, `vte291-gtk4` on Fedora, `vte4` on Arch). Without it, Quack says which package to install and offers to open the line in your terminal instead.

In a terminal, send a break by pressing Enter, then typing `~break`; the Break button does the same. The router turns that into a real BREAK on the line. IOS ignores OpenSSH's own `~B`, so Quack turns off OpenSSH's `~` shortcuts for console lines.

Every configuration change shows the exact commands before it is sent. Quack shows line speeds but does not change them yet.

### Logins and GNOME Keyring

Every line is its own SSH login to the router, so Quack can remember logins to open a console in one click:

- When Quack asks for the router password, **Remember** (on by default) saves it in your login keyring. A saved password is used for Find Lines, Identify and opening lines; ssh receives it through `askpass.js`. If the router refuses it, Quack forgets it.
- A device login (username and password) saved as the default, or for one line with the pencil, answers the device's own login prompt once when you open the line. `line.js` sits between your terminal and ssh for this: it wakes a quiet console with one Enter, answers `User Name:`/`Username:`/`login:` and `Password:` once, and from then on only passes bytes through. Once you start typing, it stops answering. It logs nothing.
- Logins are never written to Quack's settings, backups or exports. They appear in GNOME's Passwords and Keys as "Quack Connect: …". Deleting a connection removes its logins.
- Without saved logins, or without GNOME Keyring, Quack asks as before and ssh asks in the terminal. With an SSH key on the router, no router password is needed.

Saved logins are as safe as your desktop session: anyone using your unlocked session can open those consoles, just as with passwords saved in Files or a browser.

## SSH disconnect alerts

In Preferences, open **SSH Disconnect Alerts**. New SSH terminal sessions launched by Quack Connect can flash the duck red three times and show a desktop notification that stays in GNOME’s notification list after the banner closes. Sound is off by default. Use **Test Quack** to hear one sample even when sound alerts are off. Enabling sound plays one quack per detected lost session. Overlapping flashes share a single animation.

The optional watcher, `session.js`, runs with `gjs`, which GNOME Shell already requires. If gjs is unavailable, SSH launches directly. The watcher passes arguments directly to OpenSSH and forwards diagnostic output to the terminal. It checks the last 8 KiB in memory for known English interactive transport errors together with exit status 255. It adds no probes, polling or keepalives. It ignores ordinary exits, typical login failures, SFTP unmounts and sessions started elsewhere. This is a heuristic. Localized messages, multiplexed sessions and silent exits can be missed. A server closing a session can trigger an alert even if expected. Sleep signals suppress alerts until ten seconds after resume. Turn off the master switch before launching to bypass the watcher.

Playback requires gst-play-1.0 and an appropriate GStreamer decoder. The bundled `quack.wav` is [single quack from a duck](https://freesound.org/people/Mikes-MultiMedia/sounds/418509/) by Mikes-MultiMedia, excerpted from [ducks1.wav](https://freesound.org/people/squashy555/sounds/244329/) by squashy555. Both recordings are [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). We converted the high-quality Freesound preview to a mono 44.1 kHz WAV. A personal quack-local.mp3 in the installed extension directory takes priority and may need to be replaced after upgrades. Neither audio file is included in JSON backups.

## Requirements and installation

Use GNOME Shell 50, GTK 4, libadwaita, OpenSSH at /usr/bin/ssh, and GNOME Terminal or the user-installed ddterm extension. The console for terminal-server lines also uses VTE for GTK 4 (optional). The default terminal is GNOME Terminal. The optional ddterm launcher expects the standard ddterm@amezin.github.com user extension directory.

Download `quack-connect@projectafterhours.github.io.shell-extension.zip` from the [latest release](https://github.com/ProjectAfterHours/quack-connect/releases/latest). Optionally download `SHA256SUMS` next to it and check the file with `sha256sum -c SHA256SUMS`. Then install it from the download folder.

    gnome-extensions install ./quack-connect@projectafterhours.github.io.shell-extension.zip

For upgrades, use `gnome-extensions install --force` with the newer zip. Log out and back in after installing or upgrading so GNOME Shell loads the new code. Then enable Quack Connect in the Extensions app, or run `gnome-extensions enable quack-connect@projectafterhours.github.io`. To disable it, use the same switch.

To build the zip yourself from a checkout instead, run `sh build.sh` (see Development below).

### Upgrading from 1.5.x

Version 1.6.0 changes the extension ID from `afterhours-ssh@project-afterhours` to `quack-connect@projectafterhours.github.io` and stores settings under a new path, so it installs as a separate extension. Move your connections with a full backup:

1. In the old version, open **Manage Connections**, set **Export format** to **Full JSON backup** and choose **Export address book**.
2. Remove the old extension: `gnome-extensions uninstall afterhours-ssh@project-afterhours`.
3. Install and enable 1.6.0 as described above, then log out and back in.
4. In **Preferences**, choose **Import Address Book**, select the backup and confirm **Replace and Restore**.
5. Once everything is back, optionally clear the old settings: `dconf reset -f /org/gnome/shell/extensions/afterhours-ssh/`.

Mounted project folders may need to be selected again if the share is not mounted when you restore.

## Privacy and scope

Connection labels, hostnames, usernames, folders and recent profile IDs are stored locally in GSettings under /org/gnome/shell/extensions/quack-connect/. This is unencrypted desktop configuration. Keep credentials out of the fields. There is no telemetry or automatic host discovery. The extension passes arguments directly to the selected terminal without a shell command string. OpenSSH uses your normal configuration, including any matching proxy or command directives, key agent and host verification. Only add destinations you trust. A recent launch indicates a Terminal or Files launch was requested. Authentication may still be pending.

Removing the extension may leave settings behind. To erase the address book and preferences deliberately, disable the extension and run the following command.

    dconf reset -f /org/gnome/shell/extensions/quack-connect/

## Development

Run `sh build.sh` with gjs, GLib schema tools, zip and unzip installed. It validates the schema, runs the offline tests in `tests/` and creates the installable archive. Shell code lives in `extension.js`; the preferences window lives in `prefs.js` and `prefs/`; `model.js` and `alerts.js` are shared and use only GLib and Gio. No user profiles are packaged. This release targets GNOME Shell 50 only.

Licensed under GPL-3.0-or-later. See LICENSE.

## Terminal authentication

Existing connections stay on Automatic and use your OpenSSH defaults. In New or Edit, select a method under Terminal authentication. The panel symbol shows the configured preference, not the outcome of login.

- Password allows keyboard-interactive and password prompts.
- SSH key selects an identity file. SSH certificate also selects a matching OpenSSH user certificate, typically ending in -cert.pub. The server must trust its issuer.
- SSH agent requests public-key authentication through your available agent, suppressing default identity files. Explicit identities in SSH configuration can still apply.

OpenSSH handles authentication and passphrases. The address book stores local file paths only. Selected identities and certificates can coexist with other configured identities. For strict policies or multi-factor authentication use Automatic with a host alias. Files uses Nautilus and GVfs independently, so configure an SSH alias for shared settings. The extension never modifies SSH configuration.

## Address book and mounted projects

In Preferences, drag a device onto a group or Ungrouped. Create groups by typing a new name in the connection editor. Select a device icon there. Panel position is in Launching. The search field above the list (Ctrl+F) filters the list as you type, by name, host, user, group, port or path; Escape clears it.

### CSV and JSON address books

[Blank CSV template](Quack-Template.csv) · [Five fictional connections](Quack-Test.csv)

Open **Preferences → Address Book Tools**. Choose **Download CSV Template** for a header row or **Download Test CSV** for examples. Save as UTF-8 CSV with commas or semicolons, one connection per line. Keep ports and hostnames formatted as text. Use the template headers in any order. Only Name and Host are required. Quote values containing commas and double any embedded quotes.

| Column | Values |
| --- | --- |
| Protocol, Path | Use `ssh` (default), `davs` (WebDAV over HTTPS), `dav` (WebDAV over HTTP), `ftps` (explicit TLS), `ftpis` (implicit TLS), `ftp` or `smb`. WebDAV and FTP paths start with / and default to /. SMB paths start with the share name, such as /Public/. |
| Name, Host | Unique display name and host, IP or SSH alias |
| Username, Port | Blank uses protocol defaults. Ports range from 1 to 65535. |
| Group | Blank leaves the entry ungrouped. |
| Device | Server (default), Router, Switch, Firewall, Workstation or Wi-Fi |
| Favorite | Yes or No. Defaults to No. |
| Authentication | Automatic (required for WebDAV), Password, SSH agent, SSH key or SSH certificate |
| ShowProjectLink | Blank follows the device default. Yes or No overrides it. |
| SFTP | Blank or Yes for SSH devices that support SFTP. No hides the folder and chain buttons. SSH only. |
| TerminalServer | Yes for a Cisco router used as a console server (needs the Router device and a username). |
| IdentityFile, CertificateFile | Absolute local paths. SSH key requires IdentityFile. SSH certificate requires both. Never paste passwords or key contents. |

**Import Address Book** detects CSV or JSON. Review the preview before importing. CSV and portable JSON imports skip existing and repeated names regardless of case. Correct CSV errors using the displayed line numbers or import only the valid rows. Cancel leaves the address book unchanged. Files must be local and at most 2 MiB.

**Export Address Book** defaults to CSV. **JSON backup** saves portable connection profiles. Both formats omit recent activity, project paths and transport indicators.

**Full JSON backup** also saves recent connections, project folder paths, per-device transport indicator preferences, disconnect alert settings, panel position, terminal choice and whether to remember launches. Use **Import Address Book** to review a full backup. **Replace and Restore** replaces all current connections and these preferences, including changes since the backup. Cancel keeps your current settings. Save a fresh backup first if you might want to undo the restore.

Restoring assigns fresh IDs and reconnects history and paths to the matching profiles. It does not open sessions or mount shares. You may need to choose the folder again if the mount differs on another computer. Backups exclude passwords, private key contents and live session state. Keep these unencrypted files private because they can reveal hostnames, usernames, key paths and activity.

### SSH aliases

Address Book Tools can import literal Host aliases from ~/.ssh/config. Includes, wildcard and negated patterns, and commands are ignored. OpenSSH resolves the alias when you launch it. JSON import and export cover profiles, groups, favorites, authentication paths and device icons. Import assigns fresh IDs, skips duplicate display names and leaves socket indicators off. Portable backups omit recent history and desktop preferences. Protect the backup as private information and import only trusted files.

### SSH transport indicator

Enable **Show Existing SSH Transport** on a numeric IP profile. When you open the menu, Quack Connect takes one local snapshot with `ss -Hntp state established` (iproute2). It sends no probes and performs no DNS lookups. The previous monitoring preference now controls this indicator.

The two-arrow transport icon means a visible ssh process has an established TCP socket to the same IP and port (22 when blank). Profiles sharing that endpoint may share the badge. It cannot confirm authentication, tunnel health or which user is connected. Reopen the menu to refresh. A missing badge says nothing about availability. Hostnames, aliases, jump hosts, port overrides and restricted process visibility can prevent a match.

### SFTP, WebDAV, FTP and SMB project folders

In New Connection or Edit Connection, **Show Project Link** controls the chain icon in both the panel and Preferences. It defaults to off for routers, switches, firewalls and Wi-Fi devices and on for servers and workstations. A manual choice overrides the device default and travels with address book exports. Hiding the icon leaves Terminal, Files and any existing mount available. Copying a FUSE path does not grant an app access.

The folder icon opens Nautilus. Select the chain link beside a connection in the panel or Preferences. Quack opens its preferences, requests a mount through GNOME when necessary, and opens the configured WebDAV folder or the SFTP mount. The up arrow goes as far as the top of the share, so the project folder does not have to be inside the connection's path. The header shows the connection and remote path. Navigate with the folder rows and up arrow, then press **Select**. Choose **Copy Local Path** for a filesystem path usable by apps with access to GVfs. **Open Mounted Folder** opens the selection in Files. **Choose Different Folder** reopens the selected directory on the same server. **Unmount…** asks before disconnecting the whole share and keeps the selected project folder for next time.

While a connection is mounted, its row in the panel menu also shows an eject button. It unmounts the share like ejecting in Files, without a separate confirmation; GNOME still warns if an application is using the share. The selected project folder is kept.

The last selected path is saved in local GSettings and included only in full JSON backups. Unmounting or ejecting disconnects the share but keeps the path. Selecting the link again remounts the share and returns to that folder. GNOME handles authentication through GVfs. Ubuntu needs gvfs-backends and gvfs-fuse. The server needs the selected protocol. No remote agent is installed.

The mount can expose more than the chosen folder to your local account. Use a restricted remote account and connect only the intended project in your editor or assistant. Edits are live. Verify permissions and backups first. Sandbox support varies by app. Disconnect using Eject in Files after finishing.
