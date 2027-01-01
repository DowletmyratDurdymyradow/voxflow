import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { pcmToWav } from '../src/utils/wav';

let origin: string;
let cwd: string;
let child: ReturnType<typeof spawn>;

before(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'voxflow-api-'));
  child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), resolve('server.ts')], {
    cwd,
    env: {
      ...process.env, NODE_ENV: 'production', PORT: '0',
      GEMINI_API_KEY: '', VOXFLOW_INSTANCE: 'test-instance',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  origin = await new Promise<string>((accept, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error('Server startup timed out')), 10000);
    child.stdout!.on('data', (data: Buffer) => {
      output += data.toString();
      const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (address) {
        clearTimeout(timeout);
        accept(address);
      }
    });
    child.on('error', (error) => { clearTimeout(timeout); reject(error); });
    child.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error('Server exited with code ' + code));
    });
  });
});

after(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, 'close');
    child.kill();
    await closed;
  }
  if (cwd) await rm(cwd, { recursive: true });
});

test('health exposes readiness and key presence without credentials', async () => {
  const response = await fetch(origin + '/api/health');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    ok: true, app: 'voxflow', geminiConfigured: false, instance: 'test-instance',
  });
});

test('loopback workspace rejects foreign host and origin', async () => {
  const status = await new Promise<number | undefined>((accept, reject) => {
    http.get(origin + '/api/health', { headers: { Host: 'outside.invalid' } }, (res) => {
      res.resume();
      accept(res.statusCode);
    }).on('error', reject);
  });
  assert.equal(status, 403);
  const response = await fetch(origin + '/api/health', { headers: { Origin: 'https://outside.invalid' } });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

test('cloud endpoints require an explicit JSON request and handle a missing key', async () => {
  const routes = [
    ['/api/polish', { rawText: 'Test only' }],
    ['/api/transcribe', { audioBase64: 'AAAA', mimeType: 'audio/wav' }],
    ['/api/tts', { text: 'Test only' }],
    ['/api/tts/stream', { text: 'Test only' }],
  ] as const;
  for (const [route, data] of routes) {
    const request = (explicit: boolean) => fetch(origin + route, {
      method: 'POST',
      headers: {
        Origin: origin, 'Content-Type': 'application/json',
        ...(explicit && { 'X-VoxFlow-Cloud': '1' }),
      },
      body: JSON.stringify(data),
    });
    assert.equal((await request(false)).status, 403, route);
    assert.equal((await request(true)).status, 503, route);
  }
});

test('malformed JSON and unsupported audio fail before provider contact', async () => {
  const headers = { 'Content-Type': 'application/json', 'X-VoxFlow-Cloud': '1' };
  const malformed = await fetch(origin + '/api/polish', { method: 'POST', headers, body: '{' });
  assert.equal(malformed.status, 400);
  assert.match(malformed.headers.get('content-type') ?? '', /application\/json/);
  const invalidAudio = await fetch(origin + '/api/transcribe', {
    method: 'POST', headers, body: '{"audioBase64":"AAAA","mimeType":"image/png"}',
  });
  assert.equal(invalidAudio.status, 400);
});

test('WAV export contains a PCM header and preserves samples', () => {
  const pcm = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const wav = pcmToWav(pcm);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.deepEqual(wav.subarray(44), pcm);
});
