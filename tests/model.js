// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import {validate, command, search, groups, sftpUri, transfer, exportBook, deviceIcon, sshPeers, hasTransport, checkedSettings, showsProjectLink, loginUri, deviceGicon, mountFor} from '../model.js';
const p = {id: '2ca5761a-b01a-446e-bccb-1629b6259b50', name: 'Switch', host: 'lab.example.invalid',
    group: 'Office', user: 'demo', port: '2222', favorite: false};
function check(v) { if (!v) throw Error('Test failed'); }
for (const host of ['lab', '192.0.2.1', '2001:db8::1']) validate({...p, host});
for (const fragment of [{host: '-V'}, {host: 'bad name'}, {host: 'a;b'}, {port: '65536'},
    {port: '0'}, {user: '-v'}, {name: 'x\ny'}, {id: 'bad'}]) {
    let rejected = false;
    try { validate({...p, ...fragment}); } catch { rejected = true; }
    check(rejected);
}
check(search([p], 'OFFICE lab').length === 1);
check(search([p], 'missing').length === 0);
check(command(p, 'terminal').join(' ') === 'terminal -- /usr/bin/ssh -p 2222 -l demo -- lab.example.invalid');
check(command({...p, user: '', port: ''}, 'terminal').length === 5);
check(sftpUri(p) === 'sftp://demo@lab.example.invalid:2222/');
check(sftpUri({...p, host: 'lab', user: '', port: ''}) === 'sftp://lab/');
check(sftpUri({...p, host: '2001:db8::1', user: 'a@b'}) === 'sftp://a%40b@[2001:db8::1]:2222/');
check(sftpUri({...p, host: '192.0.2.1', user: ''}) === 'sftp://192.0.2.1:2222/');
let invalid = false;
try { sftpUri({...p, host: 'other/path'}); } catch { invalid = true; }
check(invalid);
print('Model tests passed');
const grouped = groups([p, {...p, group: ''}, {...p, group: 'Lab'}, {...p, favorite: true}]);
check(grouped.length === 2 && grouped[0][0] === 'Lab' && grouped[1][1].length === 2);
const cert = {...p, auth: 'certificate', identity: '/tmp/demo key', certificate: '/tmp/demo key-cert.pub'};
check(command(cert, 'term').includes('CertificateFile="/tmp/demo key-cert.pub"'));
check(command({...p, auth: 'agent'}, 'term').includes('IdentitiesOnly=no'));
check(command({...p, auth: 'password'}, 'term').includes('PreferredAuthentications=keyboard-interactive,password'));
check(command({...cert, auth: 'key'}, 'term').includes(cert.identity));
check(!sftpUri(cert).includes('demo key'));
for (const bad of [{auth: 'unknown'}, {identity: '-V'}, {certificate: '/tmp/%h'},
    {certificate: '/tmp/bad"key'}, {identity: undefined}, {certificate: cert.identity}]) {
    let rejected = false;
    try { command({...cert, ...bad}, 'term'); } catch { rejected = true; }
    check(rejected);
}
print('Authentication tests passed');
const config = 'Host lab lab2 *.org !hidden\n Match exec "false"\n Include other\nhost=lab\nHost "Sample" # note';
const aliases = transfer(config, true, []);
check(aliases.added.map(item => item.host).join() === 'lab,lab2,Sample');
check(aliases.skipped === 3);
const saved = exportBook([{...cert, device:'Firewall', monitor:true, password:'never-export'}]);
check(!saved.includes('never-export'));
const restored = transfer(saved, false, []).added[0];
check(restored.id !== p.id && restored.certificate === cert.certificate && !restored.monitor);
check(deviceIcon(restored) === 'security-high-symbolic');
check(transfer(saved, false, [p]).added.length === 0);
print('Import/export tests passed');
const peers = sshPeers(`0 0 192.0.2.2:55555 192.0.2.1:2222 users:(("ssh",pid=1,fd=3))
ESTAB 0 0 [::1]:55555 [2001:db8::1]:22 users:(("ssh",pid=2,fd=3))
0 0 192.0.2.2:22 192.0.2.3:22 users:(("sshd",pid=3,fd=3))`);
check(peers.size === 2 && hasTransport(peers, {...p, host:'192.0.2.1'}));
check(!hasTransport(peers, p) && !hasTransport(peers, {host:'192.0.2.1'}));
check(hasTransport(peers, {host:'2001:0db8::1'}));
check(!hasTransport(sshPeers(''), {host:'192.0.2.1'}));
print('Passive SSH transport tests passed');
let blocked = false;
try { checkedSettings({settings_schema: {has_key: () => false}}); }
catch (e) { blocked = e.message.includes('incompatible'); }
check(blocked);
print('Missing schema key guard passed');
check(showsProjectLink(p));
for (const [device, showProjectLink] of [['Router', true], ['Switch', true], ['Firewall', true], ['Server', false], ['Workstation', false]]) {
    check(showsProjectLink({...p, device}) === !showProjectLink);
    const profile = {...p, device, showProjectLink};
    const imported = transfer(exportBook([profile]), false, []).added[0];
    check(showsProjectLink(imported) === showProjectLink);
}
let rejectedLink = false;
try { validate({...p, showProjectLink: 'false'}); } catch { rejectedLink = true; }
check(rejectedLink);
print('Project link defaults and overrides passed');
const noSftp = {...p, device: 'Server', sftp: false};
check(!showsProjectLink(noSftp) && !showsProjectLink({...noSftp, showProjectLink: true}));
check(transfer(exportBook([noSftp]), false, []).added[0].sftp === false);
check(transfer(exportBook([p]), false, []).added[0].sftp === undefined);
for (const fragment of [{sftp: 'no'}, {sftp: false, protocol: 'davs', path: '/'}]) {
    let rejected = false;
    try { validate({...p, ...fragment}); } catch { rejected = true; }
    check(rejected);
}
print('SFTP preference passed');
// Without GVfs (CI runners, sandboxes) sftp:// URIs become GDummyFile, whose
// has_prefix() is always false. Use real GFiles when GVfs is present and a
// minimal URI-based stand-in otherwise, so the guard is tested either way.
class UriFile {
    constructor(uri) { this.uri = uri; }
    get_uri() { return this.uri; }
    get_uri_scheme() { return this.uri.split(':')[0]; }
    equal(other) { return other.get_uri() === this.uri; }
    has_prefix(other) {
        const base = other.get_uri().replace(/\/?$/, '/');
        return this.uri !== other.get_uri() && this.uri.startsWith(base);
    }
    resolve_relative_path(path) { return new UriFile(this.uri.replace(/\/?$/, '/') + path); }
}
const gvfs = Gio.Vfs.get_default().get_supported_uri_schemes().includes('sftp');
const fileFor = uri => gvfs ? Gio.File.new_for_uri(uri) : new UriFile(uri);
const remoteRoot = fileFor(sftpUri(p));
const login = location => loginUri({get_root: () => remoteRoot, get_default_location: () => location});
for (const dir of ['root', 'home/demo', 'srv/custom']) {
    const home = remoteRoot.resolve_relative_path(dir);
    check(login(home) === home.get_uri());
}
check(login(remoteRoot) === remoteRoot.get_uri());
for (const invalidHome of [fileFor('file:///home'), fileFor('sftp://other.invalid/')]) {
    let refused = false;
    try { login(invalidHome); } catch { refused = true; }
    check(refused);
}
print('SFTP login folder tests passed');
for (const device of ['Router', 'Wi-Fi']) {
    const profile = {...p, device};
    check(!showsProjectLink(profile) && showsProjectLink({...profile, showProjectLink:true}));
    const icon = deviceGicon(profile);
    check(icon instanceof Gio.FileIcon && icon.get_file().query_exists(null));
    check(transfer(exportBook([profile]), false, []).added[0].device === device);
}
print('Router and Wi-Fi icons passed');
check(deviceGicon({device: 'Workstation'}).get_file().get_basename() === 'device-computer-symbolic.svg');

