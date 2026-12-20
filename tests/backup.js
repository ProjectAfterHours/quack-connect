// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {exportFull, prepareFull, restoreFull, snapshot} from '../prefs/backup.js';
import {importBook, exportCsv} from '../prefs/csv.js';
import {filesUri, command, sftpUri, search, exportBook, methodName, isEncrypted, defaultPort, familyName} from '../model.js';
if (GLib.getenv('GSETTINGS_BACKEND') !== 'memory') throw Error('Use an isolated settings backend');
const s = Gio.Settings.new('org.gnome.shell.extensions.quack-connect');
const list = importBook(new TextDecoder().decode(GLib.file_get_contents('Quack-Test.csv')[1]), []).added;
const path = GLib.get_user_runtime_dir() + '/gvfs/sftp:host=example.invalid/opt/test';
function check(ok) { if (!ok) throw Error('Full backup test failed'); }
function rejects(fn) {
    try { fn(); } catch { return; }
    throw Error('Expected rejection');
}
list[0].monitor = true;
list[0].password = 'EXCLUDED';
s.set_string('profiles', JSON.stringify(list));
s.set_value('project-paths', new GLib.Variant('a{ss}', {[list[0].id]: path}));
s.set_strv('recent', [list[2].id, list[0].id]);
s.set_string('position', 'left');
s.set_boolean('ddterm', true);
const raw = exportFull(s);
check(!raw.includes('EXCLUDED') && !raw.includes(list[0].id));
const plan = prepareFull(JSON.parse(raw));
const before = snapshot(s);
s.set_string('profiles', '[]');
s.set_boolean('remember', false);
s.set_string('position', 'right');
s.set_boolean('ddterm', false);
rejects(() => restoreFull(s, before, plan));
restoreFull(s, snapshot(s), plan);
check(exportFull(s) === raw && plan.profiles[0].id !== list[0].id && plan.profiles[0].monitor);
check(plan.paths[plan.profiles[0].id] === path && plan.recent[0] === plan.profiles[2].id);
for (const mutate of [
    d => d.profiles.push(d.profiles[0]), d => d.recent.push(200), d => d.position = 'bad',
    d => d.profiles[0].project = 'sftp:host=x/../../etc', d => d.profiles[1].port = '65536',
    d => d.remember = false, d => d.profiles[0].monitor = 'no',
]) {
    const data = JSON.parse(raw);
    mutate(data);
    rejects(() => prepareFull(data));
}
check(exportFull(s) === raw);
print('Full backup, fresh IDs, path and history mapping, malformed data and stale preview tests passed');
const legacy = JSON.parse(raw);
delete legacy.alerts;
s.set_boolean('loss-sound', true);
restoreFull(s, snapshot(s), prepareFull(legacy));
check(s.get_boolean('loss-sound'));
restoreFull(s, snapshot(s), plan);
check(!s.get_boolean('loss-sound'));
print('Alert settings and legacy full backup passed');
const dav = {...list[0], name: 'Team WebDAV', user: 'Alice', protocol: 'davs',
    host: 'files.example.invalid', path: '/webdav/Team #1/', port: '', monitor: false};
check(filesUri(dav) === 'davs://Alice@files.example.invalid/webdav/Team%20%231/');
check(filesUri({...dav, protocol: 'dav', user: 'a@b', host: '::1', port: '8080', path: '/'}) === 'dav://a%40b@[::1]:8080/');
check(search([dav], 'webdav team').length === 1);
rejects(() => command(dav, 'terminal'));
rejects(() => sftpUri(dav));
for (const change of [{host:'https://bad'}, {path:'../'}, {path:'/a/../b'}, {protocol:'gopher'},
    {user:'a:password'}, {auth:'key'}, {monitor:true}]) rejects(() => filesUri({...dav,...change}));
for (const text of [exportCsv([dav]), exportBook([dav])]) {
    const result = importBook(text, []);
    check(!result.errors.length && filesUri(result.added[0]) === filesUri(dav));
    check(!text.includes('EXCLUDED'));
}
const legacyCsv = importBook('Name,Host\nOld,old.example.invalid', []).added[0];
check(filesUri(legacyCsv) === 'sftp://old.example.invalid/');
s.set_string('profiles', JSON.stringify([dav]));
s.set_strv('recent', [dav.id]);
const folder = GLib.get_user_runtime_dir() + '/gvfs/dav:host=files.example.invalid,ssl=true,user=Alice/Team #1';
s.set_value('project-paths', new GLib.Variant('a{ss}', {[dav.id]:folder}));
const full = exportFull(s);
const parsed = prepareFull(JSON.parse(full));
check(parsed.paths[parsed.profiles[0].id] === folder);
restoreFull(s, snapshot(s), parsed);
check(exportFull(s) === full);
print('WebDAV URI, SSH isolation, legacy CSV and WebDAV backup tests passed');

