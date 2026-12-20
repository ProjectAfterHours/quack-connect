// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import {playQuack} from '../alerts.js';
import {browseRemote, userCancelled, tools, draggable, dropGroup, mountFolder, rememberProject} from './extras.js';
import {openLines} from './lines.js';
import {forget} from '../secrets.js';
import {
    protocolNames, protocols, hasPath, isDav, isEncrypted, defaultPort, familyName, filesUri,
    showsProjectLink, checkedSettings, devices, deviceGicon, validate, methodName, methods, labels,
    groups, read, search
} from '../model.js';

// icon is a themed icon name or a Gio.Icon.
function button(label, icon, action) {
    const b = new Gtk.Button({tooltip_text: label, valign: Gtk.Align.CENTER, css_classes: ['image-button']});
    b.child = new Gtk.Image(typeof icon === 'string' ? {icon_name: icon} : {gicon: icon});
    b.connect('clicked', action);
    return b;
}

// The panel menu uses the same bundled icon.
function projectLinkIcon() {
    const dir = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
    return new Gio.FileIcon({file: dir.get_child('project-link-symbolic.svg')});
}

export function fill(window, settings) {
    checkedSettings(settings);
    window.set_default_size(590, 670);
    const page = new Adw.PreferencesPage({title: 'Connections', icon_name: 'utilities-terminal-symbolic'});
    window.add(page);
    // The title and the search field, full width above the list. The search filters the list in
    // place by name, host, user, group, port or path. Ctrl+F focuses it.
    const heading = new Adw.PreferencesGroup({title: 'Address Book',
        description: 'Drag a connection onto a group to move it. Use the link button to mount a project and copy its local path.'});
    page.add(heading);
    const filter = new Gtk.SearchEntry({placeholder_text: 'Search connections'});
    heading.add(filter);
    const group = new Adw.PreferencesGroup();
    page.add(group);
    filter.connect('search-changed', () => refresh());
    filter.connect('stop-search', () => {
        filter.text = '';
    });
    const keys = new Gtk.ShortcutController({scope: Gtk.ShortcutScope.GLOBAL});
    keys.add_shortcut(new Gtk.Shortcut({trigger: Gtk.ShortcutTrigger.parse_string('<Control>f'),
        action: Gtk.CallbackAction.new(() => filter.grab_focus())}));
    window.add_controller(keys);
    const prefs = new Adw.PreferencesGroup({title: 'Launching'});
    page.add(prefs);
    const positions = ['left', 'center', 'right'];
    const position = new Adw.ComboRow({title: 'Panel position',
        model: Gtk.StringList.new(['Left', 'Center', 'Right']),
        selected: positions.indexOf(settings.get_string('position'))});
    position.connect('notify::selected', () => settings.set_string('position', positions[position.selected]));
    const positionChanged = settings.connect('changed::position', () => {
        position.selected = positions.indexOf(settings.get_string('position'));
    });
    window.connect('destroy', () => settings.disconnect(positionChanged));
    prefs.add(position);
    const alerts = new Adw.PreferencesGroup({title: 'SSH Disconnect Alerts',
        description: 'For new terminal sessions launched here. Alerts use OpenSSH error messages and may miss some disconnects.'});
    page.add(alerts);
    const master = new Adw.SwitchRow({title: 'Notify on Connection Loss'});
    settings.bind('loss-alerts', master, 'active', Gio.SettingsBindFlags.DEFAULT);
    alerts.add(master);
    for (const [key, title] of [['loss-flash', 'Flash Duck Red Three Times'],
        ['loss-notify', 'Show Desktop Notification'], ['loss-sound', 'Play a Quack']]) {
        const option = new Adw.SwitchRow({title});
        settings.bind(key, option, 'active', Gio.SettingsBindFlags.DEFAULT);
        master.bind_property('active', option, 'sensitive', GObject.BindingFlags.SYNC_CREATE);
        alerts.add(option);
    }
    const test = new Adw.ActionRow({title: 'Test Quack', activatable: true});
    test.add_prefix(new Gtk.Image({icon_name: 'audio-volume-high-symbolic'}));
    test.connect('activated', () => playQuack(message => {
        if (window.get_mapped()) window.add_toast(new Adw.Toast({title: message}));
    }));
    alerts.add(test);
    tools(page, window, settings);
    const dd = new Adw.SwitchRow({title: 'Open in ddterm', subtitle: 'Off uses GNOME Terminal. Requires ddterm installed for your user.'});
    prefs.add(dd);
    settings.bind('ddterm', dd, 'active', Gio.SettingsBindFlags.DEFAULT);
    const remember = new Adw.SwitchRow({title: 'Remember Recent Launches',
        subtitle: 'Show up to three recent connections. Turn off to clear.'});
    prefs.add(remember);
    settings.bind('remember', remember, 'active', Gio.SettingsBindFlags.DEFAULT);
    remember.connect('notify::active', () => {
        if (!remember.active) settings.reset('recent');
    });

    const expanded = new Set();
    let rows = [];
    function refresh() {
        rows.forEach(r => group.remove(r));
        rows = [];
        const add = row => { group.add(row); rows.push(row); };
        let profiles;
        try {
            profiles = read(settings);
        } catch {
            add(new Adw.ActionRow({title: 'Invalid address book', subtitle: 'Saved data was left untouched'}));
            return;
        }
        const create = new Adw.ActionRow({title: 'New Connection', activatable: true});
        create.add_prefix(new Gtk.Image({icon_name: 'list-add-symbolic'}));
        create.connect('activated', () => edit());
        add(create);
        const query = filter.text.trim();
        const sorted = search(profiles, query);
        if (query && !sorted.length)
            add(new Adw.ActionRow({title: 'No Matching Connections', use_markup: false, subtitle: `Nothing matches “${query}”`}));
        function device(p) {
            const row = new Adw.ActionRow({title: p.name, use_markup: false, activatable: true,
                subtitle: [(p.user ? p.user + '@' : '') + p.host + (p.path ?? ''), p.port, methodName(p)].filter(Boolean).join('  ·  ')});
            if (p.group) row.margin_start = 24;
            draggable(row, p);
            row.add_prefix(new Gtk.Image({gicon: deviceGicon(p)}));
            if (p.favorite) row.add_suffix(new Gtk.Image({icon_name: 'starred-symbolic'}));
            if (showsProjectLink(p))
                row.add_suffix(button('Mount or manage project', projectLinkIcon(), () => mountFolder(window, p, settings)));
            row.add_suffix(button('Edit connection', 'document-edit-symbolic', () => edit(p)));
            row.connect('activated', () => edit(p));
            return row;
        }
        for (const [name, members] of groups(sorted)) {
            const section = new Adw.ExpanderRow({title: name, use_markup: false,
                subtitle: members.length === 1 ? '1 connection' : members.length + ' connections'});
            section.add_prefix(new Gtk.Image({icon_name: 'folder-symbolic'}));
            for (const member of members) section.add_row(device(member));
            // While searching, groups open to show what matched.
            section.expanded = !!query || expanded.has(name);
            section.connect('notify::expanded', () => {
                if (query) return;
                if (section.expanded) expanded.add(name);
                else expanded.delete(name);
            });
            dropGroup(section, name, settings);
            add(section);
        }
        if (!query && sorted.some(p => p.group)) {
            const ungrouped = new Adw.ActionRow({title: 'Ungrouped', subtitle: 'Drop here to remove a group assignment'});
            dropGroup(ungrouped, '', settings);
            add(ungrouped);
        }
        for (const p of sorted) {
            if (!p.group) add(device(p));
        }
    }

    function edit(original = null) {
        const dialog = new Adw.Dialog({title: original ? 'Edit Connection' : 'New Connection',
            content_width: 460, content_height: 640});
        const body = new Adw.ToolbarView();
        dialog.child = body;
        const bar = new Adw.HeaderBar();
        body.add_top_bar(bar);
        const footer = new Gtk.Box({spacing: 12, margin_start: 12, margin_end: 12,
            margin_bottom: 12, margin_top: 8});
        body.add_bottom_bar(footer);
        const del = new Gtk.Button({label: 'Delete…', visible: !!original,
            valign: Gtk.Align.CENTER, css_classes: ['destructive-action']});
        footer.append(del);
        const status = new Gtk.Label({label: original ? 'Changes save automatically' :
            'Enter a name and host to save automatically', wrap: true,
            hexpand: true, xalign: 1, css_classes: ['caption']});
        footer.append(status);
        const form = new Adw.PreferencesPage();
        body.content = form;
        const fields = new Adw.PreferencesGroup({description: 'Leave user and port blank for SSH defaults. Choose a group or type a new name.'});
        form.add(fields);
        const protocol = new Adw.ComboRow({title: 'Connection type',
            model: Gtk.StringList.new(protocolNames), selected: protocols.indexOf(original?.protocol ?? 'ssh')});
        fields.add(protocol);
        const entries = {};
        for (const [key, title] of Object.entries({name: 'Display name', host: 'Host or SSH alias',
            user: 'Username (optional)', port: 'Port (optional)', path: 'Remote path', group: 'Group (optional)'})) {
            const field = new Adw.EntryRow({title, text: original?.[key] ?? (key === 'path' ? '/' : '')});
            entries[key] = field;
            fields.add(field);
        }
        const names = groups(read(settings)).map(([name]) => name);
        if (names.length) {
            const choices = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
            const scroll = new Gtk.ScrolledWindow({child: choices, max_content_height: 220,
                propagate_natural_height: true, min_content_width: 180});
            const popover = new Gtk.Popover({child: scroll});
            for (const name of ['', ...names]) {
                const choice = new Gtk.Button({label: name || 'No group', css_classes: ['flat']});
                choice.connect('clicked', () => {
                    entries.group.text = name;
                    popover.popdown();
                });
                choices.append(choice);
            }
            entries.group.add_suffix(new Gtk.MenuButton({popover, icon_name: 'pan-down-symbolic',
                tooltip_text: 'Choose group', valign: Gtk.Align.CENTER, css_classes: ['flat']}));
        }
        const fav = new Adw.SwitchRow({title: 'Favorite', active: original?.favorite ?? false});
        fields.add(fav);
        const type = new Adw.ComboRow({title: 'Device icon', model: Gtk.StringList.new(devices),
            selected: Math.max(0, devices.indexOf(original?.device))});
        const icon = new Gtk.Image({gicon: deviceGicon(original ?? {})});
        type.add_prefix(icon);
        fields.add(type);
        const sftp = new Adw.SwitchRow({title: 'SFTP',
            subtitle: 'Turn off for devices without SFTP, such as most routers and switches',
            active: original?.sftp !== false});
        fields.add(sftp);
        let linkOverride = original?.showProjectLink;
        const link = new Adw.SwitchRow({title: 'Show Project Link',
            subtitle: 'Show the chain icon to copy a mounted folder path (FUSE) for use in other applications',
            active: showsProjectLink(original ?? {})});
        fields.add(link);
        sftp.connect('notify::active', () => {
            link.visible = !sftp.visible || sftp.active;
            queue();
        });
        const server = new Adw.SwitchRow({title: 'Terminal Server',
            subtitle: 'Reach console lines on async serial ports through this router (Cisco IOS)',
            active: original?.terminalServer ?? false});
        fields.add(server);
        const consoles = new Adw.ActionRow({title: 'Console Lines', subtitle: 'Find, set up, identify and name the lines',
            activatable: true});
        consoles.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        fields.add(consoles);
        function showServer() {
            server.visible = sftp.visible && devices[type.selected] === 'Router';
            consoles.visible = server.visible && server.active;
        }
        server.connect('notify::active', () => {
            showServer();
            queue();
        });
        consoles.connect('activated', () => {
            persist();
            const profile = read(settings).find(p => p.id === id);
            if (profile?.terminalServer) openLines(dialog, profile, settings);
            else report('Enter a name, host and username first.', true);
        });
        const linkChanged = link.connect('notify::active', () => {
            linkOverride = link.active;
            dirty = true;
            persist();
        });
        type.connect('notify::selected', () => {
            if (linkOverride === undefined) {
                GObject.signal_handler_block(link, linkChanged);
                link.active = showsProjectLink({device: devices[type.selected]});
                GObject.signal_handler_unblock(link, linkChanged);
            }
            icon.gicon = deviceGicon({device: devices[type.selected]});
            showServer();
            queue();
        });
        const monitor = new Adw.SwitchRow({title: 'Show Existing SSH Transport',
            subtitle: 'Matches local SSH sockets by numeric IP and port (default 22). Hostnames and aliases show no badge.',
            active: original?.monitor ?? false});
        fields.add(monitor);
        monitor.connect('notify::active', queue);
        const auth = new Adw.PreferencesGroup({title: 'Terminal Authentication',
            description: 'Files uses Nautilus and your SSH configuration. Use a configured SSH alias for both.'});
        form.add(auth);
        const method = new Adw.ComboRow({title: 'Method', model: Gtk.StringList.new(labels),
            selected: methods.indexOf(original?.auth ?? 'auto')});
        auth.add(method);
        const paths = {};
        function picker(key, title) {
            paths[key] = original?.[key] ?? '';
            const row = new Adw.ActionRow({title, use_markup: false, subtitle_lines: 1,
                subtitle: paths[key] || 'Choose a local file'});
            const choose = button('Select ' + title.toLowerCase(), 'folder-open-symbolic', () => {
                const chooser = new Gtk.FileDialog({title: 'Select ' + title.toLowerCase()});
                const dir = GLib.build_filenamev([GLib.get_home_dir(), '.ssh']);
                if (GLib.file_test(dir, GLib.FileTest.IS_DIR))
                    chooser.initial_folder = Gio.File.new_for_path(dir);
                chooser.open(window, null, (source, result) => {
                    if (finished) return;
                    try {
                        const path = source.open_finish(result).get_path();
                        if (!path || !GLib.file_test(path, GLib.FileTest.IS_REGULAR))
                            throw Error('Choose a local file.');
                        paths[key] = path;
                        row.subtitle = path;
                        dirty = true;
                        persist();
                    } catch (e) {
                        if (!userCancelled(e))
                            report(e.message, true);
                    }
                });
            });
            row.add_suffix(choose);
            row.activatable_widget = choose;
            auth.add(row);
            return row;
        }
        const identity = picker('identity', 'Identity file');
        const certificate = picker('certificate', 'SSH user certificate');
        function showMethod() {
            const mode = methods[method.selected];
            identity.visible = mode === 'key' || mode === 'certificate';
            certificate.visible = mode === 'certificate';
        }
        showMethod();
        method.connect('notify::selected', () => {
            showMethod();
            dirty = true;
            persist();
        });
        const sshDescription = fields.description;
        function updateProtocol() {
            const kind = {protocol: protocols[protocol.selected]};
            const remote = hasPath(kind);
            auth.visible = monitor.visible = sftp.visible = !remote;
            link.visible = !sftp.visible || sftp.active;
            showServer();
            entries.path.visible = remote;
            entries.host.title = remote ? 'Hostname or IP address' : 'Host or SSH alias';
            entries.port.title = remote ? `Port (default ${defaultPort(kind)})` : 'Port (optional)';
            if (!remote)
                fields.description = sshDescription;
            else if (!isEncrypted(kind))
                fields.description = `${isDav(kind) ? 'HTTP' : 'FTP'} is unencrypted. Passwords and files may be exposed. ` +
                    `Use ${isDav(kind) ? 'HTTPS' : 'FTPS'} when available.`;
            else if (kind.protocol === 'smb')
                fields.description = 'Enter the server and a share such as /Public/. GNOME handles sign-in.';
            else
                fields.description = `Enter the server and a starting folder such as ${isDav(kind) ? '/webdav/' : '/'}. ` +
                    'GNOME handles certificates and sign-in.' + (isDav(kind) ? '' : ' Leave the username blank for anonymous FTP.');
        }
        updateProtocol();
        protocol.connect('notify::selected', () => { updateProtocol(); queue(); });
        const id = original?.id ?? GLib.uuid_string_random();
        let timer = 0;
        let finished = false;
        let dirty = false;
        function stopTimer() {
            if (timer) GLib.source_remove(timer);
            timer = 0;
        }
        function report(message, invalid = false) {
            status.label = message;
            if (invalid) status.add_css_class('error');
            else status.remove_css_class('error');
        }
        function draft() {
            const profile = {id, device: devices[type.selected], monitor: monitor.active, favorite: fav.active, auth: methods[method.selected]};
            profile.protocol = protocols[protocol.selected];
            if (hasPath(profile)) {
                profile.auth = 'auto';
                profile.monitor = false;
            }
            if (linkOverride !== undefined) profile.showProjectLink = linkOverride;
            if (!hasPath(profile) && !sftp.active) profile.sftp = false;
            if (server.visible && server.active) profile.terminalServer = true;
            if (auth.visible && identity.visible) {
                if (!paths.identity) throw Error('Choose an identity file.');
                profile.identity = paths.identity;
            }
            if (auth.visible && certificate.visible) {
                if (!paths.certificate) throw Error('Choose an SSH user certificate.');
                profile.certificate = paths.certificate;
            }
            for (const [key, entry] of Object.entries(entries))
                if (key !== 'path' || hasPath(profile)) profile[key] = entry.text.trim();
            if (hasPath(profile) && !profile.path) profile.path = '/';
            return profile;
        }

        let browsing = null;
        const browse = new Gtk.Button({label: 'Browse…', tooltip_text: 'Browse remote folders',
            valign: Gtk.Align.CENTER});
        entries.path.add_suffix(browse);
        browse.connect('clicked', async () => {
            if (browsing || finished) return;
            const request = browsing = new Gio.Cancellable();
            browse.sensitive = false;
            try {
                const profile = draft();
                if (!profile.host) throw Error('Enter a hostname or IP address first.');
                if (!profile.name) profile.name = familyName(profile);
                const path = await browseRemote(window, profile, request);
                if (!path || finished || request.is_cancelled()) return;
                const latest = draft();
                if (!latest.name) latest.name = familyName(latest);
                if (filesUri(latest) !== filesUri(profile))
                    throw Error('Connection changed. Browse again.');
                entries.path.text = path;
                if (dirty) persist();
            } catch (error) {
                if (!finished && !request.is_cancelled() && !userCancelled(error))
                    report(error.message, true);
            } finally {
                browsing = null;
                if (!finished) browse.sensitive = true;
            }
        });
        function persist() {
            stopTimer();
            if (finished || !dirty) return;
            try {
                const profile = draft();
                if (!profile.name || !profile.host)
                    throw Error('Name and host are required.');
                validate(profile);
                const list = read(settings);
                const index = list.findIndex(item => item.id === id);
                if (index < 0 && del.visible)
                    throw Error('Connection no longer exists.');
                if (list.some(item => item.id !== id &&
                    item.name.toLowerCase() === profile.name.toLowerCase()))
                    throw Error('Choose a different display name.');
                const old = list[index];
                const moved = old && ((old.protocol ?? 'ssh') !== profile.protocol ||
                    old.host !== profile.host || old.user !== profile.user || old.port !== profile.port);
                if (index < 0) list.push(profile);
                else list[index] = profile;
                if (profile.group) expanded.add(profile.group);
                if (!settings.set_string('profiles', JSON.stringify(list)))
                    throw Error('Settings are read-only.');
                if (moved) rememberProject(settings, id, null);
                dirty = false;
                del.visible = true;
                report('Saved');
            } catch (e) {
                report('Not saved. ' + e.message, true);
            }
        }
        function queue() {
            if (finished) return;
            dirty = true;
            stopTimer();
            report('Editing…');
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                timer = 0;
                persist();
                return GLib.SOURCE_REMOVE;
            });
        }
        for (const entry of Object.values(entries)) {
            entry.connect('changed', queue);
            entry.connect('entry-activated', persist);
        }
        fav.connect('notify::active', () => {
            dirty = true;
            persist();
        });
        function finish() {
            browsing?.cancel();
            persist();
            finished = true;
        }
        const closing = window.connect('close-request', () => {
            finish();
            return false;
        });
        dialog.connect('closed', () => {
            window.disconnect(closing);
            finish();
        });
        del.connect('clicked', () => {
            stopTimer();
            const confirm = new Adw.AlertDialog({heading: 'Delete this connection?',
                body: 'This removes only the local shortcut. Your SSH files stay unchanged.'});
            confirm.add_response('cancel', 'Cancel');
            confirm.add_response('delete', 'Delete');
            confirm.close_response = 'cancel';
            confirm.default_response = 'cancel';
            confirm.set_response_appearance('delete', Adw.ResponseAppearance.DESTRUCTIVE);
            confirm.connect('response', (_d, response) => {
                if (response !== 'delete') {
                    persist();
                    return;
                }
                try {
                    const keep = read(settings).filter(p => p.id !== id);
                    if (!settings.set_string('profiles', JSON.stringify(keep)))
                        throw Error('Settings are read-only.');
                    browsing?.cancel();
                    rememberProject(settings, id, null);
                    // Terminal-server logins saved in GNOME Keyring go with the connection.
                    forget(id).catch(e => console.warn(e.message));
                    finished = true;
                    settings.set_strv('recent', settings.get_strv('recent').filter(key => key !== id));
                    dialog.close();
                } catch (e) {
                    report(e.message, true);
                }
            });
            confirm.present(dialog);
        });
        dialog.focus_widget = entries.name;
        dialog.present(window);
    }
    refresh();
    function checkProject() {
        const raw = settings.get_string('project-request');
        if (!raw) return;
        settings.reset('project-request');
        const [stamp, id, kind] = raw.split(':');
        const age = GLib.get_real_time() - Number(stamp);
        if (!(age >= 0 && age < 30000000)) return;
        try {
            const profile = read(settings).find(p => p.id === id);
            if (profile?.terminalServer && kind === 'lines') openLines(window, profile, settings);
            else if (profile && !kind) mountFolder(window, profile, settings);
        } catch (error) {
            console.warn(error.message);
        }
    }
    const projectRequest = settings.connect('changed::project-request', checkProject);
    window.connect('map', checkProject);
    const changed = settings.connect('changed::profiles', refresh);
    function checkNew() {
        if (!settings.get_boolean('new-profile')) return;
        settings.reset('new-profile');
        if (window.get_visible_dialog()) {
            window.add_toast(new Adw.Toast({title: 'Close the current dialog to start a new connection'}));
            return;
        }
        edit();
    }
    const requested = settings.connect('changed::new-profile', checkNew);
    window.connect('close-request', () => {
        settings.disconnect(projectRequest);
        settings.disconnect(changed);
        settings.disconnect(requested);
        return false;
    });
    checkNew();
}
