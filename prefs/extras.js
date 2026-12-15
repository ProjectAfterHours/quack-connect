// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import {exportFull, fullFormat, prepareFull, restoreFull, snapshot} from './backup.js';
import {importBook, exportCsv} from './csv.js';
import {transfer, exportBook, read, filesUri, isDav} from '../model.js';

// Gio.File is an interface implemented by several private classes, so Gio._promisify()
// cannot patch it reliably. Wrap each async call instead.
function call(object, method, ...args) {
    return new Promise((resolve, reject) => {
        const start = object[method + '_async'] ?? object[method];
        start.call(object, ...args, (source, result) => {
            try { resolve(source[method + '_finish'](result)); }
            catch (e) { reject(e); }
        });
    });
}

// Closing a dialog or cancelling a request is not an error to report.
export function userCancelled(e) {
    return e instanceof GLib.Error && (e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED) ||
        e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) || e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED_HANDLED));
}

function message(window, heading, body) {
    const notice = new Adw.AlertDialog({heading, body, body_use_markup: false});
    notice.add_response('close', 'Close');
    notice.present(window);
}

export function action(title, subtitle, icon, fn) {
    const row = new Adw.ActionRow({title, subtitle, activatable: true, use_markup: false});
    row.add_prefix(new Gtk.Image({icon_name: icon}));
    row.connect('activated', () => {
        Promise.resolve().then(fn).catch(e => {
            if (!userCancelled(e))
                message(row, 'Could not finish', e.message);
        });
    });
    return row;
}

function countLabel(n, noun) {
    return n + ' ' + noun + (n === 1 ? '' : 's');
}

function importPreview(added, skipped, errors, ssh) {
    const count = added.length;
    const dialog = new Adw.AlertDialog({
        heading: count ? 'Import ' + countLabel(count, 'connection') + '?' : 'No new connections',
        body: 'Existing connections will be kept.',
        prefer_wide_layout: true});
    const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12});
    dialog.extra_child = content;
    const summary = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 5});
    content.append(summary);
    function status(icon, color, label) {
        const line = new Gtk.Box({spacing: 9});
        line.append(new Gtk.Image({icon_name: icon, css_classes: [color]}));
        line.append(new Gtk.Label({label, xalign: 0, wrap: true}));
        summary.append(line);
    }
    status('object-select-symbolic', count ? 'success' : 'dim-label', countLabel(count, 'new connection'));
    status('edit-undo-symbolic', 'dim-label', ssh ?
        skipped + (skipped === 1 ? ' alias' : ' aliases') + ' skipped (duplicate or unsupported)' :
        countLabel(skipped, 'duplicate') + ' skipped');
    status('dialog-warning-symbolic', errors.length ? 'error' : 'dim-label', countLabel(errors.length, 'invalid row'));

    function section(title, widget) {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6});
        box.append(new Gtk.Label({label: title, xalign: 0, css_classes: ['heading']}));
        box.append(widget);
        content.append(box);
    }
    if (count) {
        const list = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
        for (const p of added.slice(0, 6)) {
            const text = p.name + ' · ' + p.host;
            list.append(new Gtk.Label({label: text, xalign: 0, wrap: true, wrap_mode: 2}));
        }
        if (count > 6) list.append(new Gtk.Label({label: 'And ' + (count - 6) + ' more', xalign: 0}));
        section('Ready to import', count === 1 ? list : new Gtk.ScrolledWindow({child: list, max_content_height: 105,
            propagate_natural_height: true, hscrollbar_policy: Gtk.PolicyType.NEVER}));
    }
    if (errors.length) {
        const details = new Gtk.TextView({editable: false, cursor_visible: false,
            wrap_mode: Gtk.WrapMode.WORD_CHAR, pixels_below_lines: 6,
            top_margin: 10, bottom_margin: 4, left_margin: 12, right_margin: 12});
        details.buffer.text = errors.join('\n');
        details.buffer.place_cursor(details.buffer.get_start_iter());
        const scroll = new Gtk.ScrolledWindow({child: details,
            max_content_height: 150, propagate_natural_height: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER});
        const card = new Gtk.Box({css_classes: ['card'], overflow: Gtk.Overflow.HIDDEN});
        scroll.hexpand = true;
        card.append(scroll);
        section('Validation errors', card);
    }
    dialog.add_response('cancel', count ? 'Cancel' : 'Close');
    dialog.set_close_response('cancel');
    if (count) {
        const label = count === 1 ? 'Import Valid Connection' : 'Import Valid Connections';
        dialog.add_response('import', errors.length ? label : 'Import');
        dialog.set_response_appearance('import', Adw.ResponseAppearance.SUGGESTED);
    }
    return dialog;
}