const ftp = {...list[0], name: 'Team FTP', user: 'quackftp', protocol: 'ftps',
    host: 'ftp.example.invalid', path: '/Projects/demo/', port: '', monitor: false};
check(filesUri(ftp) === 'ftps://quackftp@ftp.example.invalid/Projects/demo/');
check(filesUri({...ftp, protocol: 'ftpis', port: '990'}) === 'ftpis://quackftp@ftp.example.invalid:990/Projects/demo/');
check(filesUri({...ftp, protocol: 'ftp', user: '', host: '2001:db8::1', path: '/'}) === 'ftp://[2001:db8::1]/');
check(methodName(ftp) === 'FTPS (explicit TLS)' && methodName({protocol: 'ftp'}) === 'FTP');
check(isEncrypted(ftp) && isEncrypted({protocol: 'ftpis'}) && !isEncrypted({protocol: 'ftp'}) && !isEncrypted({protocol: 'dav'}));
check(defaultPort(ftp) === '21' && defaultPort({protocol: 'ftpis'}) === '990' && defaultPort({}) === '22');
check(search([ftp], 'ftps team').length === 1);
rejects(() => command(ftp, 'terminal'));
rejects(() => sftpUri(ftp));
for (const change of [{path: 'relative'}, {path: '/a/../b'}, {user: 'a:pw'}, {auth: 'key'}, {monitor: true}, {protocol: 'ftpx'}])
    rejects(() => filesUri({...ftp, ...change}));
for (const protocol of ['ftp', 'ftps', 'ftpis']) {
    const profile = {...ftp, protocol};
    for (const text of [exportCsv([profile]), exportBook([profile])]) {
        const result = importBook(text, []);
        check(!result.errors.length && filesUri(result.added[0]) === filesUri(profile));
    }
}
const ftpCsv = importBook('Name,Host,Protocol\nAnon,ftp.example.invalid,ftp', []).added[0];
check(ftpCsv.path === '/' && filesUri(ftpCsv) === 'ftp://ftp.example.invalid/');
s.set_string('profiles', JSON.stringify([ftp]));
s.set_strv('recent', [ftp.id]);
const ftpFolder = GLib.get_user_runtime_dir() + '/gvfs/ftps:host=ftp.example.invalid,user=quackftp/Projects/demo';
s.set_value('project-paths', new GLib.Variant('a{ss}', {[ftp.id]: ftpFolder}));
const ftpFull = exportFull(s);
const ftpPlan = prepareFull(JSON.parse(ftpFull));
check(ftpPlan.paths[ftpPlan.profiles[0].id] === ftpFolder);
const crossed = JSON.parse(ftpFull);
crossed.profiles[0].project = 'dav:host=ftp.example.invalid/Projects';
rejects(() => prepareFull(crossed));
print('FTP and FTPS URI, validation, CSV, JSON and backup tests passed');

const smb = {...ftp, name: 'Team Share', user: 'alice', protocol: 'smb', host: 'nas.example.invalid', path: '/Public/demo/'};
check(filesUri(smb) === 'smb://alice@nas.example.invalid/Public/demo/');
check(filesUri({...smb, user: 'LAB;alice', port: '1445'}) === 'smb://LAB%3Balice@nas.example.invalid:1445/Public/demo/');
check(methodName(smb) === 'SMB (Windows share)' && familyName(smb) === 'SMB' && defaultPort(smb) === '445');
check(isEncrypted(smb) && search([smb], 'smb share').length === 1);
rejects(() => command(smb, 'terminal'));
for (const change of [{path: '/'}, {path: '//Public'}, {auth: 'key'}, {sftp: false}])
    rejects(() => filesUri({...smb, ...change}));
for (const text of [exportCsv([smb]), exportBook([smb])])
    check(filesUri(importBook(text, []).added[0]) === filesUri(smb));
check(importBook('Name,Host,Protocol\nNo share,nas.example.invalid,SMB', []).errors.length === 1);
s.set_string('profiles', JSON.stringify([smb]));
s.set_strv('recent', [smb.id]);
const smbFolder = GLib.get_user_runtime_dir() + '/gvfs/smb-share:server=nas.example.invalid,share=public,user=alice/demo';
s.set_value('project-paths', new GLib.Variant('a{ss}', {[smb.id]: smbFolder}));
const smbPlan = prepareFull(JSON.parse(exportFull(s)));
check(smbPlan.paths[smbPlan.profiles[0].id] === smbFolder);
const smbCrossed = JSON.parse(exportFull(s));
smbCrossed.profiles[0].project = ftpFolder.slice(ftpFolder.indexOf('/gvfs/') + 6);
rejects(() => prepareFull(smbCrossed));
print('SMB URI, validation, CSV, JSON and backup tests passed');
