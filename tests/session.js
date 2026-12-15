// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import {isConnectionLoss, run} from '../session.js';

function check(ok, what) {
    if (!ok)
        throw Error(`Session test failed: ${what}`);
}

function fakeSsh(message, status) {
    const output = Gio.MemoryOutputStream.new_resizable();
    const result = run(['/bin/sh', '-c', 'printf %s "$1" >&2; exit "$2"', 'sh', message, String(status)], output);
    output.close(null);
    return [...result, new TextDecoder().decode(output.steal_as_bytes().toArray())];
}

for (const [message, status, lost] of [
    ['Connection to demo closed.\r\n', 0, false],
    ['Connection to demo closed.\r\n', 255, false],
    ['Permission denied (publickey).\n', 255, false],
    ['ssh: connect to host demo port 22: Connection refused\n', 255, false],
    ['Connection to demo closed by remote host.\r\n', 0, false],
    ['Connection to demo closed by remote host.\r\n', 255, true],
    ['Timeout, server demo not responding.\r\n', 255, true],
    ['Read from remote host demo: Connection reset by peer\nclient_loop: send disconnect: Broken pipe\n', 255, true],
]) {
    const [code, tail, forwarded] = fakeSsh(message, status);
    check(code === status, `exit status for ${JSON.stringify(message)}`);
    check(forwarded === message && tail === message, `stderr forwarding for ${JSON.stringify(message)}`);
    check(isConnectionLoss(code, tail) === lost, `loss detection for ${JSON.stringify(message)}`);
}

const [, longTail] = fakeSsh(`${'x'.repeat(20000)}\nConnection to demo closed by remote host.\n`, 255);
check(longTail.length === 8192 && isConnectionLoss(255, longTail), 'only the last 8 KiB is kept');

const [killed] = run(['/bin/sh', '-c', 'kill -TERM $$'], Gio.MemoryOutputStream.new_resizable());
check(killed === 143, 'signal exit status');
print('SSH exit, failed login, error forwarding and single alert tests passed');
