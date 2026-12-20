// SPDX-License-Identifier: GPL-3.0-or-later
import GLib from 'gi://GLib';
import {importBook, exportCsv} from '../prefs/csv.js';
function check(ok) { if (!ok) throw Error('CSV check failed'); }
const file = name => new TextDecoder().decode(GLib.file_get_contents(name)[1]);
const demo = importBook(file('Quack-Test.csv'), []);
check(demo.added.length === 5 && !demo.errors.length && demo.added[1].showProjectLink);
check(demo.added[2].sftp === false && demo.added[0].sftp === undefined);
check(importBook(exportCsv(demo.added), []).added[2].sftp === false);
check(demo.added[1].terminalServer === true && importBook(exportCsv(demo.added), []).added[1].terminalServer === true);
check(importBook('Name,Host,SFTP\nA,a.invalid,Yes', []).added[0].sftp === undefined);
check(exportCsv([]).trim() === file('Quack-Template.csv').trim());
check(importBook(exportCsv(demo.added), demo.added).skipped === 5);
const partial = importBook('Host;Name;Port\r\na;Lab;22\r\nb;lab;\r\nc;X;65536\r\nd;"bad;22\r\ne;OK;', []);
check(partial.added.length === 2 && partial.skipped === 1 && partial.errors.length === 2);
check(partial.errors[0].startsWith('Line 4:') && partial.errors[1].startsWith('Line 5:'));
const p = {...demo.added[0], name:'=SUM(1,2)', group:'A "quoted", café', auth:'certificate',
    identity:'/tmp/demo', certificate:'/tmp/demo-cert.pub', password:'secret', showProjectLink:undefined};
const csv = exportCsv([p]);
check(!csv.includes('secret') && csv.includes("'=SUM"));
const restored = importBook(csv, []).added[0];
check(restored.group === p.group && restored.name === p.name && restored.certificate === p.certificate);
check(restored.showProjectLink === undefined);
check(importBook(JSON.stringify({format:'afterhours-1',profiles:[p]}), []).added.length === 1);
check(importBook('Name,Host\nTest,example.invalid', []).added.length === 1);
print('CSV templates, validation, duplicates, spreadsheet escaping and backup detection passed');
check(importBook('Name,Host,Device\nAP,ap.invalid,WiFi', []).added[0].device === 'Wi-Fi');
const mixed = importBook('Name,Host,Port,Device\nPreview,a,,Server\nBad,b,70000,Server\nMissing,,,Router\nUnknown,c,,Toaster\nlab router,d,,Router', demo.added);
check(mixed.added.length === 1 && mixed.skipped === 1 && mixed.errors.length === 3);
check(mixed.errors[0].includes('65535') && mixed.errors[1].includes('hostname') && mixed.errors[2].includes('Toaster'));
