// SPDX-License-Identifier: GPL-3.0-or-later
import {
    parseShowLine, consoleLines, setupCommands, nameCommands, classify, verdict, garbled, logIn
} from '../prefs/router.js';
import GLib from 'gi://GLib';
import {lineCommand, savedLines, validate, transfer, exportBook} from '../model.js';
import {parseLogin} from '../secrets.js';

function check(ok, what) { if (!ok) throw Error('Console check failed: ' + what); }
function rejects(fn, what) {
    try { fn(); } catch { return; }
    throw Error('Console check did not reject: ' + what);
}

const show = `   Tty Line Typ     Tx/Rx    A Modem  Roty AccO AccI   Uses   Noise  Overruns   Int
*     0    0 CTY              -    -      -    -    -      0       0     0/0       -
      1    1 AUX   9600/9600  -    -      -    -    -      0       0     0/0       -
   0/1/0    2 TTY   9600/9600  -    -      -    -    -      0       0     0/0       -
   0/1/17  19 TTY   9600/9600  -    -      -    -    -      3       0     0/0       -
*  0/1/18  20 TTY 115200/115200 -   -      -    -    -     12       0     0/0       -
   0/1/21  23 TTY   9600/9600  -    -      -    -    -      0       0     0/0       -
   0/1/22  24 TTY   9600/9600  -    -      -    -    -      0       0     0/0       -
`;
// The line section of a lab ISR 4331 with a NIM-24A, plus one line that
// only allows telnet.
const config = `line con 0
 stopbits 1
line aux 0
line 0/1/0 0/1/16
 exec-timeout 0 0
 login local
 no exec
 transport input ssh
 stopbits 1
line 0/1/17
 location 4451-X
 exec-timeout 0 0
 login local
 no exec
 transport input ssh
 stopbits 1
line 0/1/18
 location c1300x-lab
 exec-timeout 0 0
 login local
 no exec
 transport input ssh
 stopbits 1
 speed 115200
line 0/1/21
 exec-timeout 0 0
 login local
 no exec
 transport input ssh
 stopbits 1
line 0/1/22
 location R4
 transport input telnet
line vty 0 4
 login local
 transport input ssh
`;

const lines = consoleLines(show, config);
check(lines.length === 5 && parseShowLine(show).every(line => line.port.includes('/')), 'only async lines');
const [first, x4451, c1300, line21, r4] = lines;
check(first.port === '0/1/0' && first.tty === 2 && first.ready && !first.name, 'range expanded');
check(x4451.name === '4451-X' && x4451.tty === 19 && !x4451.inUse, 'location read');
check(c1300.name === 'c1300x-lab' && c1300.tty === 20 && c1300.speed === '115200' && c1300.inUse, 'speed and in use');
check(line21.ready && !line21.name, 'unnamed ready line');
check(!r4.ready && r4.name === 'R4' && r4.transport === 'telnet', 'telnet-only line is not ready');
print('Terminal server line parsing passed');

const setup = setupCommands(lines);
check(setup.join('\n') === ['line 0/1/22', ' transport input telnet ssh', ' login local', ' no exec', ' stopbits 1',
    ' flowcontrol none', ' exec-timeout 0 0', 'exit'].join('\n'), 'setup only adds ssh to the one line');
check(setupCommands([{...r4, transport: 'all', login: true}]).slice(0, 3).join('|') ===
    'line 0/1/22| transport input all| no exec', 'keeps all and an existing login');
check(setupCommands(lines.filter(line => line.ready)).length === 0, 'ready lines untouched');
check(nameCommands([['0/1/21', 'R5'], ['0/1/22', '']]).join('|') ===
    'line 0/1/21| location R5|exit|line 0/1/22| no location|exit', 'name commands');
for (const bad of ['-R5', 'R5; reload', 'R5\nend', 'x'.repeat(41)])
    rejects(() => nameCommands([['0/1/21', bad]]), `name ${JSON.stringify(bad)}`);
print('Terminal server setup and naming commands passed');

