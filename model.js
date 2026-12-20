// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// GVfs URI schemes. New types are appended so stored editor indexes stay valid.
export const protocols = ['ssh', 'davs', 'dav', 'ftps', 'ftpis', 'ftp', 'smb'];
export const protocolNames = ['SSH / SFTP', 'WebDAV (HTTPS)', 'WebDAV (HTTP)', 'FTPS (explicit TLS)', 'FTPS (implicit TLS)', 'FTP', 'SMB (Windows share)'];
const defaultPorts = {ssh: '22', davs: '443', dav: '80', ftps: '21', ftpis: '990', ftp: '21', smb: '445'};

// Gio.File is an interface implemented by several private classes, so Gio._promisify()
// cannot patch it reliably. Wrap each async call instead.
export function call(object, method, ...args) {
    return new Promise((resolve, reject) => {
        const start = object[method + '_async'] ?? object[method];
        start.call(object, ...args, (source, result) => {
            try { resolve(source[method + '_finish'](result)); }
            catch (e) { reject(e); }
        });
    });
}

export function isDav(p) {
    return p.protocol === 'davs' || p.protocol === 'dav';
}

export function isFtp(p) {
    return p.protocol === 'ftps' || p.protocol === 'ftpis' || p.protocol === 'ftp';
}

// WebDAV, FTP and SMB connections open a remote folder in Files; only SSH has a terminal.
export function hasPath(p) {
    return isDav(p) || isFtp(p) || p.protocol === 'smb';
}

export function isEncrypted(p) {
    return p.protocol !== 'dav' && p.protocol !== 'ftp';
}

export function defaultPort(p) {
    return defaultPorts[p.protocol ?? 'ssh'];
}

// Short name for dialogs, such as "WebDAV project" or "FTP share".
export function familyName(p) {
    return isDav(p) ? 'WebDAV' : isFtp(p) ? 'FTP' : p.protocol === 'smb' ? 'SMB' : 'SFTP';
}

export function validate(p) {
    if (p?.protocol !== undefined && !protocols.includes(p.protocol))
        throw Error('Unknown connection type.');
    if (hasPath(p)) {
        if (typeof p.path !== 'string' || !p.path.startsWith('/') || p.path.length > 2048 ||
            /[\x00-\x1f\x7f]/.test(p.path) || p.path.split('/').some(part => part === '.' || part === '..'))
            throw Error('Enter an absolute remote path such as / or /webdav/ without dot segments.');
        if (p.protocol === 'smb' && !/^\/[^/]/.test(p.path))
            throw Error('Start the path with the share name, such as /Public/.');
        if ((p.auth !== undefined && p.auth !== 'auto') || p.identity || p.certificate || p.monitor || p.sftp !== undefined ||
            p.terminalServer !== undefined)
            throw Error(`${familyName(p)} uses GNOME sign-in. Remove SSH options.`);
    } else if (p?.path !== undefined) {
        throw Error('Choose WebDAV, FTP or SMB to use a remote path.');
    }
    for (const field of ['id', 'name', 'host', 'user', 'port', 'group']) {
        if (typeof p?.[field] !== 'string' || /[\x00-\x1f\x7f]/.test(p[field]))
            throw Error('Invalid text in connection.');
    }
    if (!GLib.uuid_string_is_valid(p.id) || typeof p.favorite !== 'boolean')
        throw Error('Invalid profile identifier or favorite flag.');
    if (!p.name.trim() || p.name.length > 60 || p.group.length > 40)
        throw Error('Enter a name up to 60 characters and a folder up to 40.');
    if (p.host.length > 253 || !(Gio.InetAddress.new_from_string(p.host) ||
        /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(p.host)))
        throw Error('Use a hostname, SSH alias or IP address without a username or port.');
    if (hasPath(p) && p.user && /[:/]/.test(p.user))
        throw Error('Enter a username without a password or slash.');
    if (!hasPath(p) && p.user && !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,127}$/.test(p.user))
        throw Error('Check the username. Spaces and shell characters are unsupported.');
    if (p.port && (!/^[1-9][0-9]{0,4}$/.test(p.port) || Number(p.port) > 65535))
        throw Error('Use a port from 1 to 65535 or leave it blank.');
    if (p.device !== undefined && !devices.includes(p.device)) throw Error("Invalid device type.");
    if (p.showProjectLink !== undefined && typeof p.showProjectLink !== 'boolean')
        throw Error('Invalid project link preference.');
    if (p.sftp !== undefined && typeof p.sftp !== 'boolean')
        throw Error('Invalid SFTP preference.');
    if (p.terminalServer !== undefined && typeof p.terminalServer !== 'boolean')
        throw Error('Invalid terminal server preference.');
    if (p.terminalServer && (p.device !== 'Router' || !p.user))
        throw Error('A terminal server needs the Router icon and a username.');
    authArgs(p);
    return p;
}

