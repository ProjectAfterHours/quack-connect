# Quack Connect

GNOME Shell 50 extension: an SSH, SFTP, WebDAV and FTP/FTPS address book in the top panel (duck icon). Project After Hours, GPL. Repo: https://github.com/ProjectAfterHours/quack-connect (public).

Private notes (lab hosts, user preferences, history) are in `CLAUDE.local.md`, which is never committed.

## Identity

- UUID `quack-connect@projectafterhours.github.io`, schema `org.gnome.shell.extensions.quack-connect`, settings `/org/gnome/shell/extensions/quack-connect/`.
- Up to 1.5.8 it was `afterhours-ssh@project-afterhours` ("Afterhours SSH"). Old CSV/JSON exports and full backups must keep importing.
- Version lives in `metadata.json` (`version-name`). Current: 1.7.0.

## Code map

- `extension.js`: panel menu (scrolling list, groups, favourites, recents, eject buttons, launch, disconnect flash).
- `model.js`: validation, URIs, protocol helpers (`hasPath`, `isFtp`, `isEncrypted`, `defaultPort`, `familyName`, `mountFor`).
- `session.js`: GJS watcher that runs ssh and reports dropped sessions over D-Bus. GSubprocess needs `STDIN_INHERIT` or ssh says "Pseudo-terminal will not be allocated".
- `alerts.js`: quack sound (`quack.wav`, CC0; `quack-local.mp3` overrides).
- `prefs.js` + `prefs/`: editor, extras (browser, project dialog, import/export), backup, csv, lines (Console Lines page) and router (IOS terminal-server sessions, parsers, Identify probe).
- `askpass.js`: SSH_ASKPASS for router actions; prints the password Preferences or `line.js` put in that ssh process's environment.
- `secrets.js`: GNOME Keyring (libsecret) items for terminal-server logins: router password, default and per-line device logins. Never in settings or backups.
- `console.js`: the Quack console window (GTK 4, libadwaita, VTE 3.91) for a console line: Break button, Reconnect, Clear Line. Runs `line.js` inside; exits 3 when VTE for GTK 4 is missing and the user picks their terminal.
- `line.js`: opens a console line; feeds the saved router password to ssh, answers the device login prompt once, then only copies bytes.
- `tests/`: model, csv, console, session, backup.
- Protocols all go through GVfs: `sftp`, `davs`/`dav`, `ftp`, `ftps` (explicit, 21), `ftpis` (implicit, 990), `smb` (path starts with the share; FUSE folder `smb-share:`). S3 was deliberately parked (would need rclone + GNOME Keyring).

## Build, test, release

- `sh build.sh` runs the tests and builds the zip. GitHub Actions (`check.yml`) runs it on every push.
- Pushing a tag `vX.Y.Z` matching `version-name` publishes a release (`release.yml`) with `CHANGELOG.md` as notes. Ask before tagging or releasing.
- `tools/headless-test.sh` loads a build into an isolated headless GNOME Shell. Options: an address-book JSON, an instrument script logging `QUACKTEST` lines, `MONITOR=1280x600`, `EXTRA_EXTENSIONS="uuid …"` + `EXTRA_DCONF=file`.
- Applying changes on the live desktop (Wayland): `extension.js` needs logout/login; CSS-only needs `gnome-extensions disable` + `enable`; `prefs/` applies when Preferences reopens.

## Rules for code

- Target is extensions.gnome.org (not submitted yet). Follow gjs.guide/extensions/review-guidelines. Code must be clean, minimal and explainable line by line; reviewers reject "AI slop".
- No `?.` on GErrors. Known items to justify at review: `session.js` spawns ssh; `ss` is spawned for the transport badge; `group.menu._needsScrollbar` is overridden per instance (commented); router actions pass the password to ssh via askpass and the environment; saved logins live only in GNOME Keyring; `line.js` answers one device login prompt.
- Prove changes with evidence: test output, headless-test logs or screenshots, before/after.

## Known third-party quirks

- ddterm 64.1 crashes (`notebook is null`) if given a command while not running; Quack shows ddterm first, then sends the command.
- The menu and Preferences window use stock GNOME/libadwaita shapes (flat design, Dec 2026). Don't add custom rounded or pill styling back.
- `firstIcon.icon is null` log errors come from GNOME's dash, not Quack.
- GVfs shares a mount only for the identical address, username case included; see README troubleshooting.

## Open ideas (none in progress)

- Submit to extensions.gnome.org after a final guideline review.
- Delete the stray `v1.5.9` tag (points at the 1.5.8 commit, no release).
- S3 support, if wanted later.
