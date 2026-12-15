#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: GPL-3.0-or-later
// Runs OpenSSH in the terminal and tells Quack Connect when an established
// session is lost. Only OpenSSH's own stderr is inspected; terminal data is
// never read or logged.
// Usage: session.js <shell bus name> <profile id> <ssh arguments...>
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';
import GioUnix from 'gi://GioUnix';
import System from 'system';

const TAIL_SIZE = 8192;
const SIGINT = 2;

// OpenSSH also exits with 255 for authentication and configuration errors.
// Only these client-loop messages mean a working session dropped.
const LOSS = new RegExp('^(?:Connection to .+ closed by remote host\\.|Timeout, server .+ not responding\\.' +
    '|Read from remote host .+: .+|client_loop: (?:send disconnect|ssh_packet_write_poll): .+)$', 'm');

export function isConnectionLoss(status, stderrTail) {
    return status === 255 && LOSS.test(stderrTail.replaceAll('\r', ''));
}

// Runs argv with the terminal's stdin and stdout, copies its stderr to output
// and returns the exit status and the last 8 KiB of stderr.
// GSubprocess connects stdin to /dev/null unless asked to inherit it; OpenSSH
// then refuses to allocate a remote terminal.
export function run(argv, output) {
    const child = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDIN_INHERIT | Gio.SubprocessFlags.STDERR_PIPE);
    const stderr = child.get_stderr_pipe();
    let tail = new Uint8Array();
    for (;;) {
        const chunk = stderr.read_bytes(TAIL_SIZE, null).toArray();
        if (!chunk.length)
            break;
        output.write_all(chunk, null);
        output.flush(null);
        const joined = new Uint8Array(tail.length + chunk.length);
        joined.set(tail);
        joined.set(chunk, tail.length);
        tail = joined.slice(-TAIL_SIZE);
    }
    child.wait(null);
    const status = child.get_if_exited() ? child.get_exit_status() : 128 + child.get_term_sig();
    return [status, new TextDecoder().decode(tail)];
}

function reportLoss(busName, profileId) {
    const bus = Gio.DBus.session;
    bus.emit_signal(busName, '/io/github/projectafterhours/QuackConnect',
        'io.github.projectafterhours.QuackConnect', 'Lost', new GLib.Variant('(s)', [profileId]));
    bus.flush_sync(null);
}

if (import.meta.url === GLib.filename_to_uri(System.programPath, null)) {
    const [busName, profileId, ...sshArgs] = System.programArgs;
    // Ctrl+C reaches the whole foreground process group. Let OpenSSH handle it
    // and keep running so its exit status is still reported.
    GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, SIGINT, () => GLib.SOURCE_CONTINUE);
    const stderr = new GioUnix.OutputStream({fd: 2, close_fd: false});
    const [status, tail] = run(['/usr/bin/ssh', ...sshArgs], stderr);
    if (isConnectionLoss(status, tail)) {
        try {
            reportLoss(busName, profileId);
        } catch (e) {
            // The alert is optional; the terminal session itself already ended normally.
            stderr.write_all(new TextEncoder().encode(`Quack Connect: ${e.message}\n`), null);
        }
    }
    System.exit(status);
}
