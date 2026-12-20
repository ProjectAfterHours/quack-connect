// SPDX-License-Identifier: GPL-3.0-or-later
// Console Lines: find, set up, identify, rename and clear the lines of a terminal server.
// Every change shows the exact IOS commands first, and the router password lives only for the
// action that asked for it.
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import {message} from './extras.js';
import {read, savedLines} from '../model.js';
import {
    findLines, writeConfig, runCommands, setupCommands, nameCommands, identify, states, NAME
} from './router.js';

// Results that need someone to look at the device.
const attention = ['login', 'refused', 'failed', 'speed', 'output', 'left'];

function ask(parent, heading, body, extra, accept, appearance = Adw.ResponseAppearance.SUGGESTED) {
    return new Promise(resolve => {
        const dialog = new Adw.AlertDialog({heading, body, body_use_markup: false, extra_child: extra,
            default_response: 'accept', close_response: 'cancel'});
        dialog.add_response('cancel', 'Cancel');
        dialog.add_response('accept', accept);
        dialog.set_response_appearance('accept', appearance);
        dialog.connect('response', (_dialog, response) => resolve(response === 'accept'));
        dialog.present(parent);
    });
}

function boxed(...rows) {
    const list = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
    for (const row of rows) list.append(row);
    return list;
}

async function askPassword(parent, profile) {
    const entry = new Adw.PasswordEntryRow({title: 'Password', activates_default: true});
    const ok = await ask(parent, 'Router Password',
        `Quack logs in to ${profile.host} as ${profile.user} for this action only and does not save the password.`,
        boxed(entry), 'Continue');
    return ok ? entry.text : null;
}

// Asked only after Identify found devices sitting at their own login prompt.
async function askDeviceLogin(parent, lines) {
    const user = new Adw.EntryRow({title: 'Username'});
    const password = new Adw.PasswordEntryRow({title: 'Password', activates_default: true});
    const names = lines.map(line => line.name || line.port).join(', ');
    const ok = await ask(parent, `${lines.length} Device${lines.length > 1 ? 's' : ''} Ask for a Login`,
        `Quack reached ${names}, and they show their own login prompt. Enter their login to read their ` +
        'names. Quack logs in once, reads the prompt and logs out, and does not save the login.',
        boxed(user, password), 'Log In');
    return ok ? {user: user.text.trim(), password: password.text} : null;
}

function confirmCommands(parent, profile, heading, lines) {
    const commands = ['configure terminal', ...lines, 'end', 'write memory'];
    const label = new Gtk.Label({label: commands.join('\n'), xalign: 0, selectable: true,
        css_classes: ['monospace']});
    const scroll = new Gtk.ScrolledWindow({child: label, max_content_height: 280,
        propagate_natural_height: true, hscrollbar_policy: Gtk.PolicyType.NEVER});
    return ask(parent, heading, `Quack will send these commands to ${profile.name}:`, scroll, 'Send');
}

function saveLines(settings, id, lines) {
    let all = {};
    try {
        all = JSON.parse(settings.get_string('console-lines'));
    } catch {
        // Start again; the lines can always be found again.
    }
    const ids = new Set(read(settings).map(p => p.id));
    for (const key of Object.keys(all))
        if (!ids.has(key)) delete all[key];
    all[id] = lines;
    settings.set_string('console-lines', JSON.stringify(all));
}

