// SPDX-License-Identifier: GPL-3.0-or-later
// Cisco IOS terminal servers: async serial lines reached by reverse SSH, logging in to the
// router as "user:line". Every line is its own SSH login, so an action asks for the router
// password once and hands it to each ssh process through askpass.js.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {authArgs} from '../model.js';

const askpass = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent()
    .get_child('askpass.js').get_path();

// OpenSSH prints this at LogLevel=VERBOSE once the router accepts the login.
const AUTHENTICATED = /Authenticated to /;
const ROUTER_PROMPT = /(?:^|[\r\n])[\w.-]+(?:\([\w-]+\))?[>#] ?$/;
const DEVICE_PROMPT = /(?:^|[\r\n])[ \t]*([A-Za-z0-9][\w.-]{0,62})(?:\([\w-]+\))?[>#]\s*$/;
const CONFIG_PROMPT = /\((?:config|cfg)[\w-]*\)#\s*$/;
const LOGIN_PROMPT = /(?:user ?name|login|password)\s*:\s*$/i;
// Linux-style login prompts carry the hostname: "firepower login:".
const HOST_LOGIN = /(?:^|[\r\n])[ \t]*([A-Za-z0-9][\w.-]{0,62}) login:\s*$/;
const REFUSED = /login invalid|authentication failed|login incorrect|access denied|% bad/i;
// States where a stray key could change something on the device.
const LEAVE_ALONE = [
    [/(?:^|[\r\n])\s*rommon\s*\d*\s*>\s*$/i, 'Device is in ROMMON'],
    [/(?:^|[\r\n])\s*(?:switch|loader|bootloader)\s*:\s*$/i, 'Device is at its bootloader'],
    [/(?:^|[\r\n])\s*(?:loader|boot|u-boot)\s*>\s*$/i, 'Device is at its bootloader'],
    [/self decompressing|booting the image|initializing flash|boot loader version/i, 'Device is starting up'],
    [/(?:initial|system) configuration dialog|would you like to enter/i, 'Device is in its setup dialog'],
    [/--\s*more\s*--\s*$/i, 'Output is paused at --More--'],
];
export const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$/;
export const states = {
    identified: 'Identified', login: 'Asks for a login', refused: 'Login refused', failed: 'Failed', speed: 'Wrong speed',
    left: 'Left alone', busy: 'In use', silent: 'No answer', output: 'Output, no prompt', unready: 'Not set up',
};

export class LoginError extends Error {
    constructor(message, refused = false) {
        super(message);
        this.refused = refused;
    }
}

// One ssh process; everything it prints is kept as text, one character per byte.
class Session {
    constructor(profile, login, password) {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDIN_PIPE |
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE});
        launcher.setenv('SSH_ASKPASS', askpass, true);
        launcher.setenv('SSH_ASKPASS_REQUIRE', 'force', true);
        launcher.setenv('QUACK_ROUTER_PASSWORD', password, true);
        // -tt gives the line a terminal; -e none passes "~" through. Unknown host keys are
        // refused rather than accepted silently.
        this.process = launcher.spawnv(['/usr/bin/ssh', '-tt', '-e', 'none', '-o', 'LogLevel=VERBOSE',
            '-o', 'StrictHostKeyChecking=yes', '-o', 'NumberOfPasswordPrompts=1', '-o', 'ConnectTimeout=10',
            ...authArgs(profile), ...(profile.port ? ['-p', profile.port] : []), '-l', login, '--', profile.host]);
        this.decoder = new TextDecoder('latin1');
        this.text = '';
        this.ended = false;
        this.waiters = new Set();
        this.read();
    }

    read() {
        this.process.get_stdout_pipe().read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (pipe, result) => {
            let bytes = null;
            try {
                bytes = pipe.read_bytes_finish(result);
            } catch {
                // Closed by close(); treated as the end below.
            }
            if (bytes && bytes.get_size()) {
                this.text += this.decoder.decode(bytes.toArray());
                this.read();
            } else {
                this.ended = true;
            }
            for (const check of this.waiters) check();
        });
    }

    // Resolves true as soon as test(text) passes; false after `seconds` or when ssh ends.
    wait(seconds, test) {
        return new Promise(resolve => {
            let timer = 0;
            const check = () => {
                const passed = test(this.text);
                if (!passed && !this.ended && timer) return;
                this.waiters.delete(check);
                if (timer) GLib.source_remove(timer);
                timer = 0;
                resolve(passed);
            };
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, seconds * 1000, () => {
                timer = 0;
                check();
                return GLib.SOURCE_REMOVE;
            });
            this.waiters.add(check);
            check();
        });
    }

    send(text) {
        try {
            this.process.get_stdin_pipe().write_all(new TextEncoder().encode(text), null);
        } catch {
            // ssh has ended; wait() reports that.
        }
    }

    close() {
        this.process.force_exit();
    }

    // Returns where the router's or line's own output starts.
    async login() {
        if (await this.wait(30, text => AUTHENTICATED.test(text)))
            return this.text.search(AUTHENTICATED);
        this.close();
        const text = this.text;
        if (/Host key verification failed|IDENTIFICATION HAS CHANGED/.test(text))
            throw new LoginError("Quack does not know this router's host key. Open the router once from the menu and accept its key.");
        if (/Permission denied|Authentication failed|Too many authentication failures/i.test(text))
            throw new LoginError('The router refused the login. Check the username and password.', true);
        if (/Could not resolve|Connection refused|timed out|No route to host|Network is unreachable/i.test(text))
            throw new LoginError('Could not reach the router.');
        throw new LoginError('The router did not accept the login.');
    }
}

