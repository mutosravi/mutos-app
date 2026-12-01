// Folder paths pasted from the Mac (public/config.js MUTOS_PATH, 1 Dec 2026, Ravi). Run: node tests/path-paste.test.js
const fs = require('fs'), path = require('path'), vm = require('vm');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const win = { addEventListener() {} }, doc = { addEventListener() {}, querySelector() { return null; }, createElement() { return {}; }, head: { appendChild() {} }, documentElement: { appendChild() {} } };
const src = fs.readFileSync(path.join(__dirname, '../public/config.js'), 'utf8'), part = src.slice(src.indexOf('// A folder path pasted from the Mac'));
vm.runInNewContext(part, { window: win, document: doc, CustomEvent: function () {} });
const P = win.MUTOS_PATH;
const c = t => P.clean(t);
ok(c("'/Volumes/Mutos- M2/Vishesh Haldi & Sangeet/Videos Cine (X2)'").path === 'Vishesh Haldi & Sangeet/Videos Cine (X2)' && c("'/Volumes/Mutos- M2/Vishesh Haldi & Sangeet/Videos Cine (X2)'").volume === 'Mutos- M2', "Ravi's example: quotes and /Volumes/Mutos- M2/ go, the folders and subfolders stay");
ok(c('/Volumes/Mutos\\ M2/Vishesh\\ Haldi\\ \\&\\ Sangeet/Videos\\ Cine\\ \\(X2\\)').path === 'Vishesh Haldi & Sangeet/Videos Cine (X2)', 'dragged into Terminal ("\\ " spaces): same result');
ok(c('"/Volumes/M 5/Sharma/Haldi/"').path === 'Sharma/Haldi', 'double quotes and an ending slash');
ok(c('/Volumes/M 5').path === '' && c('/Volumes/M 5').volume === 'M 5', 'the disk itself = the top of the drive');
ok(!c('Sharma/Haldi/Candid').changed && c('Sharma/Haldi/Candid').path === 'Sharma/Haldi/Candid', 'a typed folder path is never changed');
ok(!c('Sharma/Haldi (Candid)').changed && !c("Rohan's wedding/Haldi").changed, 'brackets and an apostrophe inside a name stay');
const drives = [{ name: 'M 2' }, { name: 'M 5' }, { name: 'M 50' }, { name: 'Red' }];
ok(P.matchDrive('Mutos- M2', drives).name === 'M 2' && P.matchDrive('M5', drives).name === 'M 5' && P.matchDrive("MUTO'S RED", drives).name === 'Red', 'the disk name picks the drive: "Mutos- M2" = M 2, "M5" = M 5 (not M 50), "MUTO\'S RED" = Red');
ok(P.matchDrive('Seagate Backup', drives) === null && P.matchDrive('M', drives) === null, 'no drive picked when nothing (or not exactly one) matches');
ok(P.same('Mutos- M2', 'M 2') && !P.same('Mutos- M2', 'M 5'), 'same / not the same drive');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
