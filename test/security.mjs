import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(join(tmpdir(), 'banpani-security-'));
const dbPath = join(dir, 'test.db');
const credential = randomBytes(32).toString('hex');
const adminKey = randomBytes(32).toString('hex');
const digest = createHash('sha256').update(credential).digest('hex');
const noExternalFeeds = 'data:text/javascript,globalThis.fetch=async()=>{throw new Error("External feeds disabled in test")};';
const env = {
  ...process.env,
  PORT: '0',
  BANPANI_HOST: '127.0.0.1',
  BANPANI_DB: dbPath,
  BANPANI_UPLOADS: join(dir, 'uploads'),
  BANPANI_TRUST_PROXY: '0',
  BANPANI_RESPONDER_TOKENS: JSON.stringify({ 'verified-test-volunteer': digest }),
};

function start(key) {
  const child = spawn(process.execPath,
    ['--experimental-sqlite', '--import', noExternalFeeds, 'server/server.js'],
    { env: { ...env, BANPANI_ADMIN_KEY: key } });
  child.stderr.setEncoding('utf8');
  child.stdout.setEncoding('utf8');
  return child;
}

let app;
try {
  for (const key of ['', 'change-me-in-production']) {
    const processWithoutKey = start(key);
    let stderr = '';
    processWithoutKey.stderr.on('data', data => { stderr += data; });
    const [exitCode] = await once(processWithoutKey, 'close');
    assert.notEqual(exitCode, 0);
    assert.match(stderr, /BANPANI_ADMIN_KEY must be/);
  }

  const seed = start(adminKey);
  let port;
  try {
    for await (const chunk of seed.stdout) {
      const match = chunk.match(/Banpani running -> http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) { port = match[1]; break; }
    }
    assert.ok(port, 'server must start with a valid key');
  } finally {
    const stopped = once(seed, 'close');
    seed.kill();
    await stopped;
  }
  const db = new DatabaseSync(dbPath);
  try {
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 31 * 86400e3).toISOString();
    const report = db.prepare("INSERT INTO reports(created_at,place,lat,lng,contact,event_id) VALUES(?, 'Synthetic', 26, 92, ?, ?)");
    const archived = db.prepare("INSERT INTO events(created_at,slug,title,status,archived_at) VALUES(?, 'archived-test', 'Archived test', 'archived', ?)")
      .run(old, old).lastInsertRowid;
    report.run(now, '9800000021', 1);
    report.run(old, '9800000022', archived);
    db.prepare("INSERT INTO offers(created_at,updated_at,event_id,lat,lng,kind,contact) VALUES(?,?,1,26,92,'water','9800000023')")
      .run(now, now);
    db.prepare("INSERT INTO ngos(created_at,name,contact) VALUES(?,'Synthetic NGO','9800000024')").run(now);
    db.prepare("INSERT INTO votes(created_at,target_type,target_id,device,category,value) VALUES(?,'report',1,'legacy','trust','confirm')")
      .run(now);
  } finally { db.close(); }

  app = start(adminKey);
  const ready = new Promise((resolve, reject) => {
    let output = '';
    app.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/Banpani running -> http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) resolve(match[1]);
    });
    app.stderr.resume();
    app.once('error', reject);
    app.once('exit', code => reject(new Error('Server exited before test finished starting: ' + code)));
  });
  const base = 'http://127.0.0.1:' + await ready;
  const request = (path, options = {}) => fetch(base + path, { ...options, signal: AbortSignal.timeout(5000) });
  const post = (path, body, headers) => request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

  assert.equal((await request('/parthajy/admin')).status, 404);
  assert.equal((await request('/admin')).status, 200);
  const reportPath = '/api/reports/1/contact', offerPath = '/api/offers/1/contact';
  const masked = await request(reportPath);
  assert.equal(masked.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await masked.json()).contact, '98XXXXXX21');
  assert.equal((await (await request(offerPath)).json()).contact, '98XXXXXX23');
  assert.equal((await post(reportPath, {})).status, 403);
  assert.equal((await (await request('/api/reports/2/contact')).json()).contact, null);
  const state = await (await request('/api/state?event=assam-floods-2026')).json();
  assert.equal(state.ngos[0].contact, '98XXXXXX24');
  assert.equal(state.reports[0].confirmations, 0, 'legacy votes require a verified network');
  assert.equal(state.reports[0].contact, undefined);
  assert.equal(state.offers[0].contact, undefined);

  const authorization = { Authorization: 'Bearer ' + credential };
  for (let i = 0; i < 10; i++) {
    const reveal = await post(i % 2 ? offerPath : reportPath, {}, authorization);
    assert.equal(reveal.headers.get('Cache-Control'), 'private, no-store');
    assert.equal((await reveal.json()).contact, i % 2 ? '9800000023' : '9800000021');
  }
  assert.equal((await post(offerPath, {}, authorization)).status, 429);

  const vote = { category: 'trust', value: 'confirm' };
  for (const device of ['test-device-a', 'test-device-b']) {
    const response = await post('/api/reports/1/vote', { ...vote, device });
    assert.equal((await response.json()).confirmations, 1);
  }
  for (let i = 0; i < 10; i++) {
    const response = await post('/api/reports', { place: 'Synthetic test', lat: 26, lng: 92, event_id: 1 });
    assert.equal(response.status, 201);
    await response.arrayBuffer();
  }
  const limited = await post('/api/reports', { place: 'Synthetic test', lat: 26, lng: 92, event_id: 1 });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '3600');

  const remaining = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(remaining.prepare('SELECT contact FROM reports WHERE id=2').get().contact, null);
  } finally { remaining.close(); }
  console.log('Security checks passed: startup key, contact controls, retention, vote uniqueness, form quotas and retired admin route.');
} finally {
  if (app && app.exitCode === null && app.signalCode === null) {
    const stopped = once(app, 'close');
    app.kill();
    await stopped;
  }
  rmSync(dir, { recursive: true, force: true });
}