export function tools(page, window, settings) {
    const section = new Adw.PreferencesGroup({title: 'Address book tools',
        description: 'Import only trusted files. Exports include usernames, servers and key paths. No key contents are copied.'});
    page.add(section);
    const config = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_home_dir(), '.ssh', 'config']));
    async function load(file, ssh) {
        if (!file.is_native()) throw Error('Choose a local file.');
        const info = file.query_info('standard::size,standard::type', 0, null);
        if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > 2097152)
            throw Error('Choose a regular file up to 2 MiB.');
        const [, bytes] = file.load_contents(null);
        const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
        if (!ssh && text.trimStart().startsWith('{')) {
            const data = JSON.parse(text);
            if (data.format === fullFormat) {
                const before = snapshot(settings);
                const plan = prepareFull(data);
                const n = read(settings).length;
                const dialog = new Adw.AlertDialog({
                    heading: 'Restore full backup?',
                    body: 'Replace ' + countLabel(n, 'current connection') + ' with ' +
                        countLabel(plan.profiles.length, 'connection') + ' from this backup?\n\n' +
                        'This also replaces launch preferences, recent connections and saved project paths. ' +
                        'Changes made since the backup will be lost.',
                    prefer_wide_layout: true});
                dialog.add_response('cancel', 'Cancel');
                dialog.add_response('restore', 'Replace and Restore');
                dialog.set_close_response('cancel');
                dialog.set_default_response('cancel');
                dialog.set_response_appearance('restore', Adw.ResponseAppearance.DESTRUCTIVE);
                if (await call(dialog, 'choose', window, null) !== 'restore') return;
                restoreFull(settings, before, plan);
                window.add_toast(new Adw.Toast({title: 'Full backup restored'}));
                return;
            }
        }
        const before = settings.get_string('profiles');
        const existing = read(settings);
        const {added, skipped, errors = []} = ssh ? transfer(text, true, existing) : importBook(text, existing);
        const confirm = importPreview(added, skipped, errors, ssh);
        if (await call(confirm, 'choose', window, null) !== 'import' || !added.length) return;
        if (settings.get_string('profiles') !== before)
            throw Error('The address book changed. Review the import again.');
        if (!settings.set_string('profiles', JSON.stringify([...existing, ...added])))
            throw Error('Settings are read-only.');
        window.add_toast(new Adw.Toast({title: countLabel(added.length, 'connection') + ' imported'}));
    }
    async function save(name, bytes, notice) {
        const file = await call(new Gtk.FileDialog({initial_name: name}), 'save', window, null);
        if (!file.is_native()) throw Error('Choose a local destination.');
        const suffix = name.slice(name.lastIndexOf('.'));
        if (!file.get_basename().toLowerCase().endsWith(suffix))
            throw Error('Use a filename ending in ' + suffix + '.');
        file.replace_contents(bytes, null, false,
            Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        window.add_toast(new Adw.Toast({title: notice}));
    }
    function download(name) {
        const dir = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
        const [, bytes] = dir.get_child(name).load_contents(null);
        return save(name, bytes, 'CSV saved');
    }
    section.add(action('Import address book', 'Merge CSV or JSON, or restore a full backup', 'document-open-symbolic',
        async () => load(await call(new Gtk.FileDialog(), 'open', window, null), false)));
    const format = new Adw.ComboRow({title: 'Export format',
        model: Gtk.StringList.new(['CSV spreadsheet', 'JSON backup', 'Full JSON backup']), selected: 0});
    section.add(format);
    const exportRow = action('Export address book', 'Save connections in the selected format', 'document-save-symbolic', () => {
        const full = format.selected === 2;
        const csv = format.selected === 0;
        const contents = full ? exportFull(settings) : csv ? exportCsv(read(settings)) : exportBook(read(settings));
        const bytes = new TextEncoder().encode(contents);
        if (bytes.length > 2097152) throw Error('This export exceeds the 2 MiB import limit.');
        return save(full ? 'Quack-Connect-Full.json' : 'Quack-Connect.' + (csv ? 'csv' : 'json'), bytes,
            full ? 'Full backup saved' : 'Address book exported');
    });
    format.connect('notify::selected', () => {
        exportRow.subtitle = format.selected === 2 ?
            'Includes launch preferences, recent connections and saved project paths. Restoring replaces current data.' :
            'Save connections in the selected format';
    });
    section.add(exportRow);
    section.add(action('Download CSV template', 'Column headings only', 'document-save-symbolic',
        () => download('Quack-Template.csv')));
    section.add(action('Download test CSV', 'Five fictional connections for testing', 'document-save-symbolic',
        () => download('Quack-Test.csv')));
    section.add(action('Import SSH config', 'Literal Host aliases in ~/.ssh/config', 'document-open-symbolic',
        () => load(config, true)));
}