const named = text => classify(text)?.name;
check(named('\r\nc1300x-lab#') === 'c1300x-lab' && named('\r\n\r\nR1>') === 'R1', 'prompts');
check(classify('\r\nR1(config-if)#').note === 'Device is in configuration mode', 'config mode');
check(classify('Password OK\r\n\r\nUser Name:').state === 'login', 'router chatter is not the device');
check(classify('Password OK\r\n') === null, 'chatter alone');
check(classify('\r\nrommon 1 >').state === 'left' && classify('\r\nswitch: ').state === 'left', 'bootloaders left alone');
check(classify('interface Gi0/0\r\n --More-- ').state === 'left', 'pager left alone');
check(classify('% Connection refused by remote host').state === 'busy', 'busy line');
check(classify('\x1b[2J\x1b[H\r\nFTD1> ').name === 'FTD1', 'escapes removed');
check(verdict('').state === 'silent' && verdict('Password OK\r\n').state === 'silent', 'silence');
check(verdict('\x07g').state === 'speed' && verdict('\xff\x80\x00\x00x').state === 'speed', 'wrong speed bytes');
check(!garbled('\r\n\x07') && verdict('\r\n\x07').state === 'output', 'a bell at the right speed');
check(verdict('Booted. Waiting for something to happen').state === 'output', 'readable text without a prompt');
print('Console line identification passed');

const router = {id: '2ca5761a-b01a-446e-bccb-1629b6259b60', name: 'Lab ISR', host: '192.0.2.10', user: 'admin',
    port: '', group: '', favorite: false, device: 'Router', terminalServer: true};
check(lineCommand(router, 20, 'terminal').join(' ') === 'terminal -- /usr/bin/ssh -e none -l admin:20 -- 192.0.2.10',
    'line command');
check(lineCommand({...router, port: '2222'}, 3, 't').includes('2222'), 'router port kept');
rejects(() => lineCommand({...router, terminalServer: undefined}, 20, 't'), 'not a terminal server');
rejects(() => lineCommand(router, 2.5, 't'), 'bad line number');
for (const change of [{device: 'Server'}, {user: ''}, {terminalServer: 'yes'}, {protocol: 'smb', path: '/x/'}])
    rejects(() => validate({...router, ...change}), `terminal server with ${JSON.stringify(change)}`);
check(transfer(exportBook([router]), false, []).added[0].terminalServer === true, 'JSON round trip');
const settings = json => ({get_string: () => json});
const saved = JSON.stringify({[router.id]: [{port: '0/1/18', tty: 20, name: 'c1300x-lab'}, {port: 'x', tty: 1, name: ''},
    {port: '0/1/19', tty: '21', name: ''}]});
check(savedLines(settings(saved), router.id).length === 1, 'saved lines filtered');
check(savedLines(settings('not json'), router.id).length === 0 && savedLines(settings('{}'), 'x').length === 0,
    'bad saved lines ignored');
print('Terminal server model and storage passed');

// A fake line: each answer Quack sends gets the device's next reply.
function device(first, replies) {
    const sent = [];
    const session = {text: first, send(text) {
        sent.push(text);
        this.text += replies.shift() ?? '';
    }, wait: async () => true};
    return {session, sent};
}
const login = {user: 'admin', password: 'p@ss w0rd'};
const failures = [];
const catalyst = device('Password OK\r\n\r\nUser Name:', ['admin\r\nPassword:', '********\r\n\r\nc1300x-lab#', '']);
const ios = device('\r\nUsername: ', ['admin\r\nPassword: ', '\r\n% Login invalid\r\n\r\nUsername: ']);
const passwordOnly = device('\r\nPassword: ', ['\r\nR5>']);
const ftd = device('\r\nUsername: ', ['admin\r\nPassword: ', '\r\nCopyright…\r\n> ']);
const loop = new GLib.MainLoop(null, false);
Promise.all([catalyst, ios, passwordOnly, ftd].map(({session}) => logIn(session, 0, login))).then(all => {
    const [named, refused, r5, noName] = all;
    check(named.state === 'identified' && named.name === 'c1300x-lab', 'C1300 login');
    check(catalyst.sent.join('|') === 'admin\r|p@ss w0rd\r|exit\r', 'answers once each, then exit');
    check(refused.state === 'refused' && ios.sent.length === 2, 'refused login is not retried');
    check(r5.name === 'R5' && passwordOnly.sent[0] === 'p@ss w0rd\r', 'line password only');
    check(noName.state === 'output', 'prompt without a name');
    check(classify('\r\nfirepower login: ').name === 'firepower', 'hostname from a login prompt');
    check(parseLogin('{"user":"cisco","password":"p w"}')?.user === 'cisco', 'saved device login');
    check(parseLogin('{"user":"cisco"}') === null && parseLogin('router pw') === null, 'not a device login');
    print('Device login on request passed');
}).catch(e => failures.push(e)).finally(() => loop.quit());
loop.run();
if (failures.length) throw failures[0];
