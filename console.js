#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: GPL-3.0-or-later
// The Quack console: one terminal-server line in its own window, with a Break button and Clear
// Line. The terminal inside runs line.js, which logs in with the logins saved in GNOME Keyring.
// It needs VTE for GTK 4; without it, it says which package to install and exits with
// status 3, and Quack opens the line in your terminal instead.
// Usage: console.js '{"profile": {...}, "line": {...}, "title": "..."}'
import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';
import {lineCommand} from './model.js';
import {runCommands} from './prefs/router.js';
import {lookup} from './secrets.js';

const USE_TERMINAL = 3;
// With OpenSSH's escape character off (-e none), "~break" after an Enter reaches the router,
// which sends a BREAK down the line.
const BREAK = '\r~break';

const {profile, line, title} = JSON.parse(System.programArgs[0]);
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
let Vte = null;
try {
    Vte = (await import('gi://Vte?version=3.91')).default;
} catch {
    // Reported in a dialog below.
}
let status = 0;

function ask(parent, heading, body, extra, accept, appearance) {
    return new Promise(resolve => {
        const dialog = new Adw.AlertDialog({heading, body, extra_child: extra,
            default_response: 'accept', close_response: 'cancel'});
        dialog.add_response('cancel', 'Cancel');
        dialog.add_response('accept', accept);
        dialog.set_response_appearance('accept', appearance);
        dialog.connect('response', (_dialog, response) => resolve(response === 'accept'));
        dialog.present(parent);
    });
}

function missing(app) {
    const commands = new Gtk.Label({selectable: true, xalign: 0, css_classes: ['monospace'],
        label: 'Debian, Ubuntu: sudo apt install gir1.2-vte-3.91\nFedora: sudo dnf install vte291-gtk4\n' +
            'Arch: sudo pacman -S vte4'});
    // Without a parent, the dialog is its own window; hold the application while it is open.
    app.hold();
    ask(null, 'Console Needs VTE for GTK 4', 'The Quack console uses the GTK 4 terminal widget. Install it, ' +
        'then open the line again. Until then, Quack opens console lines in your terminal.', commands,
    'Open in Terminal', Adw.ResponseAppearance.SUGGESTED).then(terminal => {
        if (terminal) status = USE_TERMINAL;
        app.release();
    });
}

function open(app) {
    const window = new Adw.ApplicationWindow({application: app, title, default_width: 960, default_height: 620});
    const header = new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title,
        subtitle: `${profile.name} · ${line.port} · line ${line.tty}`})});
    const breakButton = new Gtk.Button({label: 'Break', tooltip_text: 'Send a break: Enter, then ~break'});
    header.pack_start(breakButton);
    const menu = new Gio.Menu();
    menu.append('Reconnect', 'win.reconnect');
    menu.append('Clear Line…', 'win.clear');
    header.pack_end(new Gtk.MenuButton({icon_name: 'open-menu-symbolic', menu_model: menu, primary: true,
        tooltip_text: 'Main Menu'}));
    const banner = new Adw.Banner({title: 'Disconnected', button_label: 'Reconnect'});
    const terminal = new Vte.Terminal({hexpand: true, vexpand: true});
    const toasts = new Adw.ToastOverlay({child: terminal});
    const view = new Adw.ToolbarView({content: toasts});
    view.add_top_bar(header);
    view.add_top_bar(banner);
    window.content = view;

    const argv = [GLib.find_program_in_path('gjs'), '-m', GLib.build_filenamev([here, 'line.js']),
        profile.id, line.port, title, ...lineCommand(profile, line.tty, 'terminal').slice(3)];
    function connect() {
        banner.revealed = false;
        terminal.reset(true, true);
        terminal.spawn_async(Vte.PtyFlags.DEFAULT, GLib.get_home_dir(), argv, null, GLib.SpawnFlags.DEFAULT,
            null, -1, null, null);
        terminal.grab_focus();
    }
    terminal.connect('child-exited', () => {
        banner.revealed = true;
    });
    banner.connect('button-clicked', connect);
    breakButton.connect('clicked', () => {
        terminal.feed_child(new TextEncoder().encode(BREAK));
        terminal.grab_focus();
    });

    // Frees a line someone left connected; this window's own session ends too, then reconnects.
    async function clearLine() {
        if (!await ask(window, `Clear ${title}?`, `This runs "clear line ${line.tty}" on ${profile.name} and ` +
            'disconnects whoever is using the line, including this window.', null, 'Clear',
        Adw.ResponseAppearance.DESTRUCTIVE)) return;
        let password = await lookup(profile.id, 'router').catch(() => null);
        if (password === null) {
            const entry = new Adw.PasswordEntryRow({title: 'Password', activates_default: true});
            const list = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
            list.append(entry);
            if (!await ask(window, 'Router Password', `Log in to ${profile.host} as ${profile.user}.`, list,
                'Continue', Adw.ResponseAppearance.SUGGESTED)) return;
            password = entry.text;
        }
        try {
            const [output] = await runCommands(profile, password, [`clear line ${line.tty}`]);
            const error = output.split('\n').find(text => text.trim().startsWith('%'));
            if (error) throw Error(error.trim());
            toasts.add_toast(new Adw.Toast({title: 'Line cleared'}));
            connect();
        } catch (error) {
            toasts.add_toast(new Adw.Toast({title: error.message, timeout: 0}));
        }
    }
    for (const [name, activate] of [['reconnect', connect], ['clear', clearLine]]) {
        const action = new Gio.SimpleAction({name});
        action.connect('activate', () => activate());
        window.add_action(action);
    }
    window.present();
    connect();
}

const app = new Adw.Application({application_id: 'io.github.projectafterhours.QuackConnect.Console',
    flags: Gio.ApplicationFlags.NON_UNIQUE});
app.connect('activate', () => (Vte ? open : missing)(app));
app.run([]);
System.exit(status);