export function dropGroup(widget, group, settings) {
    const drop = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
    drop.connect('drop', (_target, value) => {
        const list = read(settings);
        const item = list.find(p => 'quack:' + p.id === value);
        if (!item || item.group === group) return false;
        item.group = group;
        return settings.set_string('profiles', JSON.stringify(list));
    });
    widget.add_controller(drop);
}

export function draggable(row, profile) {
    const source = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
    source.connect('prepare', () => Gdk.ContentProvider.new_for_value('quack:' + profile.id));
    row.add_controller(source);
}

const busy = new WeakSet();

export async function mountFolder(window, p, settings) {
    if (busy.has(window)) return;
    busy.add(window);
    const cancel = new Gio.Cancellable();
    const closing = window.connect('close-request', () => {
        cancel.cancel();
        return false;
    });
    try {
        await manageProject(window, p, settings, cancel);
    } catch (e) {
        if (!cancel.is_cancelled() && !userCancelled(e))
            message(window, 'Could not manage project', e.message);
    } finally {
        if (!cancel.is_cancelled()) window.disconnect(closing);
        busy.delete(window);
    }
}

export function rememberProject(settings, id, path) {
    const paths = settings.get_value('project-paths').deep_unpack();
    if (path) paths[id] = path;
    else delete paths[id];
    settings.set_value('project-paths', new GLib.Variant('a{ss}', paths));
}

function belongs(path, base) {
    return !!path && GLib.canonicalize_filename(path, '/') === path &&
        (path === base || path.startsWith(base + '/'));
}

// Keep navigation on the actual mount. A portal chooser may ignore a remote initial folder.
function remotePath(folder) {
    const path = GLib.Uri.parse(folder.get_uri(), GLib.UriFlags.NONE).get_path();
    return path.endsWith('/') ? path : path + '/';
}

