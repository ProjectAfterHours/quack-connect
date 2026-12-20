// SPDX-License-Identifier: GPL-3.0-or-later
// Console Lines: find, set up, identify, rename and clear the lines of a terminal server.
// Every change shows the exact IOS commands first. Logins are saved only in GNOME Keyring, and
// only when Remember is on.
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import {message} from './extras.js';
import {read, savedLines} from '../model.js';
import {
    findLines, writeConfig, runCommands, setupCommands, nameCommands, identify, probeLine, states, NAME,
    LoginError
} from './router.js';
import {lookup, store, forget, parseLogin, deviceLogin} from '../secrets.js';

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

function keyringWarning(error) {
    console.warn(`Quack Connect: GNOME Keyring: ${error.message}`);
}

function remember(subtitle) {
    return new Adw.SwitchRow({title: 'Remember', subtitle, active: true});
}

// The saved router password, or one typed now and saved when Remember is on.
async function routerPassword(parent, profile) {
    // Without GNOME Keyring, Quack asks every time, as it would with nothing saved.
    const saved = await lookup(profile.id, 'router').catch(() => null);
    if (saved !== null) return saved;
    const entry = new Adw.PasswordEntryRow({title: 'Password', activates_default: true});
    const keep = remember('Save it in GNOME Keyring, so opening a line logs in by itself');
    if (!await ask(parent, 'Router Password', `Log in to ${profile.host} as ${profile.user}.`, boxed(entry, keep),
        'Continue')) return null;
    if (keep.active)
        await store(profile.id, 'router', '', `${profile.name} router login`, entry.text).catch(keyringWarning);
    return entry.text;
}