export function read(settings) {
    const list = JSON.parse(settings.get_string('profiles'));
    if (!Array.isArray(list) || new Set(list.map(p => p.id)).size !== list.length)
        throw Error('Invalid address book.');
    return list.map(validate);
}

export function command(p, terminal) {
    validate(p);
    if (hasPath(p)) throw Error('Only SSH connections open a terminal.');
    return [terminal, '--', '/usr/bin/ssh', ...authArgs(p),
        ...(p.port ? ['-p', p.port] : []), ...(p.user ? ['-l', p.user] : []),
        '--', p.host];
}

// Reverse SSH to one terminal-server line. With -e none, "~break" reaches the router, which
// sends a BREAK down the line (IOS ignores OpenSSH's own ~B).
export function lineCommand(p, tty, terminal) {
    validate(p);
    if (!p.terminalServer || !Number.isInteger(tty) || tty < 0) throw Error('Not a console line.');
    return [terminal, '--', '/usr/bin/ssh', '-e', 'none', ...authArgs(p),
        ...(p.port ? ['-p', p.port] : []), '-l', `${p.user}:${tty}`, '--', p.host];
}

// Lines Preferences found on a terminal server: [{port, tty, speed, name, ready, state, ...}].
export function savedLines(settings, id) {
    try {
        const lines = JSON.parse(settings.get_string('console-lines'))[id];
        return Array.isArray(lines) ? lines.filter(line => /^\d+\/\d+\/\d+$/.test(line?.port) &&
            Number.isInteger(line.tty) && typeof line.name === 'string') : [];
    } catch {
        return [];
    }
}

export function filesUri(p) {
    if (!hasPath(p)) return sftpUri(p);
    validate(p);
    const host = p.host.includes(':') ? '[' + p.host + ']' : p.host;
    const user = p.user ? encodeURIComponent(p.user) + '@' : '';
    const path = p.path.split('/').map(encodeURIComponent).join('/');
    return p.protocol + '://' + user + host + (p.port ? ':' + p.port : '') + path;
}

export function sftpUri(p) {
    if (hasPath(p)) throw Error(`${familyName(p)} is not SFTP.`);
    validate(p);
    const host = p.host.includes(':') ? `[${p.host}]` : p.host;
    const user = p.user ? encodeURIComponent(p.user) + '@' : '';
    return `sftp://${user}${host}${p.port ? ':' + p.port : ''}/`;
}

export function search(list, query) {
    const words = query.toLowerCase().trim().split(/\s+/);
    return list.filter(p => {
        const text = [p.name, p.host, p.user, p.group, p.port, p.path, p.protocol, hasPath(p) ? methodName(p) : 'SSH SFTP'].join(' ').toLowerCase();
        return words.every(word => text.includes(word));
    }).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
}

export function groups(list) {
    const grouped = new Map();
    for (const p of list) {
        if (!p.group) continue;
        if (!grouped.has(p.group)) grouped.set(p.group, []);
        grouped.get(p.group).push(p);
    }
    return [...grouped].sort(([a], [b]) => a.localeCompare(b));
}

export const methods = ['auto', 'password', 'key', 'certificate', 'agent'];
export const labels = ['Automatic', 'Password', 'SSH key', 'SSH certificate', 'SSH agent'];
export function methodName(p) {
    if (hasPath(p)) return protocolNames[protocols.indexOf(p.protocol)];
    return labels[methods.indexOf(p.auth ?? 'auto')];
}