function chooseFolder(window, profile, root, start, cancel, connection = false) {
    return new Promise(resolve => {
        const dialog = new Adw.Dialog({title: connection ? 'Browse WebDAV' : 'Choose Project Folder', content_width: 480, content_height: 490});
        const view = new Adw.ToolbarView();
        const header = new Adw.HeaderBar();
        const up = new Gtk.Button({icon_name: 'go-up-symbolic', tooltip_text: 'Parent folder'});
        const select = new Gtk.Button({label: connection ? 'Use This Folder' : 'Select', css_classes: ['suggested-action', 'pill']});
        header.pack_start(up);
        header.pack_end(select);
        view.add_top_bar(header);
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10,
            margin_start: 16, margin_end: 16, margin_bottom: 16});
        const location = new Gtk.Label({xalign: 0, wrap: true, wrap_mode: 2, selectable: true});
        const status = new Gtk.Label({xalign: 0, wrap: true, css_classes: ['dim-label']});
        const scroll = new Gtk.ScrolledWindow({vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER});
        box.append(location);
        box.append(status);
        box.append(scroll);
        view.content = box;
        dialog.child = view;
        let current, pending, selected = null;
        const closed = cancel.connect(() => dialog.close());
        dialog.connect('closed', () => {
            pending?.cancel();
            if (!cancel.is_cancelled()) cancel.disconnect(closed);
            resolve(selected);
        });
        async function browse(folder) {
            pending?.cancel();
            const request = pending = new Gio.Cancellable();
            current = folder;
            up.sensitive = !folder.equal(root);
            select.sensitive = false;
            const path = isDav(profile) ? remotePath(folder) : '/' + (root.get_relative_path(folder) ?? '');
            location.label = profile.name + '  ·  ' + profile.host + '\n' + path;
            status.label = 'Loading folders…';
            const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
            scroll.child = list;
            let entries;
            try {
                entries = await call(folder, 'enumerate_children', 'standard::name,standard::type',
                    Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, request);
                const names = [];
                while (!request.is_cancelled()) {
                    const batch = await call(entries, 'next_files', 128, GLib.PRIORITY_DEFAULT, request);
                    if (!batch.length) break;
                    for (const info of batch)
                        if (info.get_file_type() === Gio.FileType.DIRECTORY) names.push(info.get_name());
                }
                if (request.is_cancelled()) return;
                for (const name of names.sort((a, b) => a.localeCompare(b))) {
                    if (!name || name === '.' || name === '..' || name.includes('/')) continue;
                    const child = folder.get_child(name);
                    if (!child.has_prefix(root)) continue;
                    const row = new Adw.ActionRow({title: name, use_markup: false, activatable: true});
                    row.add_prefix(new Gtk.Image({icon_name: 'folder-symbolic'}));
                    row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
                    row.connect('activated', () => browse(child));
                    list.append(row);
                }
                status.label = names.length ? 'Select this folder or open a subfolder.' : 'No subfolders';
                select.sensitive = true;
            } catch (error) {
                if (!request.is_cancelled()) status.label = error.message;
            } finally {
                if (entries) await call(entries, 'close', GLib.PRIORITY_DEFAULT, null).catch(() => {});
            }
        }
        up.connect('clicked', () => {
            if (current.has_prefix(root)) browse(current.get_parent());
        });
        select.connect('clicked', () => {
            selected = current;
            dialog.close();
        });
        dialog.present(window);
        browse(start);
    });
}

async function ensureMount(window, root, cancel) {
    const operation = () => new Gtk.MountOperation({parent: window});
    const current = () => call(root, 'find_enclosing_mount', 0, cancel);
    let mount;
    try {
        mount = await current();
    } catch (e) {
        if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_MOUNTED) &&
            !e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) throw e;
        try {
            await call(root, 'mount_enclosing_volume', 0, operation(), cancel);
        } catch (err) {
            if (!err.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.ALREADY_MOUNTED)) throw err;
        }
        mount = await current();
    }
    return {mount, current, operation};
}

export async function browseWebDav(window, profile, cancel) {
    if (!isDav(profile)) throw Error('Choose WebDAV first.');
    const uri = filesUri(profile);
    const {mount} = await ensureMount(window, Gio.File.new_for_uri(uri), cancel);
    if (cancel.is_cancelled()) return null;
    const start = Gio.File.new_for_uri(uri);
    const root = mount.get_root();
    const boundary = start.equal(root) || start.has_prefix(root) ? root : start;
    const selected = await chooseFolder(window, profile, boundary, start, cancel, true);
    return selected && !cancel.is_cancelled() ? remotePath(selected) : null;
}