// mountFor() relies on GVfs to compare remote addresses.
const vfsSchemes = Gio.Vfs.get_default().get_supported_uri_schemes();
if (['sftp', 'davs'].every(scheme => vfsSchemes.includes(scheme))) {
    const mounted = uri => ({get_root: () => Gio.File.new_for_uri(uri)});
    const dav = {...p, protocol: 'davs', user: 'alice', host: 'files.example.invalid', port: '', path: '/webdav/Team/'};
    const mounts = [mounted('davs://alice@files.example.invalid/webdav'), mounted('sftp://demo@lab.example.invalid:2222/')];
    check(mountFor(mounts, dav) === mounts[0]);
    check(mountFor(mounts, p) === mounts[1]);
    for (const other of [{...dav, user: 'Alice'}, {...dav, user: ''}, {...dav, path: '/other/'}, {...p, port: '22'}, {...p, user: 'root'}])
        check(mountFor(mounts, other) === null);
    check(mountFor([], p) === null);
    const ftp = {...p, protocol: 'ftps', user: 'quackftp', host: 'ftp.example.invalid', port: '', path: '/Projects/'};
    const ftpMount = mounted('ftps://quackftp@ftp.example.invalid/');
    check(mountFor([ftpMount], ftp) === ftpMount);
    check(mountFor([ftpMount], {...ftp, protocol: 'ftp'}) === null && mountFor([ftpMount], {...ftp, protocol: 'ftpis'}) === null);
    if (vfsSchemes.includes('smb')) {
        const smb = {...ftp, protocol: 'smb', user: 'LAB;alice', host: 'nas.example.invalid', path: '/Public/demo/'};
        const smbMount = mounted('smb://LAB;alice@nas.example.invalid/public');
        check(mountFor([smbMount], smb) === smbMount && mountFor([smbMount], {...smb, user: 'alice'}) === null);
    }
    print('Mounted connection matching passed');
} else {
    print('Mounted connection matching skipped: GVfs sftp/davs support unavailable');
}