function filePath(path) {
    // Avoid OpenSSH token expansion and extra config syntax in file arguments.
    if (typeof path !== 'string' || !GLib.path_is_absolute(path) ||
        /[\x00-\x1f\x7f%"'\\$]/.test(path))
        throw Error('Select a local file with a simple absolute path.');
}

export function authArgs(p) {
    const pub = ['-o', 'PreferredAuthentications=publickey'];
    switch (p.auth ?? 'auto') {
    case 'auto': return [];
    case 'password': return ['-o', 'PreferredAuthentications=keyboard-interactive,password'];
    case 'agent': return [...pub, '-o', 'IdentitiesOnly=no', '-o', 'IdentityFile=none'];
    case 'key':
    case 'certificate': {
        filePath(p.identity);
        const options = [...pub, '-o', 'IdentitiesOnly=yes', '-i', p.identity];
        if (p.auth === 'certificate') {
            filePath(p.certificate);
            if (p.certificate === p.identity) throw Error('Select a separate certificate.');
            options.push('-o', 'CertificateFile="' + p.certificate + '"');
        }
        return options;
    }
    default: throw Error('Unknown authentication method.');
    }
}

export const devices = ['Server', 'Router', 'Switch', 'Firewall', 'Workstation', 'Wi-Fi'];
const symbols = ['network-server', 'network-transmit-receive', 'network-wired', 'security-high', 'computer', 'network-wireless'];
// SSH devices without SFTP (sftp: false) have no files to browse or link.
// An absent link preference follows the device type, including for existing profiles.
export function showsProjectLink(p) {
    return p.sftp !== false && (p.showProjectLink ?? !['Router', 'Switch', 'Firewall', 'Wi-Fi'].includes(p.device));
}

export function deviceIcon(p) {
    return symbols[Math.max(0, devices.indexOf(p.device))] + '-symbolic';
}

export function deviceGicon(p) {
    const asset = p.device === 'Router' ? 'device-router-symbolic.svg' :
        p.device === 'Workstation' ? 'device-computer-symbolic.svg' :
        p.device === 'Wi-Fi' ? 'device-wifi-symbolic.svg' : null;
    if (!asset) return Gio.ThemedIcon.new(deviceIcon(p));
    const file = Gio.File.new_for_uri(import.meta.url).get_parent().get_child(asset);
    return new Gio.FileIcon({file});
}

export function transfer(text, ssh, existing) {
    const names = new Set(existing.map(p => p.name.toLowerCase()));
    const added = [];
    let skipped = 0;
    function add(p) {
        validate(p);
        const name = p.name.toLowerCase();
        if (names.has(name)) { skipped++; return; }
        names.add(name);
        added.push(p);
    }
    if (ssh) {
        // Only literal Host aliases. Never execute Include, Match exec or ProxyCommand.
        for (const line of text.split(/\r?\n/)) {
            const match = /^\s*Host(?:\s*=\s*|\s+)([^#]+)/i.exec(line);
            if (!match) continue;
            for (const token of match[1].trim().split(/\s+/)) {
                const alias = token.replace(/^"([^"]+)"$/, '$1');
                try {
                    add({name: alias, host: alias, user: '', port: '', group: 'SSH config',
                        id: GLib.uuid_string_random(), favorite: false});
                } catch { skipped++; }
            }
        }
    } else {
        const data = JSON.parse(text);
        if (!['afterhours-1', 'quack-connect-2'].includes(data.format) || !Array.isArray(data.profiles))
            throw Error('Choose a Quack Connect or Afterhours SSH address book.');
        for (const item of data.profiles) {
            const {name, host, user, port, group, favorite, device, sftp, terminalServer, showProjectLink, auth, identity, certificate, protocol, path} = item;
            add({name, host, user, port, group, favorite, device, sftp, terminalServer, showProjectLink, auth, identity, certificate, protocol, path,
                id: GLib.uuid_string_random()});
        }
    }
    return {added, skipped};
}

export function exportBook(list) {
    return JSON.stringify({format: 'quack-connect-2', profiles: list.map(p => {
        const {name, host, user, port, group, favorite, device, sftp, terminalServer, showProjectLink, auth, identity, certificate, protocol, path} = validate(p);
        return {name, host, user, port, group, favorite, device, sftp, terminalServer, showProjectLink, auth, identity, certificate, protocol, path};
    })}, null, 2);
}

// ss -Hntp state established omits the state column on some iproute2 releases.
export function sshPeers(output) {
    const peers = new Set();
    for (const line of output.split('\n')) {
        const match = line.match(/^\s*(?:ESTAB\s+)?\d+\s+\d+\s+\S+\s+\[?([\da-fA-F:.]+)\]?:(\d+)\s+users:.*\("ssh",pid=/);
        if (!match) continue;
        const ip = Gio.InetAddress.new_from_string(match[1]);
        if (ip) peers.add(ip.to_string() + '/' + match[2]);
    }
    return peers;
}

export function hasTransport(peers, p) {
    const ip = Gio.InetAddress.new_from_string(p.host);
    return !!ip && peers.has(ip.to_string() + '/' + (p.port || '22'));
}

// A missing GSettings key can abort the entire Shell process before JS can catch it.
export function checkedSettings(settings) {
    const required = {'loss-alerts': 'b', 'loss-flash': 'b', 'loss-sound': 'b', 'loss-notify': 'b', profiles: 's', recent: 'as', remember: 'b', ddterm: 'b',
        'new-profile': 'b', position: 's', 'project-request': 's', 'project-paths': 'a{ss}'};
    const schema = settings.settings_schema;
    for (const [name, type] of Object.entries(required)) {
        if (!schema.has_key(name) || schema.get_key(name).get_value_type().dup_string() !== type)
            throw Error('Quack Connect settings are incompatible. Reinstall the complete extension and restart GNOME.');
    }
    return settings;
}

// Use the server's login location, including custom homes and chrooted accounts.
export function loginUri(mount) {
    const root = mount.get_root();
    const home = mount.get_default_location();
    if (root.get_uri_scheme() !== 'sftp' || !home ||
        !(home.equal(root) || home.has_prefix(root)))
        throw Error('Missing SFTP login directory.');
    return home.get_uri();
}

// The mount that holds the connection's Files location, or null when it is not mounted.
// GVfs compares the whole address, so the username and its case must match.
export function mountFor(mounts, p) {
    const location = Gio.File.new_for_uri(filesUri(p));
    return mounts.find(mount => {
        const root = mount.get_root();
        return location.equal(root) || location.has_prefix(root);
    }) ?? null;
}