// Asked only after Identify found devices at their own login prompt with no saved login.
async function askDeviceLogin(parent, profile, lines) {
    const user = new Adw.EntryRow({title: 'Username'});
    const password = new Adw.PasswordEntryRow({title: 'Password', activates_default: true});
    const keep = remember('Save it as the default device login in GNOME Keyring');
    const names = lines.map(line => line.name || line.port).join(', ');
    if (!await ask(parent, `${lines.length} Device${lines.length > 1 ? 's' : ''} Ask for a Login`,
        `Quack reached ${names}, and they show their own login prompt. Enter their login to read their ` +
        'names. Quack logs in once, reads the prompt and logs out.', boxed(user, password, keep), 'Log In')) return null;
    const login = {user: user.text.trim(), password: password.text};
    if (keep.active) {
        await store(profile.id, 'device', '', `${profile.name} default device login`, JSON.stringify(login))
            .catch(keyringWarning);
    }
    return login;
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

    const tools = new Adw.PreferencesGroup({description: 'Quack reads the lines from the router and shows ' +
        'every configuration change before sending it. To send a break on a console, press Enter, then type ~break.'});
    page.add(tools);
    const find = new Adw.ButtonRow({title: 'Find Lines', start_icon_name: 'view-refresh-symbolic'});
    const setup = new Adw.ButtonRow({title: 'Set Up Lines…', start_icon_name: 'emblem-system-symbolic'});
    const probe = new Adw.ButtonRow({title: 'Identify Devices', start_icon_name: 'system-search-symbolic'});
    const hide = new Adw.SwitchRow({title: 'Hide Silent Lines',
        subtitle: 'Unnamed lines that have not answered Identify', active: true});
    for (const row of [find, setup, probe, hide]) tools.add(row);

    const logins = new Adw.PreferencesGroup({title: 'Logins', description: 'Saved in GNOME Keyring. ' +
        'Opening a line from the menu uses them, so you go straight to the device.'});
    page.add(logins);
    const routerRow = new Adw.ActionRow({title: 'Router Password'});
    const deviceRow = new Adw.ActionRow({title: 'Default Device Login', activatable: true});
    const forgetRouter = new Gtk.Button({label: 'Forget', valign: Gtk.Align.CENTER});
    const forgetDevice = new Gtk.Button({label: 'Forget', valign: Gtk.Align.CENTER});
    routerRow.add_suffix(forgetRouter);
    deviceRow.add_suffix(forgetDevice);
    deviceRow.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
    logins.add(routerRow);
    logins.add(deviceRow);
    async function showLogins() {
        let router, device;
        try {
            router = await lookup(profile.id, 'router');
            device = parseLogin(await lookup(profile.id, 'device', ''));
        } catch (error) {
            logins.sensitive = false;
            logins.description = `GNOME Keyring is not available, so Quack asks for logins each time. ${error.message}`;
            return;
        }
        routerRow.subtitle = router !== null ? 'Saved' : 'Not saved. Quack asks when it needs it.';
        forgetRouter.visible = router !== null;
        deviceRow.subtitle = device ? `Saved for ${device.user || 'a password only'}` :
            'For devices that ask for their own login. The pencil sets a login for one line.';
        forgetDevice.visible = !!device;
    }
    forgetRouter.connect('clicked', () => forget(profile.id, 'router').then(showLogins).catch(logError));
    forgetDevice.connect('clicked', () => forget(profile.id, 'device', '').then(showLogins).catch(logError));
    deviceRow.connect('activated', () => run(async () => {
        const saved = parseLogin(await lookup(profile.id, 'device', ''));
        const user = new Adw.EntryRow({title: 'Username', text: saved?.user ?? ''});
        const password = new Adw.PasswordEntryRow({title: saved ? 'Password (leave empty to keep)' : 'Password'});
        if (!await ask(dialog, 'Default Device Login', 'Used for every line that asks for a login, ' +
            'unless the line has its own.', boxed(user, password), 'Save')) return;
        const login = {user: user.text.trim(), password: password.text || saved?.password || ''};
        await store(profile.id, 'device', '', `${profile.name} default device login`, JSON.stringify(login));
    }));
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
            const rename = new Gtk.Button({icon_name: 'document-edit-symbolic', tooltip_text: 'Edit Name and Login',
                valign: Gtk.Align.CENTER, css_classes: ['flat']});
            rename.connect('clicked', () => editLine(line));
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

    function logError(error) {
        message(dialog, 'Console Lines', error.message);
    }
    function run(work) {
        if (running) return;
        const cancel = running = new Gio.Cancellable();
        for (const row of [find, setup, probe]) row.sensitive = false;
        spinner.visible = true;
        Promise.resolve().then(() => work(cancel)).catch(async error => {
            if (cancel.is_cancelled()) return;
            // A refused router password is never kept for the next attempt.
            if (error instanceof LoginError && error.refused && await forget(profile.id, 'router').catch(() => false))
                error.message += ' Quack forgot the saved router password.';
            logError(error);
        }).finally(() => {
            running = null;
            if (cancel.is_cancelled()) return;
            spinner.visible = false;
            for (const row of [find, setup, probe]) row.sensitive = true;
            render();
            showLogins();
        });
    }
    function needLines() {
        if (!lines.length) throw Error('Find the lines first.');
    }

    find.connect('activated', () => run(async () => {
        const password = await routerPassword(dialog, profile);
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
        const password = await routerPassword(dialog, profile);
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
        const password = await routerPassword(dialog, profile);
        if (password === null) return;
        status('Reading lines…');
        // Read again first, so lines someone connected to since are left alone.
        lines = merge(await findLines(profile, password));
        // Saved logins answer login prompts right away; a line's own login wins over the default.
        const saved = new Map();
        for (const line of lines) saved.set(line.port, await deviceLogin(profile.id, line.port).catch(() => null));
        const results = await identify(profile, lines, password,
            done => status(`Checked ${done} of ${lines.length} lines…`), cancel, line => saved.get(line.port));
        if (cancel.is_cancelled()) return;
        const apply = (line, result) => ({...line, state: result.state, detected: result.name, note: result.note});
        lines = lines.map(line => apply(line, results.get(line.port) ?? {}));
        save();
        render();
        // Devices still at a login prompt had no saved login. Ask once, and only for them.
        const locked = lines.filter(line => line.state === 'login');
        const device = locked.length ? await askDeviceLogin(dialog, profile, locked) : null;
        if (device) {
            const again = await identify(profile, locked, password,
                done => status(`Logged in to ${done} of ${locked.length} devices…`), cancel, () => device);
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

    // Logs in to one line the way opening it from the menu would, and keeps the result for the
    // line. Nothing is saved: the login comes from the dialog. Returns [title, detail].
    async function testLogin(parent, line, login) {
        const routerLogin = await routerPassword(parent, profile);
        if (routerLogin === null) return ['Test cancelled', 'The router password is needed to reach the line.'];
        let found;
        try {
            found = (await findLines(profile, routerLogin)).find(item => item.port === line.port);
        } catch (error) {
            if (error instanceof LoginError && error.refused && await forget(profile.id, 'router').catch(() => false))
                error.message += ' Quack forgot the saved router password.';
            throw error;
        }
        if (!found) return ['Line not found', 'The router no longer shows this line. Find Lines again.'];
        const result = found.inUse ? {state: 'busy'} : found.ready ?
            await probeLine(profile, found, routerLogin, login, true) : {state: 'unready'};
        lines = lines.map(item => item.port === line.port ? {...item, inUse: found.inUse, state: result.state,
            detected: result.name ?? item.detected, note: result.note} : item);
        save();
        render();
        const named = result.name ? ` The device answers as ${result.name}.` : '';
        if (result.note?.startsWith('Logged in'))
            return ['Logged in', result.name ? named.trim() : 'The prompt shows no device name.'];
        if (result.state === 'refused') return ['Login refused', 'Check the username and password.'];
        if (result.state === 'login' || result.note === 'Read from its login prompt')
            return ['The device asks for a login', 'Enter a username and password to test.'];
        if (result.state === 'identified') return ['No login asked', `The device is already at its prompt.${named}`];
        if (result.state === 'busy') return ['In use', 'Someone is connected to this line, so Quack left it alone.'];
        return [states[result.state], result.note ?? ''];
    }

    // The name is the line's location on the router; the login is this line's own device login.
    function editLine(line) {
        run(async () => {
            const saved = parseLogin(await lookup(profile.id, 'device', line.port));
            const name = new Adw.EntryRow({title: 'Name', text: line.name || line.detected || ''});
            const user = new Adw.EntryRow({title: 'Device Username', text: saved?.user ?? ''});
            const password = new Adw.PasswordEntryRow({title: saved ? 'Device Password (leave empty to keep)' :
                'Device Password', activates_default: true});
            const test = new Adw.ButtonRow({title: 'Test Login', start_icon_name: 'system-run-symbolic'});
            const result = new Adw.ActionRow({visible: false, subtitle_lines: 3});
            const spinner = new Adw.Spinner();
            result.add_prefix(spinner);
            const extra = boxed(name, user, password, test, result);
            test.connect('activated', async () => {
                test.sensitive = false;
                spinner.visible = result.visible = true;
                result.title = 'Testing…';
                result.subtitle = 'Quack opens the line, logs in, reads the prompt and logs out.';
                const typed = user.text.trim() ? {user: user.text.trim(), password: password.text || saved?.password || ''}
                    : null;
                try {
                    const login = typed ?? parseLogin(await lookup(profile.id, 'device', '').catch(() => null));
                    [result.title, result.subtitle] = await testLogin(extra.root, line, login);
                } catch (error) {
                    [result.title, result.subtitle] = ['Test failed', error.message];
                } finally {
                    spinner.visible = false;
                    test.sensitive = true;
                }
            });
            if (!await ask(dialog, `Edit ${line.name || line.port}`, `${line.port}, line ${line.tty}. The name is ` +
                'saved on the router. Leave the username empty to use the default device login.',
                extra, 'Save')) return;
            if (user.text.trim()) {
                const login = {user: user.text.trim(), password: password.text || saved?.password || ''};
                await store(profile.id, 'device', line.port, `${profile.name} ${line.port} device login`,
                    JSON.stringify(login));
            } else if (saved) {
                await forget(profile.id, 'device', line.port);
            }
            if (name.text.trim() === line.name) return;
            const commands = nameCommands([[line.port, name.text.trim()]]);
            if (!await confirmCommands(dialog, profile, 'Rename Line?', commands)) return;
            const routerLogin = await routerPassword(dialog, profile);
            if (routerLogin === null) return;
            status('Saving name…');
            await writeConfig(profile, routerLogin, commands);
            lines = merge(await findLines(profile, routerLogin));
            save();
        });
    }

    function clearLine(line) {
        run(async () => {
            if (!await ask(dialog, `Clear ${line.name || line.port}?`,
                `This runs "clear line ${line.tty}" and disconnects whoever is using the line.`, null, 'Clear',
                Adw.ResponseAppearance.DESTRUCTIVE)) return;
            const password = await routerPassword(dialog, profile);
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
    showLogins();
    dialog.present(window);
}