// Runs IOS commands in one privileged session and returns each command's output.
export async function runCommands(profile, password, commands) {
    const session = new Session(profile, profile.user, password);
    try {
        const start = await session.login();
        if (!await session.wait(15, text => ROUTER_PROMPT.test(text.slice(start))))
            throw Error('The router did not show a prompt.');
        if (!/#\s*$/.test(session.text))
            throw Error(`${profile.user} needs privilege level 15 on the router.`);
        const outputs = [];
        for (const command of ['terminal length 0', ...commands]) {
            const from = session.text.length;
            session.send(command + '\r');
            let confirmed = false;
            const done = await session.wait(90, text => {
                const out = text.slice(from);
                // `clear line` asks for confirmation; Enter accepts.
                if (!confirmed && /\[confirm\]\s*$/.test(out)) {
                    confirmed = true;
                    session.send('\r');
                }
                return ROUTER_PROMPT.test(out);
            });
            if (!done) throw Error(`The router did not finish "${command}".`);
            // Drop the echoed command and the closing prompt.
            outputs.push(session.text.slice(from).split(/\r*\n/).slice(1, -1).join('\n'));
        }
        session.send('exit\r');
        return outputs.slice(1);
    } finally {
        session.close();
    }
}

// Applies configuration lines, saves with write memory and stops at the first IOS error.
export async function writeConfig(profile, password, lines) {
    const commands = ['configure terminal', ...lines, 'end', 'write memory'];
    const outputs = await runCommands(profile, password, commands);
    commands.forEach((command, i) => {
        const error = outputs[i].split('\n').find(line => line.trim().startsWith('%'));
        if (error) throw Error(`${command.trim()}: ${error.trim()}`);
    });
    if (!outputs.at(-1).includes('[OK]')) throw Error('The router did not confirm write memory.');
}

// `show line`: "*0/1/18   20 TTY 115200/115200 ..."; a star marks a line in use.
export function parseShowLine(text) {
    const lines = [];
    for (const row of text.split(/\r?\n/)) {
        const match = /^\s*(\*?)\s*(\d+\/\d+\/\d+)\s+(\d+)\s+TTY\s+(\d+)/.exec(row);
        if (match)
            lines.push({port: match[2], tty: Number(match[3]), speed: match[4], inUse: match[1] === '*'});
    }
    return lines;
}

// `show running-config | section ^line`. IOS folds identical neighbours into one range.
export function parseLineConfig(text) {
    const config = {};
    let current = [];
    for (const row of text.split(/\r?\n/)) {
        const range = /^line (\d+)\/(\d+)\/(\d+)(?: \1\/\2\/(\d+))?\s*$/.exec(row);
        if (range) {
            const [, slot, bay, first, last = first] = range;
            current = [];
            for (let port = Number(first); port <= Number(last); port++) {
                const line = {transport: '', noExec: false, login: false, location: ''};
                config[`${slot}/${bay}/${port}`] = line;
                current.push(line);
            }
        } else if (/^\S/.test(row)) {
            current = [];
        } else {
            const setting = row.trim();
            for (const line of current) {
                if (setting.startsWith('transport input ')) line.transport = setting.slice(16);
                else if (setting === 'no exec') line.noExec = true;
                else if (setting === 'login local' || setting.startsWith('login authentication ')) line.login = true;
                else if (setting.startsWith('location ')) line.location = setting.slice(9);
            }
        }
    }
    return config;
}

// A line is ready when reverse SSH is allowed, the line runs no exec and it asks for a login.
export function consoleLines(showLine, lineConfig) {
    const config = parseLineConfig(lineConfig);
    return parseShowLine(showLine).map(line => {
        const c = config[line.port] ?? {transport: '', noExec: false, login: false, location: ''};
        const transport = c.transport.split(/\s+/);
        return {...line, name: c.location, transport: c.transport, login: c.login,
            ready: (transport.includes('ssh') || transport.includes('all')) && c.noExec && c.login};
    });
}

export async function findLines(profile, password) {
    const [show, config] = await runCommands(profile, password,
        ['show line', 'show running-config | section ^line']);
    return consoleLines(show, config);
}

// Sets up only the lines that are not ready, leaves their speed as it is, and only ever adds
// ssh to the transports someone already allowed.
export function setupCommands(lines) {
    return lines.filter(line => !line.ready).flatMap(line => {
        const kept = line.transport.split(/\s+/).filter(t => t && t !== 'none' && t !== 'ssh');
        const transport = kept.includes('all') ? 'all' : [...kept, 'ssh'].join(' ');
        return [`line ${line.port}`, ` transport input ${transport}`, ...(line.login ? [] : [' login local']),
            ' no exec', ' stopbits 1', ' flowcontrol none', ' exec-timeout 0 0', 'exit'];
    });
}

// names: [[port, name]]; an empty name removes the location.
export function nameCommands(names) {
    return names.flatMap(([port, name]) => {
        if (name && !NAME.test(name))
            throw Error('Use up to 40 letters, numbers, spaces and . _ / - for a line name.');
        return [`line ${port}`, name ? ` location ${name}` : ' no location', 'exit'];
    });
}

function clean(text) {
    // Terminal escapes, and the router's own message after it accepts the line login.
    return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/^[ \t]*Password OK[ \t]*\r?$/gim, '');
}

