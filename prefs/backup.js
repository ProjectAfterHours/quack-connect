// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {alertDefaults} from '../alerts.js';
import {exportBook, read, transfer, hasPath, isDav, isFtp} from '../model.js';

export const fullFormat = 'quack-connect-full-1';
const keys = ['profiles', 'recent', 'project-paths', 'remember', 'ddterm', 'position', ...Object.keys(alertDefaults)];
const root = GLib.get_user_runtime_dir() + '/gvfs/';

export function snapshot(settings) {
    return keys.map(k => settings.get_value(k));
}

function requireValid(ok) {
    if (!ok) throw Error('Invalid full backup. No settings were changed.');
}

// GVfs names FUSE folders after the mount type, such as sftp:host=… or smb-share:server=….
function fuseType(profile) {
    return isDav(profile) ? /^davs?:/ : isFtp(profile) ? /^(?:ftp|ftps|ftpis):/ :
        profile.protocol === 'smb' ? /^smb-share:/ : /^sftp:/;
}

function checkFolder(path) {
    requireValid(typeof path === 'string' && /^(?:sftp|davs?|ftp|ftps|ftpis|smb-share):[^/]+/.test(path) &&
        !/[\x00-\x1f\x7f]/.test(path) && GLib.canonicalize_filename(root + path, '/') === root + path);
}

export function exportFull(settings) {
    const list = read(settings);
    const paths = settings.get_value('project-paths').deep_unpack();
    const profiles = JSON.parse(exportBook(list)).profiles;
    const indexes = new Map();
    profiles.forEach((profile, i) => {
        const {id, monitor} = list[i];
        indexes.set(id, i);
        profile.monitor = monitor === true;
        if (paths[id]) {
            requireValid(paths[id].startsWith(root));
            profile.project = paths[id].slice(root.length);
            checkFolder(profile.project);
        }
    });
    const remember = settings.get_boolean('remember');
    const recent = remember ? settings.get_strv('recent').filter(id => indexes.has(id)).map(id => indexes.get(id)) : [];
    const data = {format: fullFormat, profiles, recent, remember,
        ddterm: settings.get_boolean('ddterm'), position: settings.get_string('position')};
    data.alerts = Object.fromEntries(Object.keys(alertDefaults).map(k => [k, settings.get_boolean(k)]));
    prepareFull(data);
    return JSON.stringify(data, null, 2);
}

export function prepareFull(data) {
    requireValid(data?.format === fullFormat && Array.isArray(data.profiles) &&
        ['left', 'center', 'right'].includes(data.position) &&
        typeof data.remember === 'boolean' && typeof data.ddterm === 'boolean' &&
        Array.isArray(data.recent) && data.recent.length <= 3 &&
        (data.remember || !data.recent.length) && new Set(data.recent).size === data.recent.length &&
        data.recent.every(i => Number.isInteger(i) && i >= 0 && i < data.profiles.length));
    if (data.alerts !== undefined)
        requireValid(Object.keys(alertDefaults).every(key => typeof data.alerts?.[key] === 'boolean'));
    for (const p of data.profiles) {
        requireValid(typeof p?.monitor === 'boolean');
        if (p.project !== undefined) checkFolder(p.project);
        for (const field of ['identity', 'certificate'])
            requireValid(p[field] === undefined || (typeof p[field] === 'string' && !p[field].includes('\0')));
    }
    // Reuse the portable profile allowlist and validation. Never trust IDs from disk.
    const {added, skipped} = transfer(JSON.stringify({format: 'quack-connect-2', profiles: data.profiles}), false, []);
    requireValid(!skipped);
    const paths = {};
    added.forEach((profile, i) => {
        const {monitor, project} = data.profiles[i];
        profile.monitor = monitor;
        if (hasPath(profile)) requireValid(!monitor);
        if (project) {
            requireValid(fuseType(profile).test(project));
            paths[profile.id] = root + project;
        }
    });
    return {alerts: data.alerts, profiles: added, recent: data.recent.map(i => added[i].id), paths,
        remember: data.remember, ddterm: data.ddterm, position: data.position};
}

export function restoreFull(settings, before, plan) {
    if (!snapshot(settings).every((v, i) => v.equal(before[i])))
        throw Error('Connections or preferences changed. Review the backup again.');
    // Delay only this writer so subsequent edits in the preferences window stay immediate.
    const writer = Gio.Settings.new_full(settings.settings_schema, settings.backend, settings.path);
    const values = {
        profiles: new GLib.Variant('s', JSON.stringify(plan.profiles)),
        recent: new GLib.Variant('as', plan.recent),
        'project-paths': new GLib.Variant('a{ss}', plan.paths),
        remember: new GLib.Variant('b', plan.remember),
        ddterm: new GLib.Variant('b', plan.ddterm),
        position: new GLib.Variant('s', plan.position),
    };
    for (const key of Object.keys(alertDefaults))
        values[key] = new GLib.Variant('b', plan.alerts?.[key] ?? settings.get_boolean(key));
    writer.delay();
    for (const key of keys) {
        if (!writer.is_writable(key) || !writer.set_value(key, values[key])) {
            writer.revert();
            throw Error('Could not restore settings. No changes were applied.');
        }
    }
    writer.apply();
    Gio.Settings.sync();
    if (!keys.every(k => settings.get_value(k).equal(values[k])))
        throw Error('Could not verify the restored settings. Check your address book.');
}
