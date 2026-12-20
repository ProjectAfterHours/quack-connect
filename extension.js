// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ShellMountOperation} from 'resource:///org/gnome/shell/ui/shellMountOperation.js';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {playQuack} from './alerts.js';
import {
    call, hasPath, isEncrypted, filesUri, showsProjectLink, checkedSettings, sshPeers, hasTransport,
    deviceGicon, command, lineCommand, savedLines, methodName, groups, read, search, loginUri, sftpUri, mountFor
} from './model.js';

export default class QuackConnect extends Extension {
    enable() {
        this.settings = checkedSettings(this.getSettings());
        this.peers = new Set();
        this.positionChanged = this.settings.connect('changed::position', () => {
            this.stopFlash();
            this.button.destroy();
            this.createPanel();
        });
        this.createPanel();
        this.resumeAt = 0;
        this.sleepSignal = Gio.DBus.system.signal_subscribe('org.freedesktop.login1',
            'org.freedesktop.login1.Manager', 'PrepareForSleep', '/org/freedesktop/login1', null,
            Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _iface, _signal, args) => {
                this.resumeAt = args.deep_unpack()[0] ? Infinity : GLib.get_monotonic_time() + 10000000;
                this.stopFlash();
            });
        this.lossSignal = Gio.DBus.session.signal_subscribe(null, 'io.github.projectafterhours.QuackConnect',
            'Lost', '/io/github/projectafterhours/QuackConnect', null, Gio.DBusSignalFlags.NONE,
            (_bus, _sender, _path, _iface, _signal, args) => {
                if (args.get_type_string() === '(s)') this.connectionLost(args.deep_unpack()[0]);
            });
    }

    connectionLost(id) {
        const settings = this.settings;
        if (!settings.get_boolean('loss-alerts') || GLib.get_monotonic_time() < this.resumeAt) return;
        const profile = read(settings).find(p => p.id === id);
        if (!profile) return;
        if (settings.get_boolean('loss-notify')) {
            // Main.notify() creates transient banners that bypass the calendar list.
            const source = MessageTray.getSystemSource();
            source.addNotification(new MessageTray.Notification({
                source, title: 'Quack Connect', body: 'SSH connection lost: ' + profile.name,
                gicon: this.panelIcon.gicon, isTransient: false,
            }));
        }
        if (settings.get_boolean('loss-sound'))
            playQuack(message => {
                if (this.settings === settings) Main.notify('Quack Connect', message);
            });
        if (!settings.get_boolean('loss-flash') || this.flashTimer) return;
        let ticks = 0;
        this.panelIcon.set_style('color: #ff4040;');
        this.flashTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            ticks++;
            this.panelIcon.set_style(ticks % 2 ? null : 'color: #ff4040;');
            if (ticks >= 5 || !settings.get_boolean('loss-alerts') || !settings.get_boolean('loss-flash')) {
                this.panelIcon.set_style(null);
                this.flashTimer = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    stopFlash() {
        if (this.flashTimer) GLib.Source.remove(this.flashTimer);
        this.flashTimer = 0;
        if (this.panelIcon) this.panelIcon.set_style(null);
    }

    createPanel() {
        this.button = new PanelMenu.Button(0.5, 'Quack Connect');
        const duck = new Gio.FileIcon({file: this.dir.get_child('quack-panel-symbolic.svg')});
        this.panelIcon = new St.Icon({gicon: duck, style_class: 'quack-panel-icon'});
        this.button.add_child(this.panelIcon);
        const menu = this.button.menu;
        const row = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        this.entry = new St.Entry({hint_text: 'Search connections…', x_expand: true,
            can_focus: true, style_class: 'quack-search'});
        row.add_child(this.entry);
        menu.addMenuItem(row);
        this.section = new PopupMenu.PopupMenuSection();
        menu.addMenuItem(this.section);
        // List every connection in a scrolling area, like GNOME's notification list. The section
        // stays registered with the menu, so activating a row still closes it.
        menu.box.remove_child(this.section.actor);
        this.scroll = new St.ScrollView({style_class: 'quack-scroll', child: this.section.actor});
        this.scroll._delegate = this.section;
        menu.box.insert_child_above(this.scroll, row);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('New Connection…', () => this.preferences(true), 'list-add-symbolic');
        menu.addAction('Preferences', () => this.preferences(), 'emblem-system-symbolic');
        this.entry.clutter_text.connect('text-changed', () => this.render());
        this.entry.clutter_text.connect('activate', () => {
            if (this.onlyMatch) {
                const p = this.onlyMatch;
                menu.close();
                this.launch(p);
            }
        });
        menu.connect('open-state-changed', (_menu, open) => {
            this.snapshot?.cancel();
            this.snapshot = null;
            this.peers.clear();
            if (!open) return;
            this.refreshTransports();
            this.entry.set_text('');
            this.render();
            this.entry.grab_key_focus();
        });
        const settingsChanged = () => {
            if (menu.isOpen) this.render();
        };
        this.settings.connectObject('changed::profiles', settingsChanged, 'changed::console-lines', settingsChanged, this.button);
        // Show or hide the eject buttons while the menu is open.
        const mountsChanged = () => {
            if (menu.isOpen) this.render();
        };
        Gio.VolumeMonitor.get().connectObject('mount-added', mountsChanged, 'mount-removed', mountsChanged, this.button);
        Main.panel.addToStatusArea(this.uuid, this.button, 0, this.settings.get_string('position'));
    }

    refreshTransports() {
        try {
            if (!read(this.settings).some(p => p.monitor === true && Gio.InetAddress.new_from_string(p.host)))
                return;
            const ss = GLib.find_program_in_path('ss');
            if (!ss) return;
            const proc = Gio.Subprocess.new([ss, '-Hntp', 'state', 'established'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            const request = new Gio.Cancellable();
            this.snapshot = request;
            proc.communicate_utf8_async(null, request, (child, result) => {
                try {
                    const [, output] = child.communicate_utf8_finish(result);
                    if (request !== this.snapshot || !child.get_successful()) return;
                    this.peers = sshPeers(output);
                    if (this.peers.size && this.button.menu.isOpen) this.render();
                } catch {
                    // A cancelled or unavailable snapshot conveys no status.
                }
            });
        } catch {
            // Socket visibility is optional. Never fall back to a network probe.
        }
    }

    focusPreferences() {
        const window = global.get_window_actors().map(actor => actor.meta_window)
            .find(win => win?.get_title() === this.metadata.name);
        if (!window) return false;
        Main.activateWindow(window);
        return true;
    }

    // kind 'lines' opens a terminal server's Console Lines instead of its project.
    async preferences(create = false, project = null, kind = '') {
        if (this.pendingPrefs) return;
        const settings = this.settings;
        const request = new Gio.Cancellable();
        this.pendingPrefs = request;
        try {
            if (project) settings.set_string('project-request', [GLib.get_real_time(), project.id, kind].join(':'));
            if (create) settings.set_boolean('new-profile', true);
            // A running preferences window consumes the settings request directly.
            if (this.focusPreferences()) return;
            // GNOME 50's openPreferences helper discards the D-Bus promise.
            await Gio.DBus.session.call('org.gnome.Shell.Extensions',
                '/org/gnome/Shell/Extensions', 'org.gnome.Shell.Extensions',
                'OpenExtensionPrefs', new GLib.Variant('(ssa{sv})', [this.uuid, '', {}]),
                null, Gio.DBusCallFlags.NONE, 10000, request);
        } catch (error) {
            if (settings !== this.settings) return;
            const busy = error.message.includes('Already showing a prefs dialog');
            if (busy && this.focusPreferences()) return;
            if (project) settings.reset('project-request');
            if (create) settings.reset('new-profile');
            if (busy) {
                Main.notify('Quack Connect', 'Another extension preferences window is open. Close it and try again.');
            } else {
                console.warn('Quack Connect preferences:', error.message);
                Main.notify('Quack Connect', 'Could not open preferences. ' + error.message);
            }
        } finally {
            if (this.pendingPrefs === request) this.pendingPrefs = null;
        }
    }

    render() {
        this.section.removeAll();
        this.scroll.vadjustment.value = 0;
        this.onlyMatch = null;
        let list;
        try {
            list = read(this.settings);
        } catch {
            this.section.addAction('Address book could not be read', () => this.preferences());
            return;
        }
        const q = this.entry.get_text().trim();
        const items = [];
        const mounts = Gio.VolumeMonitor.get().get_mounts();
        // Lines named on the router or by Identify; the rest are managed in Preferences.
        const consoleLines = p => p.terminalServer ? savedLines(this.settings, p.id)
            .filter(line => line.ready && (line.name || line.detected)) : [];
        const host = (p, recent = false, parent = this.section) => () => {
            const lines = consoleLines(p);
            // At the top level a terminal server expands to show its lines. GNOME menus nest
            // only one level, so inside a group its lines follow it as indented rows instead.
            const expands = lines.length > 0 && parent === this.section;
            const row = expands ? new PopupMenu.PopupSubMenuMenuItem('', false) : new PopupMenu.PopupBaseMenuItem();
            // The submenu item's own label stays empty; the connection's details go before it
            // and the action buttons after its expander, next to the arrow.
            const place = child => expands ? row.insert_child_below(child, row.label) : row.add_child(child);
            let after = expands ? row.label.get_next_sibling() : null;
            if (expands) row.label.hide();
            if (parent !== this.section) row.add_style_class_name('quack-member');
            place(new St.Icon({gicon: deviceGicon(p), style_class: 'popup-menu-icon'}));
            const box = new St.BoxLayout({vertical: true, style_class: 'quack-host'});
            const title = new St.BoxLayout({style_class: 'quack-title'});
            if (recent || p.favorite)
                title.add_child(new St.Icon({icon_name: recent ? 'document-open-recent-symbolic' :
                    'starred-symbolic', style_class: 'popup-menu-icon'}));
            if (p.monitor === true && hasTransport(this.peers, p))
                title.add_child(new St.Icon({icon_name: 'network-transmit-receive-symbolic', style_class: 'popup-menu-icon',
                    accessible_name: 'Established SSH TCP socket at this address and port'}));
            if (p.auth && p.auth !== 'auto') {
                const icons = {certificate: 'application-certificate-symbolic', key: 'dialog-password-symbolic',
                    agent: 'security-high-symbolic', password: 'system-lock-screen-symbolic'};
                title.add_child(new St.Icon({icon_name: icons[p.auth], style_class: 'popup-menu-icon',
                    accessible_name: methodName(p)}));
            }
            title.add_child(new St.Label({text: p.name, x_expand: true}));
            box.add_child(title);
            if (hasPath(p))
                title.insert_child_at_index(new St.Icon({icon_name: isEncrypted(p) ?
                    'channel-secure-symbolic' : 'dialog-warning-symbolic', style_class: 'popup-menu-icon',
                    accessible_name: methodName(p)}), 0);
            const detail = (p.user ? p.user + '@' : '') + p.host + (p.port ? ' · ' + p.port : '') + (p.path ?? '');
            box.add_child(new St.Label({text: detail, style_class: 'quack-detail'}));
            box.x_expand = true;
            place(box);
            const actions = [];
            if (!hasPath(p))
                actions.push(['Terminal', 'utilities-terminal-symbolic', () => this.launch(p)]);
            if (p.sftp !== false)
                actions.push(['Files', 'folder-symbolic', () => this.launch(p, true)]);
            if (showsProjectLink(p))
                actions.push(['Mount or manage project', new Gio.FileIcon({file: this.dir.get_child('project-link-symbolic.svg')}),
                    () => this.preferences(false, p)]);
            const mount = mountFor(mounts, p);
            if (mount)
                actions.push(['Unmount', 'media-eject-symbolic', () => this.unmount(mount, p)]);
            for (const [label, icon, activate] of actions) {
                const action = new St.Button({
                    child: new St.Icon({...(typeof icon === 'string' ? {icon_name: icon} : {gicon: icon}),
                        style_class: 'popup-menu-icon'}),
                    y_align: Clutter.ActorAlign.CENTER, can_focus: true, track_hover: true,
                    accessible_name: label + ' · ' + p.name, style_class: 'quack-action'});
                action.connect('clicked', () => {
                    this.button.menu.close();
                    activate();
                });
                if (expands) {
                    row.insert_child_above(action, after);
                    after = action;
                } else {
                    row.add_child(action);
                }
            }
            row.connect('key-focus-in', () => ensureActorVisibleInScrollView(this.scroll, row));
            parent.addMenuItem(row);
            if (!expands) {
                row.connect('activate', () => this.launch(p));
                for (const line of lines) consoleLine(p, line, parent, 'quack-line')();
                return;
            }
            // Activating the row opens and closes its lines, as GNOME submenus do.
            keepInList(row.menu);
            for (const line of lines) consoleLine(p, line, row.menu)();
            row.menu.addAction('Console Lines…', () => this.preferences(false, p, 'lines'));
        };
        // A submenu is its own St.ScrollView. The connection list already scrolls, so keep
        // the submenu from scrolling on its own: it would swallow wheel events, and on short
        // screens GNOME's scrolled mode shrinks it to nothing inside the list.
        const keepInList = menu => {
            menu.actor.enable_mouse_scrolling = false;
            menu._needsScrollbar = () => false;
        };
        // A console line of a terminal server; activating it opens the device's console.
        const consoleLine = (p, line, parent = this.section, style = 'quack-member') => () => {
            const row = new PopupMenu.PopupBaseMenuItem();
            if (parent !== this.section) row.add_style_class_name(style);
            row.add_child(new St.Icon({icon_name: 'utilities-terminal-symbolic', style_class: 'popup-menu-icon'}));
            const box = new St.BoxLayout({vertical: true, style_class: 'quack-host', x_expand: true});
            box.add_child(new St.Label({text: line.name || line.detected}));
            // Under its terminal server the router's name would repeat; search results need it.
            const where = parent === this.section ? `${p.name} · ` : '';
            box.add_child(new St.Label({text: `${where}${line.port} · line ${line.tty}`, style_class: 'quack-detail'}));
            row.add_child(box);
            row.connect('activate', () => this.launch(p, false, line));
            row.connect('key-focus-in', () => ensureActorVisibleInScrollView(this.scroll, row));
            parent.addMenuItem(row);
        };
        const submenu = (name, count, icon) => {
            const group = new PopupMenu.PopupSubMenuMenuItem(name, true);
            keepInList(group.menu);
            group.icon.gicon = icon;
            const label = new St.Label({text: String(count),
                style_class: 'quack-detail', y_align: Clutter.ActorAlign.CENTER});
            group.insert_child_above(label, group.label);
            this.section.addMenuItem(group);
            return group;
        };
        if (q) {
            const found = search(list, q);
            if (found.length === 1) this.onlyMatch = found[0];
            items.push(...found.map(p => host(p)));
            const words = q.toLowerCase().split(/\s+/);
            for (const p of list) {
                for (const line of consoleLines(p)) {
                    const text = [line.name, line.detected, line.port, p.name].join(' ').toLowerCase();
                    if (words.every(word => text.includes(word))) items.push(consoleLine(p, line));
                }
            }
        } else {
            const sorted = search(list, '');
            for (const p of sorted.filter(p => p.favorite)) items.push(host(p));
            const recent = this.settings.get_boolean('remember') ?
                this.settings.get_strv('recent').map(id => list.find(p => p.id === id))
                    .filter(p => p && !p.favorite) : [];
            for (const p of recent) items.push(host(p, true));
            for (const [name, members] of groups(sorted)) items.push(() => {
                const group = submenu(name, members.length, new Gio.ThemedIcon({name: 'folder-symbolic'}));
                for (const member of members) host(member, false, group.menu)();
            });
            items.push(...sorted.filter(p => !p.group && !p.favorite && !recent.includes(p)).map(p => host(p)));
        }
        if (!items.length) {
            const msg = new PopupMenu.PopupMenuItem(list.length ? 'No matching connections' :
                'Add your first connection below', {reactive: false, can_focus: false});
            this.section.addMenuItem(msg);
        }
        for (const add of items) add();
    }

    terminalCommand(p, line = null) {
        const ddterm = this.settings.get_boolean('ddterm');
        const terminal = ddterm ?
            GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions',
                'ddterm@amezin.github.com', 'bin', 'com.github.amezin.ddterm']) :
            GLib.find_program_in_path('gnome-terminal');
        if (!terminal || !GLib.file_test(terminal, GLib.FileTest.IS_EXECUTABLE) ||
            !GLib.file_test('/usr/bin/ssh', GLib.FileTest.IS_EXECUTABLE))
            throw Error('Terminal or OpenSSH unavailable');
        // Both return [terminal, '--', '/usr/bin/ssh', ...ssh arguments].
        const sshArgs = (line ? lineCommand(p, line.tty, terminal) : command(p, terminal)).slice(3);
        // ddterm otherwise names the tab after the program it starts.
        const title = line ? `Console · ${line.name || line.detected}` : `SSH · ${p.name}`;
        const launcher = ddterm ? [terminal, `--title=${title}`, '--'] : [terminal, '--'];
        const gjs = GLib.find_program_in_path('gjs');
        // line.js logs in with the logins saved in GNOME Keyring; without gjs you log in by hand.
        if (line && gjs)
            return [...launcher, gjs, '-m', this.dir.get_child('line.js').get_path(), p.id, line.port, title, ...sshArgs];
        if (line)
            return [...launcher, '/usr/bin/ssh', ...sshArgs];
        if (!this.settings.get_boolean('loss-alerts') || !gjs)
            return [...launcher, '/usr/bin/ssh', ...sshArgs];
        const watcher = this.dir.get_child('session.js').get_path();
        return [...launcher, gjs, '-m', watcher, Gio.DBus.session.get_unique_name(), p.id, ...sshArgs];
    }

    async openTerminal(p, line = null) {
        const settings = this.settings;
        const argv = this.terminalCommand(p, line);
        if (settings.get_boolean('ddterm')) {
            // ddterm 64 crashes ("notebook is null") when asked to run a command before
            // its window exists, and still exits successfully. Show the window first.
            const request = new Gio.Cancellable();
            this.terminalRequest = request;
            try {
                const show = Gio.Subprocess.new([argv[0]], Gio.SubprocessFlags.NONE);
                await call(show, 'wait_check', request);
            } catch (e) {
                if (request.is_cancelled()) return;
                throw e;
            } finally {
                if (this.terminalRequest === request) this.terminalRequest = null;
            }
            if (this.settings !== settings) return;
        }
        GLib.spawn_async(GLib.get_home_dir(), argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
    }

    // A console line opens in the Quack console (console.js) with its Break button. Without VTE
    // for GTK 4 it says which package to install, and exits with status 3 if you chose your
    // terminal instead. Returns false without gjs.
    openConsole(p, line) {
        const gjs = GLib.find_program_in_path('gjs');
        if (!gjs) return false;
        const child = Gio.Subprocess.new([gjs, '-m', this.dir.get_child('console.js').get_path(),
            JSON.stringify({profile: p, line, title: line.name || line.detected})], Gio.SubprocessFlags.NONE);
        child.wait_async(null, (_child, result) => {
            child.wait_finish(result);
            if (this.settings && child.get_if_exited() && child.get_exit_status() === 3) {
                this.openTerminal(p, line).catch(() => Main.notify('Quack Connect',
                    'Could not launch. Check your terminal choice and OpenSSH installation.'));
            }
        });
        return true;
    }

    async launch(p, files = false, line = null) {
        try {
            if (hasPath(p)) {
                // Files owns the interactive GVfs TLS and authentication dialogs.
                Gio.Subprocess.new(['nautilus', '--', filesUri(p)], Gio.SubprocessFlags.NONE);
            } else if (files) {
                const settings = this.settings;
                if (this.fileRequest) return;
                const request = new Gio.Cancellable();
                this.fileRequest = request;
                try {
                    const root = Gio.File.new_for_uri(sftpUri(p));
                    const find = () => call(root, 'find_enclosing_mount', GLib.PRIORITY_DEFAULT, request);
                    let mount;
                    try {
                        mount = await find();
                    } catch (error) {
                        if (request.is_cancelled() || !(error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_MOUNTED) ||
                            error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))) throw error;
                        const prompt = new ShellMountOperation({get_drive: () => null});
                        this.filePrompt = prompt;
                        try {
                            await call(root, 'mount_enclosing_volume', 0, prompt.mountOp, request);
                        } catch (e) {
                            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.ALREADY_MOUNTED)) throw e;
                        } finally {
                            if (this.filePrompt === prompt) {
                                prompt.close();
                                this.filePrompt = null;
                            }
                        }
                        mount = await find();
                    }
                    if (request.is_cancelled()) return;
                    await Gio.DBus.session.call('org.freedesktop.FileManager1',
                        '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1', 'ShowFolders',
                        new GLib.Variant('(ass)', [[loginUri(mount)], '']), null, Gio.DBusCallFlags.NONE, 10000, request);
                } catch (e) {
                    if (request.is_cancelled() || (e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))) return;
                    Main.notify('Quack Connect', 'Could not open the SFTP login folder. ' + e.message);
                    return;
                } finally {
                    if (this.fileRequest === request) this.fileRequest = null;
                }
                if (this.settings !== settings) return;
            } else if (!line || !this.openConsole(p, line)) {
                await this.openTerminal(p, line);
            }
            if (this.settings.get_boolean('remember'))
                this.settings.set_strv('recent', [p.id, ...this.settings.get_strv('recent')
                    .filter(id => id !== p.id)].slice(0, 3));
        } catch {
            Main.notify('Quack Connect', files ? 'Could not open Files. Check that Nautilus is installed.' :
                'Could not launch. Check your terminal choice and OpenSSH installation.');
        }
    }

    // Like ejecting in Files: GNOME warns if applications still use the share.
    async unmount(mount, p) {
        if (this.unmountRequest) return;
        const request = new Gio.Cancellable();
        const prompt = new ShellMountOperation(mount);
        this.unmountRequest = request;
        try {
            await call(mount, 'unmount_with_operation', Gio.MountUnmountFlags.NONE, prompt.mountOp, request);
        } catch (e) {
            if (!request.is_cancelled() && !(e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED_HANDLED)))
                Main.notify('Quack Connect', `Could not unmount ${p.name}. ${e.message}`);
        } finally {
            prompt.close();
            if (this.unmountRequest === request) this.unmountRequest = null;
        }
    }

    disable() {
        Gio.DBus.session.signal_unsubscribe(this.lossSignal);
        Gio.DBus.system.signal_unsubscribe(this.sleepSignal);
        this.lossSignal = this.sleepSignal = 0;
        this.stopFlash();
        this.panelIcon = null;
        this.fileRequest?.cancel();
        this.fileRequest = null;
        this.terminalRequest?.cancel();
        this.terminalRequest = null;
        this.filePrompt?.close();
        this.filePrompt = null;
        this.unmountRequest?.cancel();
        this.unmountRequest = null;
        this.pendingPrefs?.cancel();
        this.pendingPrefs = null;
        this.snapshot?.cancel();
        this.snapshot = null;
        this.peers.clear();
        this.settings.disconnect(this.positionChanged);
        this.button.destroy();
        this.settings = this.button = this.entry = this.section = this.scroll = this.onlyMatch = null;
    }
}