// What a line shows, or null while nothing decisive has arrived.
export function classify(output) {
    const text = clean(output);
    if (/line .*(?:busy|in use)|connection refused/i.test(text)) return {state: 'busy'};
    for (const [pattern, note] of LEAVE_ALONE)
        if (pattern.test(text)) return {state: 'left', note};
    const prompt = DEVICE_PROMPT.exec(text);
    if (prompt) {
        return {state: 'identified', name: prompt[1].slice(0, 40),
            note: CONFIG_PROMPT.test(text) ? 'Device is in configuration mode' : undefined};
    }
    const host = HOST_LOGIN.exec(text);
    if (host) return {state: 'identified', name: host[1].slice(0, 40), note: 'Read from its login prompt'};
    if (LOGIN_PROMPT.test(text)) return {state: 'login'};
    return null;
}

// Bytes from a device at another speed: high-bit or control characters, or a short burst
// without a word. New lines and bells alone are a device at the right speed with nothing to say.
export function garbled(text) {
    if (!text.replace(/[\x07\s]/g, '')) return false;
    const codes = [...text].map(c => c.charCodeAt(0));
    const readable = codes.filter(c => (c >= 0x20 && c < 0x7f) || c === 9 || c === 10 || c === 13).length;
    return codes.some(c => c >= 0x80) || readable / codes.length < 0.7 ||
        (text.trim().length <= 24 && !/[A-Za-z]{3}/.test(text));
}

