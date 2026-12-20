// SPDX-License-Identifier: GPL-3.0-or-later
// Terminal-server logins live in GNOME Keyring (the login keyring, through libsecret), never in
// Quack's settings, backups or exports. Each item names the connection it belongs to, so it is
// easy to find in GNOME's Passwords and Keys.
//   kind 'router': the router password, for Find Lines, Identify and opening lines.
//   kind 'device': {"user", "password"} for devices' own console logins; port '' is the
//                  terminal server's default, a port such as 0/1/18 overrides it for one line.
import Secret from 'gi://Secret';

const schema = new Secret.Schema('io.github.projectafterhours.QuackConnect', Secret.SchemaFlags.NONE, {
    profile: Secret.SchemaAttributeType.STRING,
    kind: Secret.SchemaAttributeType.STRING,
    port: Secret.SchemaAttributeType.STRING,
});

function finish(resolve, reject, done) {
    return (_source, result) => {
        try {
            resolve(done(result));
        } catch (e) {
            reject(e);
        }
    };
}

// Resolves the saved text, or null when nothing is saved.
export function lookup(profile, kind, port = '') {
    return new Promise((resolve, reject) => Secret.password_lookup(schema, {profile, kind, port}, null,
        finish(resolve, reject, result => Secret.password_lookup_finish(result))));
}

export function lookupSync(profile, kind, port = '') {
    return Secret.password_lookup_sync(schema, {profile, kind, port}, null);
}

export function store(profile, kind, port, label, secret) {
    return new Promise((resolve, reject) => Secret.password_store(schema, {profile, kind, port},
        Secret.COLLECTION_DEFAULT, `Quack Connect: ${label}`, secret, null,
        finish(resolve, reject, result => Secret.password_store_finish(result))));
}

// Without kind, removes every login saved for the connection.
export function forget(profile, kind = null, port = null) {
    const attributes = {profile};
    if (kind !== null) attributes.kind = kind;
    if (port !== null) attributes.port = port;
    return new Promise((resolve, reject) => Secret.password_clear(schema, attributes, null,
        finish(resolve, reject, result => Secret.password_clear_finish(result))));
}

export function parseLogin(text) {
    try {
        const login = JSON.parse(text);
        if (typeof login?.user === 'string' && typeof login.password === 'string') return login;
    } catch {
        // Not a device login.
    }
    return null;
}

// The line's own device login, or the terminal server's default.
export async function deviceLogin(profile, port) {
    return parseLogin(await lookup(profile, 'device', port)) ?? parseLogin(await lookup(profile, 'device', ''));
}

export function deviceLoginSync(profile, port) {
    return parseLogin(lookupSync(profile, 'device', port)) ?? parseLogin(lookupSync(profile, 'device', ''));
}