async function manageProject(window, p, settings, cancel) {
    const label = isDav(p) ? 'WebDAV' : 'SFTP';
    const {mount, current, operation} = await ensureMount(window, Gio.File.new_for_uri(filesUri(p)), cancel);
    // Limit the chooser to the configured collection even on a broader mount.
    const remote = isDav(p) ? Gio.File.new_for_uri(filesUri(p)) : mount.get_root();
    const mountBase = mount.get_root().get_path();
    const base = remote.get_path();
    if (!belongs(base, mountBase) || !base?.startsWith(GLib.get_user_runtime_dir() + '/gvfs/'))
        throw Error('No local GVfs path is available. Check that gvfs-fuse is installed and running.');
    let path = settings.get_value('project-paths').deep_unpack()[p.id];
    // A saved project can be a sibling of the new browsing default on the same mount.
    if (!belongs(path, mountBase)) path = null;
    const resolve = value => value === mountBase ? mount.get_root() :
        mount.get_root().resolve_relative_path(value.slice(mountBase.length + 1));
    let start = path && belongs(path, base) ? resolve(path) : remote;
    while (!cancel.is_cancelled()) {
        if (!path) {
            const folder = await chooseFolder(window, p, remote, start, cancel);
            if (!folder || cancel.is_cancelled()) return;
            if ((await current()).get_root().get_path() !== mountBase) throw Error('The remote mount changed. Try again.');
            path = folder.get_path();
            if (!belongs(path, base)) throw Error('Choose a folder on this share.');
            rememberProject(settings, p.id, path);
        }
        const dialog = new Adw.AlertDialog({heading: label + ' project', body_use_markup: false,
            body: p.name + '\n' + path + '\n\nEdits affect the server. Share only the intended project folder.'});
        for (const [id, label] of [['copy', 'Copy Local Path'], ['open', 'Open Mounted Folder'],
            ['change', 'Choose Different Folder'], ['unmount', 'Unmount'], ['close', 'Close']])
            dialog.add_response(id, label);
        dialog.set_response_appearance('copy', Adw.ResponseAppearance.SUGGESTED);
        dialog.set_close_response('close');
        const result = await call(dialog, 'choose', window, cancel);
        if (result === 'close') return;
        if (result === 'change') {
            start = belongs(path, base) ? resolve(path) : remote;
            path = null;
            continue;
        }
        if (result === 'unmount') {
            const confirm = new Adw.AlertDialog({heading: 'Unmount ' + label + ' share?', body_use_markup: false,
                body: 'This disconnects the entire share at ' + mountBase + '. Save your work and close files in other apps first.'});
            confirm.add_response('cancel', 'Cancel');
            confirm.add_response('unmount', 'Unmount');
            confirm.set_close_response('cancel');
            confirm.set_response_appearance('unmount', Adw.ResponseAppearance.DESTRUCTIVE);
            if (await call(confirm, 'choose', window, cancel) !== 'unmount') return;
            await call(mount, 'unmount_with_operation', Gio.MountUnmountFlags.NONE, operation(), cancel);
            rememberProject(settings, p.id, null);
            window.add_toast(new Adw.Toast({title: label + ' share unmounted'}));
            return;
        }
        if ((await current()).get_root().get_path() !== mountBase) throw Error('The remote mount changed. Try again.');
        const info = await call(resolve(path), 'query_info',
            'standard::type', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancel);
        if (info.get_file_type() !== Gio.FileType.DIRECTORY) throw Error('Choose a valid project directory.');
        if (result === 'copy') {
            window.get_clipboard().set(path);
            window.add_toast(new Adw.Toast({title: 'Local path copied'}));
        } else if (result === 'open') {
            Gio.Subprocess.new(['nautilus', '--', resolve(path).get_uri()], Gio.SubprocessFlags.NONE);
        }
        return;
    }
}
