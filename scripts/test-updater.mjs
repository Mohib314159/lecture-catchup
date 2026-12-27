// Tests the Windows updater (windows/updater/catch-up-update.ps1) against made-up releases served from this computer.
// Usage: node scripts/test-updater.mjs   (needs extension/dist; nothing leaves the machine)
// On Windows it runs with Windows PowerShell. On GitHub's Windows machine it also sets updates up for real and waits for
// Edge to close.
// Elsewhere it needs PowerShell 7: PWSH=/path/to/pwsh.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'extension', 'dist');
const script = join(root, 'windows', 'updater', 'catch-up-update.ps1');
const WIN = process.platform === 'win32';
const shell = WIN ? 'powershell.exe' : (process.env.PWSH ?? 'pwsh');
if (!existsSync(join(dist, 'manifest.json'))) { console.error('extension/dist missing: run npm run build'); process.exit(2); }

const work = mkdtempSync(join(tmpdir(), 'catch-up-updater-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash('sha256').update(b).digest('hex');
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ' -- ' + detail : ''}`); };

/** One part that breaks must not hide the others. */
async function part(name, fn) { try { await fn(); } catch (e) { check(name, false, e.stack); } }

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const tree = (dir) => Object.fromEntries(walk(dir).map((f) => [relative(dir, f).split(sep).join('/'), sha(readFileSync(f))]).filter(([n]) => !n.startsWith('update.json')).sort());
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const json = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));

/** A plain zip (stored, not squeezed) from { name: bytes }. */
function zip(files) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name), c = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(c, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x21, 14); dir.writeUInt32LE(c, 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(head, n, data); central.push(dir, n);
    at += 30 + n.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...central, end]);
}

const base = Object.fromEntries(walk(dist).map((f) => [relative(dist, f).split(sep).join('/'), readFileSync(f)]));
/** The real build as another version, with changes: a manifest edit, extra files, files left out. */
function build(version, { manifest = {}, add = {}, drop = [] } = {}) {
  const m = { ...JSON.parse(base['manifest.json']), version, ...manifest };
  const out = { ...base, ...Object.fromEntries(Object.entries(add).map(([k, v]) => [k, Buffer.from(v)])), 'manifest.json': Buffer.from(JSON.stringify(m)) };
  for (const d of drop) delete out[d];
  return out;
}

// ---- the made-up GitHub
let feed = {}, hits = [];
const server = http.createServer((q, r) => { const n = q.url.slice(1); hits.push(n); const b = feed[n]; r.writeHead(b ? 200 : 404); r.end(b); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const FEED = `http://127.0.0.1:${server.address().port}`;
const updater = readFileSync(script);
function publish(version, files, over = {}) {
  const z = zip(files), file = `catch-up-${version}.zip`;
  feed = { [file]: z, 'catch-up-update.ps1': updater, 'latest.json': Buffer.from(JSON.stringify({ version, file, sha256: sha(z), size: z.length, updaterSha256: sha(updater), ...over })) };
  hits = [];
}

// ---- one student's laptop at a time
let n = 0, install, data;
function laptop(version = '0.13.3') {
  n++;
  install = join(work, `laptop ${n}`, 'lecture-catchup', 'extension', 'dist');
  data = join(work, `laptop ${n}`, 'Catch-up updater');
  mkdirSync(install, { recursive: true }); mkdirSync(data);
  for (const [f, b] of Object.entries(build(version))) { mkdirSync(dirname(join(install, f)), { recursive: true }); writeFileSync(join(install, f), b); }
  writeFileSync(join(data, 'config.json'), JSON.stringify({ installDir: install }));
  cpSync(script, join(data, 'catch-up-update.ps1'));
  return tree(install);
}
// Started from PowerShell 7 (as GitHub does), Windows PowerShell would look for its commands in the wrong place.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
const start = (...args) => {
  const p = spawn(shell, ['-NoProfile', ...(WIN ? ['-ExecutionPolicy', 'Bypass'] : []), '-File', script, '-Console', '-DataDir', data, '-Feed', FEED, ...args], { windowsHide: true, env });
  p.out = '';
  p.stdout.on('data', (d) => (p.out += d)); p.stderr.on('data', (d) => (p.out += d));
  p.done = new Promise((r) => p.on('close', (code) => r({ code, out: p.out.trim() })));
  return p;
};
const run = (...args) => start('-Browsers', 'no-such-browser', ...args).done;
const status = () => json(join(install, 'update.json'));
const version = () => json(join(install, 'manifest.json')).version;

/** A release that must be turned away: nothing changes, the reason is said, Catch-up is told, and -Auto leaves it alone. */
async function refuses(name, files, over, says) {
  const before = laptop();
  publish('0.14.0', files, over);
  const r = await run();
  check(name, r.code === 1 && says.test(r.out) && same(tree(install), before) && status().failed?.version === '0.14.0', `${r.code} ${r.out}`);
  return before;
}

try {
  await part('up to date', async () => {
    const before = laptop('0.14.0');
    publish('0.14.0', build('0.14.0'));
    const r = await run();
    check('nothing to do on the newest version', r.code === 0 && same(tree(install), before) && !!status().checkedAt && !hits.some((h) => h.endsWith('.zip')), r.out);
    publish('0.13.9', build('0.13.9'));
    const d = await run();
    check('never goes back to an older version', d.code === 0 && version() === '0.14.0', d.out);
  });
  await part('a normal update', async () => {
    laptop();
    const folder = statSync(install);
    const files = build('0.14.0', { add: { 'app/assets/new-page.js': 'new' }, drop: ['LICENSES/' + (Object.keys(base).find((f) => f.startsWith('LICENSES/')) ?? '').slice(9)] });
    publish('0.14.0', files);
    const r = await run('-Auto');
    const want = Object.fromEntries(Object.entries(files).filter(([k]) => k !== 'update.json').map(([k, v]) => [k, sha(v)]).sort());
    check('installs a new version: files added, changed and removed', r.code === 0 && same(tree(install), want), `${r.code} ${r.out}`);
    check('in the same folder, which is what keeps the data', statSync(install).ino === folder.ino && statSync(install).birthtimeMs === folder.birthtimeMs);
    check('Catch-up is told all is well', status().failed === null && status().ready === null && !!status().checkedAt);
    check('the version before is kept', json(join(data, 'previous', 'manifest.json')).version === '0.13.3' && !existsSync(join(data, 'installing.json')) && !existsSync(join(data, 'staged')));
  });
  // releases that are not right
  const before = await refuses('a download that does not match', build('0.14.0'), { sha256: 'a'.repeat(64) }, /does not match/);
  hits = [];
  const again = await run('-Auto');
  check('after a failure the hourly check leaves that version alone', again.code === 1 && !hits.some((h) => h.endsWith('.zip')) && status().failed?.version === '0.14.0', again.out);
  publish('0.14.1', build('0.14.1'));
  const next = await run('-Auto');
  check('and takes the next one', next.code === 0 && version() === '0.14.1' && status().failed === null && !same(tree(install), before), next.out);
  await refuses('a missing file', build('0.14.0', { drop: ['background/service-worker.js'] }), {}, /missing a file/);
  await refuses('a page whose script is missing', build('0.14.0', { drop: [Object.keys(base).find((f) => /^app\/assets\/index-.*\.js$/.test(f))] }), {}, /missing a file/);
  await refuses('a wrong version inside', build('0.15.0'), {}, /says it is version 0\.15\.0/);
  await refuses('another identity, which would lose the data', build('0.14.0', { manifest: { key: 'AAAA' } }), {}, /different extension/);
  await refuses('something that is not Catch-up', build('0.14.0', { manifest: { name: 'Other' } }), {}, /not Catch-up/);
  await refuses('a file that would land outside the folder', { ...build('0.14.0'), '../../outside.txt': Buffer.from('x') }, {}, /should not/);
  check('and it did not land there', !walk(join(work, `laptop ${n}`)).some((f) => f.endsWith('outside.txt')));
  await part('a release page that is not described right', async () => {
    const b = laptop();
    for (const over of [{ file: '../x.zip' }, { version: '1.0' }, { sha256: 'no' }]) {
      publish('0.14.0', build('0.14.0'), over);
      const r = await run();
      check(`an odd release: ${JSON.stringify(over)}`, r.code === 1 && same(tree(install), b), r.out);
    }
  });
  await part('more access than before', async () => {
    const b = laptop();
    publish('0.14.0', build('0.14.0', { manifest: { permissions: [...JSON.parse(base['manifest.json']).permissions, 'downloads'] } }));
    const r = await run('-Auto');
    check('new access waits for a yes', r.code === 2 && same(tree(install), b) && status().ready === '0.14.0' && [].concat(status().asks).includes('downloads'), `${r.code} ${JSON.stringify(status())} ${r.out}`);
    const y = await run('-Yes');
    check('and goes in after one', y.code === 0 && version() === '0.14.0' && status().asks === null, y.out);
  });
  await part('installing by itself is optional', async () => {
    const b = laptop();
    writeFileSync(join(data, 'config.json'), JSON.stringify({ installDir: install, whenClosed: false }));
    publish('0.14.0', build('0.14.0'));
    const a = await run('-Auto');
    check('unticked: the hourly check only gets it ready, even with the browser closed', a.code === 2 && same(tree(install), b) && status().ready === '0.14.0', `${a.code} ${a.out}`);
    hits = [];
    const m = await run();
    check('and Update Catch-up puts it in without another download', m.code === 0 && version() === '0.14.0' && !hits.some((h) => h.endsWith('.zip')), m.out);
    check('the choice is kept', json(join(data, 'config.json')).whenClosed === false);
  });
  await part('no internet', async () => {
    const b = laptop();
    server.closeAllConnections?.(); feed = {};
    const a = await run('-Auto'), m = await run();
    check('no answer from GitHub: the hourly check stays quiet, asking says so', a.code === 0 && m.code === 1 && /could not be asked/.test(m.out) && same(tree(install), b), `${a.code} ${m.code} ${m.out}`);
  });
  await part('it goes wrong half-way: one file cannot be replaced', async () => {
    const b = laptop();
    publish('0.14.0', build('0.14.0', { add: { 'popup/popup.js': '// new', 'zz/last.js': 'new' } }));
    let holder;
    if (WIN) {
      holder = spawn(shell, ['-NoProfile', '-Command', `$f=[IO.File]::Open('${join(install, 'popup', 'popup.js')}','Open','Read','Read'); 'held'; Start-Sleep 60`]);
      await new Promise((r) => holder.stdout.once('data', r));
    } else {
      // No file locks here: a folder where the new file has to go does the same.
      mkdirSync(join(install, 'zz', 'last.js'), { recursive: true });
    }
    const r = await run();
    holder?.kill();
    check('a file that cannot be replaced: everything is put back', r.code === 1 && same(tree(install), b) && version() === '0.13.3' && /still have version 0\.13\.3/.test(r.out) && !existsSync(join(data, 'installing.json')), `${r.code} ${version()} ${r.out}`);
    check('and Catch-up is told', status().failed?.version === '0.14.0' && status().failed.message.length > 10);
  });
  await part('the laptop went off in the middle of an update', async () => {
    const b = laptop();
    cpSync(install, join(data, 'previous'), { recursive: true });
    writeFileSync(join(data, 'installing.json'), JSON.stringify({ from: '0.13.3', to: '0.14.0' }));
    rmSync(join(install, 'background'), { recursive: true });
    writeFileSync(join(install, 'app', 'half.js'), 'half');
    publish('0.13.3', build('0.13.3'));
    const r = await run('-Auto');
    check('an update that was cut off is undone first', r.code === 0 && same(tree(install), b) && !existsSync(join(data, 'installing.json')), r.out);
  });
  await part('the updater itself', async () => {
    laptop('0.14.0');
    publish('0.14.0', build('0.14.0'));
    const better = Buffer.concat([updater, Buffer.from('\n# newer\n')]);
    feed['catch-up-update.ps1'] = Buffer.from('throw "damaged');
    feed['latest.json'] = Buffer.from(JSON.stringify({ ...JSON.parse(feed['latest.json']), updaterSha256: sha(better) }));
    const bad = await run();
    check('a damaged updater is not used', bad.code === 1 && sha(readFileSync(join(data, 'catch-up-update.ps1'))) === sha(updater), bad.out);
    feed['catch-up-update.ps1'] = better;
    const good = await run();
    check('a newer updater replaces the old one', good.code === 0 && sha(readFileSync(join(data, 'catch-up-update.ps1'))) === sha(better), good.out);
  });
  // This part adds and removes the real shortcuts and closes every Edge window, so it only runs on GitHub's machine.
  if (WIN && process.env.CI) await onWindows();
  else console.log("SKIP  setting up, shortcuts, the hourly task and waiting for Edge (only on GitHub's Windows machine)");
} finally {
  server.close();
  try { rmSync(work, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows is still letting go of a file */ }
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);

async function ps(command) {
  const p = spawn(shell, ['-NoProfile', '-Command', command], { windowsHide: true, env });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  await new Promise((r) => p.on('close', r));
  return out.trim();
}
/** Double-click a shortcut. Windows then starts it with nothing attached: a console given an empty input closes at once. */
function openShortcut(path) {
  return ps(`Start-Process -FilePath '${path}'`);
}
/** The updater's own processes, not the ones asking. */
function updaters() {
  return ps("(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -match '^(powershell|conhost)' -and $_.CommandLine -like '*-File*catch-up-update.ps1*' } | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }) -join '; '");
}
/** Press a button in the updater's window, with the message Windows sends for a click. Says what it found. */
function pressIn(button) {
  return ps(`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; Add-Type -Namespace Lc -Name User -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'; $E=[Windows.Automation.AutomationElement]; $w=$E::RootElement.FindFirst('Children', (New-Object Windows.Automation.PropertyCondition($E::NameProperty, 'Update Catch-up'))); if (-not $w) { 'no window' } else { $b=$w.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -eq "${button}" } | Select-Object -First 1; if (-not $b) { 'no such button' } else { [void][Lc.User]::SendMessage([IntPtr]$b.Current.NativeWindowHandle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero); 'pressed' } }`);
}
/** A window left open by a failed step must not fail the steps after it. */
function endUpdaters() {
  return ps("Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -eq 'powershell.exe' -and $_.CommandLine -like '*-File*catch-up-update.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }");
}
function textIn() {
  return ps("Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $E=[Windows.Automation.AutomationElement]; $w=$E::RootElement.FindFirst('Children', (New-Object Windows.Automation.PropertyCondition($E::NameProperty, 'Update Catch-up'))); if ($w) { ($w.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }) -join ' | ' }");
}
/** A picture of the screen, for a person to look at afterwards. */
async function picture(name) {
  if (!process.env.SHOT_DIR) return;
  mkdirSync(process.env.SHOT_DIR, { recursive: true });
  await ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $r.Width,$r.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${join(process.env.SHOT_DIR, name)}')`);
}
async function until(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch {} await sleep(500); } return false; }

async function onWindows() {
  // The shortcuts and the task start the updater the way a student's laptop does, so it has to be in its usual place.
  const usual = join(process.env.LOCALAPPDATA, 'Catch-up updater');
  const places = async () => (await ps("$s=[Environment]::GetFolderPath('Startup'); $d=[Environment]::GetFolderPath('DesktopDirectory'); $m=[Environment]::GetFolderPath('Programs'); @(\"$s\\Catch-up updates.lnk\",\"$d\\Update Catch-up.lnk\",\"$m\\Update Catch-up.lnk\") | ForEach-Object { \"$_|$(Test-Path -LiteralPath $_)\" }")).split(/\r?\n/).map((l) => l.trim().split('|')[1]);
  await part('set up once, the way the student does', async () => {
    laptop();
    data = usual;
    publish('0.14.0', build('0.14.0'));
    const r = await start('-Setup', '-InstallDir', install, '-Browsers', 'no-such-browser').done;
    check('setting up updates straight away', r.code === 0 && version() === '0.14.0', `${r.code} ${r.out}`);
    check('the shortcuts are there', (await places()).every((x) => x === 'True'), (await places()).join());
    const task = await ps("$t=Get-ScheduledTask -TaskName 'Catch-up updates'; \"$($t.State) $($t.Triggers[0].Repetition.Interval) $($t.Principal.RunLevel)\"");
    check('the hourly check is on, without administrator rights', /^Ready PT1H Limited$/.test(task), task);
    const args = await ps("(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Update Catch-up.lnk')).Arguments");
    check('the shortcut starts the copy that stays', args.includes(join(data, 'catch-up-update.ps1')), args);
    // The real line Windows runs, hidden window and all. It asks the real GitHub, so only the attempt is checked.
    const log = join(data, 'updates.log'), size = statSync(log).size;
    await ps("Start-ScheduledTask -TaskName 'Catch-up updates'");
    check('Windows can run the hourly check', await until(() => statSync(log).size > size, 60_000), await ps("(Get-ScheduledTaskInfo -TaskName 'Catch-up updates').LastTaskResult"));
    await until(async () => (await ps("(Get-ScheduledTask -TaskName 'Catch-up updates').State")) === 'Ready', 60_000);
    const gone = await run('-Remove');
    check('turning updates off takes all of it away and leaves Catch-up', gone.code === 0 && (await places()).every((x) => x === 'False') && !existsSync(data) && existsSync(join(install, 'manifest.json')) && !existsSync(join(install, 'update.json')) && (await ps("@(Get-ScheduledTask -TaskName 'Catch-up updates' -ErrorAction SilentlyContinue).Count")) === '0', gone.out);
  });
  await part('the double-click', async () => {
    // Exactly what a student does: the .cmd file, with the folder it finds by itself. It asks the real GitHub.
    const mine = tree(dist);
    spawn('cmd.exe', ['/c', join(root, 'windows', 'Set up updates.cmd')], { windowsHide: true, env });
    const title = () => ps("(Get-Process powershell -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq 'Update Catch-up' } | Measure-Object).Count");
    check('double-clicking "Set up updates" finds the folder and shows a window', (await until(async () => existsSync(join(usual, 'config.json')) && (await title()) === '1', 60_000)) && json(join(usual, 'config.json')).installDir.toLowerCase().endsWith('extension\\dist'), existsSync(join(usual, 'updates.log')) ? readFileSync(join(usual, 'updates.log'), 'utf8') : 'no log');
    check('and turns on the hourly check', await until(async () => (await ps("@(Get-ScheduledTask -TaskName 'Catch-up updates' -ErrorAction SilentlyContinue).Count")) === '1' && (await places()).every((x) => x === 'True'), 30_000), readFileSync(join(usual, 'updates.log'), 'utf8'));
    await sleep(8000);
    console.log(readFileSync(join(usual, 'updates.log'), 'utf8').trim().replace(/^/gm, '      '));
    await ps("Get-Process powershell | Where-Object { $_.MainWindowTitle -eq 'Update Catch-up' } | ForEach-Object { [void]$_.CloseMainWindow() }");
    check('the window closes when asked', await until(async () => (await title()) === '0', 20_000));
    await openShortcut(join(await ps("[Environment]::GetFolderPath('DesktopDirectory')"), 'Update Catch-up.lnk'));
    check('"Update Catch-up" on the desktop opens the window', await until(async () => /newest version/.test(await textIn()), 60_000), `${await textIn()} running: ${await updaters()}`);
    const closed = await pressIn('Close');
    check('and its Close button closes it', await until(async () => (await textIn()) === '' && (await updaters()) === '', 20_000), `${closed}: ${await textIn()} running: ${await updaters()}`);
    await endUpdaters();
    data = usual; install = dist;
    const gone = await run('-Remove');
    check('and it can be taken away again', gone.code === 0 && !existsSync(usual), gone.out);
    writeFileSync(join(dist, 'update.json'), 'null\n');
    check('the build is as it was', same(tree(dist), mine));
  });
  await part('Edge is open: nothing is touched until it closes, then it goes in by itself', async () => {
    const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
    if (!edge) return check('Microsoft Edge is here to test with', false);
    const b = laptop();
    publish('0.14.0', build('0.14.0'));
    const p = spawn(edge, [`--user-data-dir=${join(work, 'edge')}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { detached: false });
    const windows = () => ps('@(Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero }).Count');
    const shown = await until(async () => Number(await windows()) > 0, 40_000);
    check('an Edge window counts as open', shown, await windows());
    { // the way it is meant to be used: Catch-up goes off and on, the browser stays
      const before = await windows();
      const lnk = join(work, 'Update Catch-up.lnk');
      await ps(`$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}'); $s.TargetPath=(Join-Path $env:SystemRoot 'System32\\conhost.exe'); $s.Arguments='--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${script}" -DataDir "${data}" -Feed ${FEED} -Browsers msedge'; $s.Save()`);
      await openShortcut(lnk);
      check('with Edge open it says how, and changes nothing yet', (await until(async () => /turn Catch-up off with its switch/.test(await textIn()), 60_000)) && same(tree(install), b), `${await textIn()} log: ${existsSync(join(data, 'updates.log')) ? readFileSync(join(data, 'updates.log'), 'utf8') : 'none'} running: ${await updaters()}`);
      await picture('updater-steps.png');
      const pressed = await pressIn("It's off, install");
      check('one press puts it in with Edge still open', (await until(() => version() === '0.14.0' && status().ready === null, 40_000)) && p.exitCode === null && (await windows()) === before, `${pressed}: ${version()} ${p.exitCode} ${await windows()}/${before} ${await textIn()}`);
      check('then it says to turn Catch-up on again', await until(async () => /turn Catch-up on again/.test(await textIn()), 10_000), await textIn());
      await picture('updater-done.png');
      await pressIn('Close');
      check('and closes', await until(async () => (await textIn()) === '' && (await updaters()) === '', 20_000), await updaters());
      await endUpdaters();
    }
    const b2 = laptop();
    publish('0.14.0', build('0.14.0'));
    const auto = start('-Auto', '-WatchMinutes', '3', '-Browsers', 'msedge');
    check('with Edge open the new version only waits', (await until(() => status().ready === '0.14.0', 60_000)) && (await sleep(5000), same(tree(install), b2)) && auto.exitCode === null, auto.out);
    await ps('Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | ForEach-Object { [void]$_.CloseMainWindow() }');
    const r = await Promise.race([auto.done, sleep(90_000).then(() => ({ code: 'still waiting', out: auto.out }))]);
    check('and goes in once Edge is closed', r.code === 0 && version() === '0.14.0' && status().ready === null, `${r.code} ${r.out} windows left: ${await windows()}`);
    auto.kill(); p.kill();
    await ps('Get-Process msedge -ErrorAction SilentlyContinue | Stop-Process -Force');
    await sleep(1500);
  });
}
