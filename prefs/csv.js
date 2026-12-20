// SPDX-License-Identifier: GPL-3.0-or-later
import GLib from 'gi://GLib';
import {devices, hasPath, labels, methods, transfer, validate} from '../model.js';

const headers = ['Name', 'Host', 'Username', 'Port', 'Group', 'Device', 'Favorite',
    'Authentication', 'ShowProjectLink', 'IdentityFile', 'CertificateFile', 'Protocol', 'Path', 'SFTP', 'TerminalServer'];
const normalize = s => s.trim().toLowerCase().replace(/[ _-]/g, '');
const canonical = new Map(headers.map(h => [normalize(h), h]));

// Profile fields cannot contain newlines. Parse each line independently so a
// malformed quote cannot absorb subsequent connections.
function fields(line, separator) {
    const values = [];
    let i = 0;
    while (i <= line.length) {
        let value = '';
        if (line[i] === '"') {
            i++;
            for (;;) {
                const end = line.indexOf('"', i);
                if (end < 0) throw Error('Unclosed quote.');
                value += line.slice(i, end);
                i = end + 1;
                if (line[i] !== '"') break;
                value += '"';
                i++;
            }
            while (line[i] === ' ') i++;
            if (i < line.length && line[i] !== separator) throw Error('Unexpected text after quote.');
        } else {
            while (i < line.length && line[i] !== separator) {
                if (line[i] === '"') throw Error('Unexpected quote.');
                value += line[i++];
            }
        }
        values.push(value.trim());
        i++;
    }
    return values;
}

function flag(value, label) {
    if (!value) return undefined;
    if (/^(yes|true|1)$/i.test(value)) return true;
    if (/^(no|false|0)$/i.test(value)) return false;
    throw Error(label + ' must be Yes or No.');
}

function profile(row) {
    if (!row.Name) throw Error('Enter a connection name.');
    if (!row.Host) throw Error('Enter a hostname, SSH alias or IP address.');
    const protocol = normalize(row.Protocol || 'ssh');
    const path = row.Path || (hasPath({protocol}) ? '/' : undefined);
    const device = devices.find(d => normalize(d) === normalize(row.Device || 'Server'));
    if (!device) throw Error('Unknown device type “' + row.Device.slice(0, 40) + '”.');
    const mode = normalize(row.Authentication || 'Automatic');
    const auth = methods.find((m, i) => mode === m || mode === normalize(labels[i]));
    if (!auth) throw Error('Unknown authentication method.');
    if (row.IdentityFile && !['key', 'certificate'].includes(auth))
        throw Error('IdentityFile requires SSH key or SSH certificate.');
    if (row.CertificateFile && auth !== 'certificate')
        throw Error('CertificateFile requires SSH certificate.');
    const unescape = text => text.replace(/^'(?=['=+@-])/, '');
    return validate({id: GLib.uuid_string_random(), protocol, path, name: unescape(row.Name), host: row.Host,
        user: row.Username || '', port: row.Port || '', group: unescape(row.Group || ''),
        device, favorite: flag(row.Favorite, 'Favorite') ?? false, auth,
        showProjectLink: flag(row.ShowProjectLink, 'ShowProjectLink'),
        sftp: flag(row.SFTP, 'SFTP') === false ? false : undefined,
        terminalServer: flag(row.TerminalServer, 'TerminalServer') ? true : undefined,
        identity: row.IdentityFile || undefined, certificate: row.CertificateFile || undefined});
}

export function importBook(text, existing) {
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (/^\s*[\[{]/.test(text)) return {...transfer(text, false, existing), errors: []};
    const lines = text.split('\n');
    const index = lines.findIndex(l => l.trim());
    if (index < 0) throw Error('Empty address book.');
    const separator = lines[index].includes(';') ? ';' : ',';
    const columns = fields(lines[index], separator).map(h => canonical.get(normalize(h)));
    if (columns.includes(undefined) || new Set(columns).size !== columns.length ||
        !columns.includes('Name') || !columns.includes('Host'))
        throw Error('Line ' + (index + 1) + ': use unique template headers including Name and Host.');
    const names = new Set(existing.map(p => p.name.trim().toLowerCase()));
    const added = [], errors = [];
    let skipped = 0;
    for (let i = index + 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        try {
            const values = fields(lines[i], separator);
            if (values.length !== columns.length) throw Error('Column count differs from header.');
            const p = profile(Object.fromEntries(columns.map((key, j) => [key, values[j]])));
            const key = p.name.toLowerCase();
            if (names.has(key)) { skipped++; continue; }
            names.add(key);
            added.push(p);
        } catch (e) {
            errors.push('Line ' + (i + 1) + ': ' + e.message);
        }
    }
    return {added, skipped, errors};
}

function cell(text = '') {
    // Prevent spreadsheet formula evaluation and preserve literal leading apostrophes.
    if (/^\s*['=+@-]/.test(text)) text = "'" + text;
    return /[",;\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function exportCsv(list) {
    const yes = b => b === undefined ? '' : b ? 'Yes' : 'No';
    const rows = list.map(p => {
        validate(p);
        return [p.name, p.host, p.user, p.port, p.group, p.device || 'Server', yes(p.favorite),
            labels[methods.indexOf(p.auth || 'auto')], yes(p.showProjectLink),
            ['key', 'certificate'].includes(p.auth) ? p.identity : '',
            p.auth === 'certificate' ? p.certificate : '', p.protocol ?? 'ssh', p.path ?? '', yes(p.sftp), yes(p.terminalServer)].map(cell).join(',');
    });
    return '\uFEFF' + [headers.join(','), ...rows].join('\r\n') + '\r\n';
}
