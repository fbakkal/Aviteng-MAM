// Playout MAM uçtan uca test — gerçek ffmpeg klipleriyle.
//
// Kullanım:  node tests/e2e.js [proje-kökü]      (varsayılan: deponun kökü)
// Gerekenler: ffmpeg/ffprobe PATH'te, server/node_modules kurulu (npm ci).
//
// Test klipleri (H.264 MP4, kısa MOV, MPEG-2 MXF, PNG, boş dosya) her çalıştırmada
// geçici bir klasörde ffmpeg ile üretilir; depoya medya dosyası konmaz.
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const MEDIA = fs.mkdtempSync(path.join(os.tmpdir(), 'mam-media-'));
function makeMedia() {
  const ff = (args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
  for (const d of ['PROGRAM', 'JENERIK', 'REKLAM']) fs.mkdirSync(path.join(MEDIA, 'main', d), { recursive: true });
  const m = (p) => path.join(MEDIA, 'main', p);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=1000', '-t', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', m('PROGRAM/Haber_Bulteni.mp4')]);
  ff(['-f', 'lavfi', '-i', 'smptebars=size=1280x720:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', m('JENERIK/Kisa_Jenerik.mov')]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '6', '-c:v', 'mpeg2video', '-b:v', '8M', '-c:a', 'pcm_s16le', '-f', 'mxf', m('REKLAM/Reklam_01.mxf')]);
  ff(['-f', 'lavfi', '-i', 'color=c=blue:size=640x360', '-frames:v', '1', m('REKLAM/logo.png')]);
  fs.writeFileSync(m('PROGRAM/bos_dosya.mp4'), '');
}
makeMedia();
const PORT = 4100 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const WS = require(path.join(ROOT, 'server/node_modules/ws'));

let pass = 0, fail = 0;
const results = [];
function check(name, cond, extra) {
  if (cond) pass++; else fail++;
  results.push(`${cond ? 'GEÇTİ ' : 'KALDI '} ${name}${extra ? '  -> ' + extra : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function treeHash(dir) {
  return execSync(`cd "${dir}" && find . -type f -exec md5sum {} + | sort | md5sum`).toString().trim();
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mam-e2e-'));
const localPath = path.join(work, 'local');
const cachePath = path.join(work, 'cache');
fs.writeFileSync(path.join(work, 'config.json'), JSON.stringify({
  server: { port: PORT, host: '127.0.0.1', name: 'TEST' },
  storage: { mainPath: path.join(MEDIA, 'main'), localPath, cachePath },
  logging: { toFile: true, dir: path.join(work, 'logs') }
}));

let proc = null;
function startServer() {
  proc = spawn(process.execPath, [path.join(ROOT, 'server/src/server.js')], {
    cwd: work, env: { ...process.env, CONFIG_PATH: path.join(work, 'config.json') }, stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.stdout.on('data', () => {});
  proc.stderr.on('data', (d) => process.stderr.write('[srv] ' + d));
}
async function stopServer() {
  const p = proc; proc = null;
  await new Promise((r) => { p.on('exit', r); p.kill('SIGTERM'); });
}
async function waitHealth() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return r.json(); } catch (e) { /* sunucu henüz açılmadı, tekrar dene */ }
    await sleep(100);
  }
  throw new Error('sunucu açılmadı');
}

let token = '';
const api = (p, opts = {}) => fetch(BASE + p, { ...opts, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...(opts.headers || {}) } });
const json = async (p, opts) => (await api(p, opts)).json();

function wsSession() {
  const ws = new WS(`ws://127.0.0.1:${PORT}/ws?token=${token}`);
  const notices = [];
  let lastState = null;
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'STATE') lastState = m.state;
    if (m.type === 'NOTICE') notices.push(m);
  });
  return new Promise((res, rej) => {
    ws.on('open', () => res({ ws, notices, state: () => lastState, send: (o) => ws.send(JSON.stringify(o)) }));
    ws.on('error', rej);
  });
}

async function waitFor(fn, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(200); }
  return null;
}

