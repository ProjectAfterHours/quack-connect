#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: GPL-3.0-or-later
// Opens a terminal-server console line in the terminal and logs in with the logins saved in
// GNOME Keyring: the router password reaches ssh through askpass.js, and a saved device login
// answers the device's own login prompt once. After that it only copies bytes between the
// terminal and ssh; nothing is logged or kept. Without saved logins, you log in as usual.
// Usage: line.js <profile id> <port> <title> <ssh arguments...>
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GioUnix from 'gi://GioUnix';
import System from 'system';
import {lookupSync, deviceLoginSync} from './secrets.js';

const AUTHENTICATED = /^Authenticated to /;
// Lines OpenSSH prints at LogLevel=VERBOSE that are not worth showing.
const QUIET = /^(?:Authenticated to |Transferred: |Bytes per second)/;
const USER_PROMPT = /(?:user ?name|login)\s*:\s*$/i;
const PASSWORD_PROMPT = /password\s*:\s*$/i;

const [profileId, port, title, ...sshArgs] = System.programArgs;
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const terminalIn = new GioUnix.InputStream({fd: 0, close_fd: false});
const terminalOut = new GioUnix.OutputStream({fd: 1, close_fd: false});
const terminalErr = new GioUnix.OutputStream({fd: 2, close_fd: false});
const loop = new GLib.MainLoop(null, false);

function write(stream, data) {
    stream.write_all(typeof data === 'string' ? new TextEncoder().encode(data) : data, null);
    stream.flush(null);
}

function stty(...args) {
    const child = Gio.Subprocess.new(['stty', ...args], Gio.SubprocessFlags.STDIN_INHERIT |
        Gio.SubprocessFlags.STDOUT_PIPE);
    const [, saved] = child.communicate_utf8(null, null);
    return saved.trim();
}

let router = null;
let device = null;
try {
    router = lookupSync(profileId, 'router');
    device = deviceLoginSync(profileId, port);
} catch (e) {
    write(terminalErr, `GNOME Keyring is not available (${e.message}). Log in by hand.\r\n`);
}
write(terminalOut, `${title} · Break: press Enter, then type ~break\r\n`);

const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDIN_PIPE |
    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE});
if (router !== null) {
    launcher.setenv('SSH_ASKPASS', GLib.build_filenamev([here, 'askpass.js']), true);
    launcher.setenv('SSH_ASKPASS_REQUIRE', 'force', true);
    launcher.setenv('QUACK_ROUTER_PASSWORD', router, true);
} else {
    // ssh asks on the terminal itself, before this helper starts copying keys.
    launcher.setenv('SSH_ASKPASS_REQUIRE', 'never', true);
}
// -tt: ssh's stdin is a pipe from this helper, but the line needs a terminal.
const ssh = launcher.spawnv(['/usr/bin/ssh', '-tt', '-o', 'LogLevel=VERBOSE', ...sshArgs]);
const sshIn = ssh.get_stdin_pipe();
let saved = null;
let typed = false;
let sentUser = false;
let sentPassword = false;
let recent = '';
let heard = false;

function send(text) {
    try {
        sshIn.write_all(new TextEncoder().encode(text), null);
    } catch {
        // ssh has ended; the output side finishes up.
    }
}

// From here on the terminal is raw, so keys such as Ctrl+C reach the device.
function connected() {
    saved = stty('-g');
    stty('raw', '-echo');
    const copy = () => terminalIn.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (stream, result) => {
        const bytes = stream.read_bytes_finish(result);
        if (!bytes.get_size()) return;
        typed = true;
        try {
            sshIn.write_all(bytes.toArray(), null);
        } catch {
            return;
        }
        copy();
    });
    copy();
    // Wake a quiet console, as anyone would press Enter on a blank screen.
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
        if (!heard && !typed) send('\r');
        return GLib.SOURCE_REMOVE;
    });
}

// Answers the device's login prompt once with the saved login, until you start typing.
function answer(text) {
    recent = (recent + text).slice(-200);
    if (!device || typed || sentPassword) return;
    if (!sentUser && USER_PROMPT.test(recent)) {
        sentUser = true;
        send(device.user + '\r');
    } else if (PASSWORD_PROMPT.test(recent)) {
        sentPassword = true;
        send(device.password + '\r');
    }
}

const decoder = new TextDecoder('latin1');
function readOutput() {
    ssh.get_stdout_pipe().read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (stream, result) => {
        const bytes = stream.read_bytes_finish(result);
        if (!bytes.get_size()) {
            ssh.wait_async(null, finish);
            return;
        }
        write(terminalOut, bytes.toArray());
        const text = decoder.decode(bytes.toArray());
        // The router's own "Password OK" is not the device talking.
        if (text.replace(/password ok|\s/gi, '')) heard = true;
        answer(text);
        readOutput();
    });
}

let pending = '';
function readErrors() {
    ssh.get_stderr_pipe().read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (stream, result) => {
        const bytes = stream.read_bytes_finish(result);
        pending += new TextDecoder().decode(bytes.toArray());
        const lines = pending.split('\n');
        pending = bytes.get_size() ? lines.pop() : '';
        for (const line of lines) {
            if (AUTHENTICATED.test(line) && saved === null) connected();
            if (!QUIET.test(line)) write(terminalErr, line + '\n');
        }
        if (bytes.get_size()) readErrors();
    });
}

function finish() {
    if (saved !== null) {
        stty(saved);
    } else {
        // The login failed: keep the message on screen until it has been read.
        write(terminalErr, 'Press Enter to close.\n');
        terminalIn.read_bytes(1, null);
    }
    loop.quit();
}

readOutput();
readErrors();
loop.run();
System.exit(ssh.get_if_exited() ? ssh.get_exit_status() : 255);