export function verdict(output) {
    const decided = classify(output);
    if (decided) return decided;
    const text = clean(output);
    if (!text.trim()) return {state: 'silent'};
    return {state: garbled(text) ? 'speed' : 'output'};
}

// Answers a device's own login prompts once each, reads the prompt it then shows and logs out.
export async function logIn(session, start, device) {
    const answered = new Set();
    let from = start;
    for (;;) {
        const text = clean(session.text.slice(from));
        if (answered.size && REFUSED.test(text)) return {state: 'refused', note: 'The device refused the login'};
        if (answered.size && /[>#]\s*$/.test(text)) {
            session.send('exit\r');
            const prompt = DEVICE_PROMPT.exec(text);
            return prompt ? {state: 'identified', name: prompt[1].slice(0, 40), note: 'Logged in to read the name'} :
                {state: 'output', note: 'Logged in, but the prompt shows no name'};
        }
        const asks = /password\s*:\s*$/i.test(text) ? 'password' : /(?:user ?name|login)\s*:\s*$/i.test(text) ? 'user' : null;
        if (!asks) return {state: 'login'};
        if (answered.has(asks)) return {state: 'refused', note: 'The device asked for the login again'};
        answered.add(asks);
        from = session.text.length;
        session.send((asks === 'password' ? device.password : device.user) + '\r');
        await session.wait(10, all => {
            const reply = clean(all.slice(from));
            return REFUSED.test(reply) || LOGIN_PROMPT.test(reply) || /[>#]\s*$/.test(reply);
        });
    }
}

// Listens first; only a silent line gets an Enter, and a second one only when the device asks
// for it ("Press RETURN to get started"). Quack logs in to the device only when it is given a
// device login, and only after the device asked for one.
// With a device login, a login prompt is answered. Identify reads a name from a prompt such as
// "firepower login:" without logging in; a login test (test = true) logs in there too.
export async function probeLine(profile, line, password, device = null, test = false) {
    const session = new Session(profile, `${profile.user}:${line.tty}`, password);
    try {
        const start = await session.login();
        const output = () => session.text.slice(start).replace(/^.*\r?\n/, '');
        const flooded = () => session.text.length - start > 65536;
        const answers = () => device && (classify(output())?.state === 'login' ||
            (test && HOST_LOGIN.test(clean(output()))));
        await session.wait(1.5, () => flooded());
        if (flooded()) return {state: 'output', note: 'The device sends output on its own, often a speed mismatch'};
        const heard = classify(output());
        if (heard && !answers())
            return {...heard, note: heard.note ?? 'Read from output already on the line; nothing sent'};
        if (!heard && session.ended && !clean(output()).trim())
            return {state: 'failed', note: 'The router closed the connection to this line'};
        for (let enters = 1; enters <= 2 && !heard; enters++) {
            session.send('\r');
            await session.wait(5, () => flooded() || classify(output()) !== null);
            if (flooded() || classify(output()) || !/press (?:return|enter)/i.test(output())) break;
        }
        if (answers())
            return await logIn(session, session.text.length - output().length, device);
        return verdict(output());
    } finally {
        session.close();
    }
}

// Probes every ready line that is not in use, four at a time. The first line runs alone: if
// the router refuses the password there, the run stops instead of trying it on every line.
// loginFor(line) gives the device login to answer that line's login prompt with, or null.
export async function identify(profile, lines, password, progress, cancel, loginFor = () => null) {
    const results = new Map();
    for (const line of lines) {
        if (!line.ready) results.set(line.port, {state: 'unready'});
        else if (line.inUse) results.set(line.port, {state: 'busy', note: 'Someone is connected; left alone'});
    }
    const queue = lines.filter(line => !results.has(line.port));
    if (queue.length) {
        const first = queue.shift();
        results.set(first.port, await probeLine(profile, first, password, loginFor(first)));
        progress(results.size);
    }
    const worker = async () => {
        while (queue.length && !cancel.is_cancelled()) {
            const line = queue.shift();
            try {
                results.set(line.port, await probeLine(profile, line, password, loginFor(line)));
            } catch (error) {
                results.set(line.port, {state: 'failed', note: error.message});
            }
            progress(results.size);
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return results;
}