(async () => {
  const mainHashBefore = treeHash(path.join(MEDIA, 'main'));
  startServer();
  const h = await waitHealth();
  check('health ucu', h.ok === true, `v${h.version}`);

  const login = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) })).json();
  token = login.token;
  check('admin girişi', login.ok);

  const bad = await fetch(BASE + '/api/v1/assets');
  check('kimliksiz istek 401', bad.status === 401);

  // Süreler worker tarafından dolmalı
  const all = await waitFor(async () => {
    const d = await json('/api/v1/assets?source=main');
    const v = d.items.filter((a) => /\.(mp4|mov|mxf)$/.test(a.name) && a.name !== 'bos_dosya.mp4');
    return v.every((a) => a.duration > 0) ? d.items : null;
  });
  check('ana depo: tüm video süreleri dolu', !!all, all ? all.map((a) => `${a.name}=${a.duration}`).join(', ') : '');
  const items = all || (await json('/api/v1/assets?source=main')).items;
  const byName = (n) => items.find((a) => a.name === n);
  check('ana depo: 5 öğe', items.length === 5, String(items.length));
  check('relPath ayırıcısı "/"', items.every((a) => !a.relPath.includes('\\')));

  for (const n of ['Haber_Bulteni.mp4', 'Kisa_Jenerik.mov', 'Reklam_01.mxf', 'logo.png']) {
    const r = await api(`/api/thumb/${byName(n).id}`);
    const b = Buffer.from(await r.arrayBuffer());
    check(`thumbnail: ${n}`, r.status === 200 && b[0] === 0xff && b[1] === 0xd8, `HTTP ${r.status}`);
  }
  const rb = await api(`/api/thumb/${byName('bos_dosya.mp4').id}`);
  check('thumbnail: boş dosya 404', rb.status === 404);

  // Talep üzerine üretim: önbelleği sil, aynı thumbnail'e 20 eşzamanlı istek
  const thumbDir = path.join(cachePath, 'thumbs');
  for (const f of fs.readdirSync(thumbDir)) fs.unlinkSync(path.join(thumbDir, f));
  const kj = byName('Kisa_Jenerik.mov');
  const many = await Promise.all(Array.from({ length: 20 }, () => api(`/api/thumb/${kj.id}`).then(async (x) => ({ s: x.status, n: (await x.arrayBuffer()).byteLength }))));
  check('talep üzerine: 20 eşzamanlı istek 200', many.every((x) => x.s === 200 && x.n > 1000), many.map((x) => x.s).join(','));
  const left = fs.readdirSync(thumbDir);
  check('talep üzerine: tek dosya, geçici dosya kalmadı', left.length === 1 && left[0].endsWith('.jpg') && !left[0].includes('.tmp'), left.join(','));
  const st = await json('/api/v1/health');
  check('talep üzerine iş ilerleme çubuğu bırakmadı', !st.worker.progress, JSON.stringify(st.worker.progress));

  const pr = await json(`/api/v1/assets/${byName('Reklam_01.mxf').id}/probe`);
  check('probe: MXF 1920x1080 mpeg2', pr.ok && pr.info.video.width === 1920 && pr.info.video.codec === 'mpeg2video');

  const hb = byName('Haber_Bulteni.mp4');
  const size = fs.statSync(path.join(MEDIA, 'main/PROGRAM/Haber_Bulteni.mp4')).size;
  let r = await api(`/api/media/${hb.id}`, { headers: { range: 'bytes=0-99' } });
  check('media: aralık 0-99', r.status === 206 && (await r.arrayBuffer()).byteLength === 100);
  r = await api(`/api/media/${hb.id}`, { headers: { range: 'bytes=-500' } });
  const cr = r.headers.get('content-range');
  check('media: sonek aralık bytes=-500', r.status === 206 && cr === `bytes ${size - 500}-${size - 1}/${size}`, cr);
  r = await api(`/api/media/${hb.id}`, { headers: { range: `bytes=${size + 10}-` } });
  check('media: geçersiz aralık 416', r.status === 416);

  // Metadata (REST)
  let m = await json(`/api/v1/assets/${hb.id}/meta`, { method: 'PUT', body: JSON.stringify({ genre: 'haber', tags: ['a', 'b'], hacker: 1 }) });
  check('REST metadata', m.ok && m.meta.genre === 'haber' && !('hacker' in m.meta));

  // Aktarım
  const tr = await json(`/api/v1/assets/${hb.id}/transfer`, { method: 'POST' });
  check('aktarım başladı', tr.ok);
  const localHb = await waitFor(async () => {
    const d = await json('/api/v1/assets?source=local');
    return d.items.find((a) => a.name === 'Haber_Bulteni.mp4' && a.transferStatus === 'done');
  });
  check('aktarım tamamlandı', !!localHb);
  check('local kimlik relPath md5', localHb && /^local-[0-9a-f]{12}$/.test(localHb.id));
  check('local ve main aynı metadata', localHb && localHb.meta && localHb.meta.genre === 'haber');

  // WS: subclip + metadata beyaz liste + yetki
  const s = await wsSession();
  await sleep(400);
  s.send({ type: 'MAM_CREATE_SUBCLIP', parentId: localHb.id, inSec: 2, outSec: 6, name: 'Test_Sub' });
  const sub = await waitFor(async () => {
    const d = await json('/api/v1/assets?source=local');
    return d.items.find((a) => a.isSubclip && a.name === 'Test_Sub');
  }, 5000);
  check('subclip oluştu', !!sub && sub.duration === 4);
  if (sub) {
    const t = await api(`/api/thumb/${sub.id}`);
    check('subclip thumbnail', t.status === 200);
  }
  s.send({ type: 'MAM_SET_META', relPath: hb.relPath, patch: { title: 'WS Başlık', zararli: 'x' } });
  s.send({ type: 'MAM_SET_META', relPath: 'YOK/olmayan.mp4', patch: { title: 'hayalet' } });
  await sleep(600);
  m = (await json(`/api/v1/assets/${hb.id}`)).asset.meta;
  check('WS metadata yazıldı', m.title === 'WS Başlık');
  check('WS metadata beyaz liste', !('zararli' in m));
  const metaFile = JSON.parse(fs.readFileSync(path.join(cachePath, 'mam-metadata.json'), 'utf8'));
  check('WS metadata: olmayan relPath reddedildi', !('YOK/olmayan.mp4' in metaFile));

  // Son admin rolü düşürülemez
  s.send({ type: 'UPDATE_USER', user: { id: 'u-admin', role: 'operator' } });
  await sleep(500);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, 'config.json'), 'utf8'));
  check('son admin operatöre düşürülemez', cfg.auth.users.find((u) => u.id === 'u-admin').role === 'admin');
  check('config.json 0600', (fs.statSync(path.join(work, 'config.json')).mode & 0o777) === 0o600);
  s.ws.close();

  // API anahtarı silme yapamaz
  // (anahtar yok — kapsam API.md; burada atlanır)

  // Yeniden başlat: subclip ve metadata kalıcı mı?
  await stopServer();
  startServer();
  await waitHealth();
  const login2 = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) })).json();
  token = login2.token;
  const after = await json('/api/v1/assets?source=local');
  check('yeniden başlatma: subclip korundu', after.items.some((a) => a.isSubclip && a.name === 'Test_Sub'));
  check('yeniden başlatma: local kimlik aynı', after.items.some((a) => a.id === (localHb && localHb.id)));
  check('yeniden başlatma: local süre korundu', (after.items.find((a) => a.id === (localHb && localHb.id)) || {}).duration === 12);

  // Silme
  const s2 = await wsSession();
  await sleep(300);
  s2.send({ type: 'DELETE_LOCAL_ASSET', id: localHb.id });
  await sleep(800);
  const afterDel = await json('/api/v1/assets?source=local');
  check('local silme: kayıt ve subclip gitti', afterDel.items.length === 0, String(afterDel.items.length));
  check('local silme: dosya silindi', !fs.existsSync(path.join(localPath, 'PROGRAM/Haber_Bulteni.mp4')));
  s2.ws.close();

  await stopServer();
  check('ana depoya hiç yazılmadı', treeHash(path.join(MEDIA, 'main')) === mainHashBefore);

  const log = fs.readdirSync(path.join(work, 'logs')).map((f) => fs.readFileSync(path.join(work, 'logs', f), 'utf8')).join('');
  const errs = log.split('\n').filter((l) => /\[ERROR\]/.test(l));
  check('log\'da ERROR yok', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log(results.join('\n'));
  console.log(`\nToplam: ${pass} geçti, ${fail} kaldı`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error('TEST HATASI:', e); console.log(results.join('\n')); if (proc) await stopServer(); process.exit(2); });