export function openLines(window, profile, settings) {
    let lines = savedLines(settings, profile.id);
    let running = null;
    const dialog = new Adw.Dialog({title: 'Console Lines', content_width: 560, content_height: 680});
    const view = new Adw.ToolbarView();
    view.add_top_bar(new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title: 'Console Lines',
        subtitle: profile.name})}));
    const page = new Adw.PreferencesPage();
    view.content = page;
    dialog.child = view;

    const tools = new Adw.PreferencesGroup({description: 'Quack reads the lines from the router, shows ' +
        'every configuration change before sending it, and asks for the router password each time. ' +
        'To send a break on a console, press Enter, then type ~break.'});
    page.add(tools);
    const find = new Adw.ButtonRow({title: 'Find Lines', start_icon_name: 'view-refresh-symbolic'});
    const setup = new Adw.ButtonRow({title: 'Set Up Lines…', start_icon_name: 'emblem-system-symbolic'});
    const probe = new Adw.ButtonRow({title: 'Identify Devices', start_icon_name: 'system-search-symbolic'});
    const hide = new Adw.SwitchRow({title: 'Hide Silent Lines',
        subtitle: 'Unnamed lines that have not answered Identify', active: true});
    for (const row of [find, setup, probe, hide]) tools.add(row);
    // GNOME's busy indicator, shown while Quack talks to the router.
    const spinner = new Adw.Spinner({visible: false});
    const list = new Adw.PreferencesGroup({title: 'Lines', header_suffix: spinner});
    page.add(list);
    let rows = [];

    function status(text) {
        list.description = text;
    }
    // A line is worth showing once it has a name or a device answered Identify on it.
    function shown(line) {
        return !hide.active || line.name || !['silent', 'unready', undefined].includes(line.state);
    }
    function summary() {
        const named = lines.filter(line => line.name).length;
        const check = lines.filter(line => attention.includes(line.state)).length;
        const hidden = lines.filter(line => !shown(line)).length;
        return lines.length ? `${lines.length} lines, ${named} named` + (check ? `, ${check} to check` : '') +
            (hidden ? `, ${hidden} hidden` : '') : 'Find Lines reads the async lines from the router.';
    }
    function save() {
        saveLines(settings, profile.id, lines);
    }
    // Keep the last Identify result for lines that are still there.
    function merge(found) {
        return found.map(line => {
            const old = lines.find(item => item.port === line.port);
            return {...line, state: old?.state, detected: old?.detected, note: old?.note};
        });
    }

    function render() {
        for (const row of rows) list.remove(row);
        rows = lines.filter(shown).map(line => {
            const details = [line.port, `line ${line.tty}`, line.speed];
            if (line.state) details.push(states[line.state]);
            if (line.detected && line.name && line.detected !== line.name) details.push(`answers as ${line.detected}`);
            if (line.note) details.push(line.note);
            const row = new Adw.ActionRow({title: line.name || line.port, subtitle: details.join(' · '),
                use_markup: false, subtitle_lines: 2});
            const rename = new Gtk.Button({icon_name: 'document-edit-symbolic', tooltip_text: 'Rename',
                valign: Gtk.Align.CENTER, css_classes: ['flat']});
            rename.connect('clicked', () => renameLine(line));
            row.add_suffix(rename);
            if (line.inUse) {
                const clear = new Gtk.Button({icon_name: 'edit-clear-symbolic', tooltip_text: 'Clear Line',
                    valign: Gtk.Align.CENTER, css_classes: ['flat']});
                clear.connect('clicked', () => clearLine(line));
                row.add_suffix(clear);
            }
            list.add(row);
            return row;
        });
        status(summary());
    }

    function run(work) {
        if (running) return;
        const cancel = running = new Gio.Cancellable();
        for (const row of [find, setup, probe]) row.sensitive = false;
        spinner.visible = true;
        Promise.resolve().then(() => work(cancel)).catch(error => {
            if (!cancel.is_cancelled()) message(dialog, 'Console Lines', error.message);
        }).finally(() => {
            running = null;
            if (cancel.is_cancelled()) return;
            spinner.visible = false;
            for (const row of [find, setup, probe]) row.sensitive = true;
            render();
        });
    }
    function needLines() {
        if (!lines.length) throw Error('Find the lines first.');
    }

    find.connect('activated', () => run(async () => {
        const password = await askPassword(dialog, profile);
        if (password === null) return;
        status('Reading lines…');
        lines = merge(await findLines(profile, password));
        save();
        if (!lines.length) throw Error('The router shows no async serial lines.');
    }));

    setup.connect('activated', () => run(async () => {
        needLines();
        const commands = setupCommands(lines);
        if (!commands.length) throw Error('All lines are set up. Find Lines again if the router changed.');
        if (!await confirmCommands(dialog, profile, 'Set Up Lines?', commands)) return;
        const password = await askPassword(dialog, profile);
        if (password === null) return;
        status('Setting up lines…');
        const wanted = lines.filter(line => !line.ready).map(line => line.port);
        await writeConfig(profile, password, commands);
        lines = merge(await findLines(profile, password));
        save();
        const missed = lines.filter(line => wanted.includes(line.port) && !line.ready).map(line => line.port);
        if (missed.length) throw Error(`The router still shows these lines as not set up: ${missed.join(', ')}`);
    }));

    probe.connect('activated', () => run(async cancel => {
        needLines();
        const password = await askPassword(dialog, profile);
        if (password === null) return;
        status('Reading lines…');
        // Read again first, so lines someone connected to since are left alone.
        lines = merge(await findLines(profile, password));
        const results = await identify(profile, lines, password,
            done => status(`Checked ${done} of ${lines.length} lines…`), cancel);
        if (cancel.is_cancelled()) return;
        const apply = (line, result) => ({...line, state: result.state, detected: result.name, note: result.note});
        lines = lines.map(line => apply(line, results.get(line.port) ?? {}));
        save();
        render();
        // Only devices that asked for a login get one, and only if you give it.
        const locked = lines.filter(line => line.state === 'login');
        const device = locked.length ? await askDeviceLogin(dialog, locked) : null;
        if (device) {
            const again = await identify(profile, locked, password,
                done => status(`Logged in to ${done} of ${locked.length} devices…`), cancel, device);
            if (cancel.is_cancelled()) return;
            lines = lines.map(line => again.has(line.port) ? apply(line, again.get(line.port)) : line);
            save();
            render();
        }
        const names = lines.filter(line => line.state === 'identified' && !line.name && NAME.test(line.detected ?? ''))
            .map(line => [line.port, line.detected]);
        if (names.length &&
            await confirmCommands(dialog, profile, `Name ${names.length} Line${names.length > 1 ? 's' : ''}?`, nameCommands(names))) {
            status('Saving names…');
            await writeConfig(profile, password, nameCommands(names));
            lines = merge(await findLines(profile, password));
            save();
        }
        const check = lines.filter(line => attention.includes(line.state));
        if (check.length) {
            message(dialog, `${check.length} Line${check.length > 1 ? 's' : ''} to Check`,
                check.map(line => `${line.port} ${line.name}: ${states[line.state]}${line.note ? '. ' + line.note : ''}`).join('\n'));
        }
    }));

    function renameLine(line) {
        run(async () => {
            const entry = new Adw.EntryRow({title: 'Name', text: line.name || line.detected || '', activates_default: true});
            if (!await ask(dialog, `Rename ${line.port}`, 'Leave the name empty to remove it.', boxed(entry), 'Continue'))
                return;
            const commands = nameCommands([[line.port, entry.text.trim()]]);
            if (!await confirmCommands(dialog, profile, 'Rename Line?', commands)) return;
            const password = await askPassword(dialog, profile);
            if (password === null) return;
            status('Saving name…');
            await writeConfig(profile, password, commands);
            lines = merge(await findLines(profile, password));
            save();
        });
    }

    function clearLine(line) {
        run(async () => {
            if (!await ask(dialog, `Clear ${line.name || line.port}?`,
                `This runs "clear line ${line.tty}" and disconnects whoever is using the line.`, null, 'Clear',
                Adw.ResponseAppearance.DESTRUCTIVE)) return;
            const password = await askPassword(dialog, profile);
            if (password === null) return;
            status('Clearing line…');
            const [output] = await runCommands(profile, password, [`clear line ${line.tty}`]);
            const error = output.split('\n').find(text => text.trim().startsWith('%'));
            if (error) throw Error(error.trim());
            lines = merge(await findLines(profile, password));
            save();
        });
    }

    hide.connect('notify::active', render);
    dialog.connect('closed', () => running?.cancel());
    render();
    dialog.present(window);
}
