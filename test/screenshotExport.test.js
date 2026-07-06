import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { createPngFromFile, createPngFromHtml } from '../src/screenshotExport.js';

function createSpawnStub(handlers = {}) {
  return function spawnStub(command, args) {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {
      child.killed = true;
    };

    queueMicrotask(async () => {
      try {
        await handlers.onSpawn?.(child, command, args);
      } catch (error) {
        child.emit('error', error);
      }
    });

    return child;
  };
}

test('createPngFromHtml throws an actionable error when no browser is found', async () => {
  const spawnImpl = createSpawnStub({
    onSpawn: (child) => {
      child.emit('error', Object.assign(new Error('not found'), { code: 'ENOENT' }));
    },
  });

  await assert.rejects(
    () => createPngFromHtml('<p>document</p>', { platform: 'linux', spawnImpl }),
    /No headless-capable browser was found for screenshot export\. Install Google Chrome/,
  );
});

test('createPngFromHtml rejects empty HTML content', async () => {
  await assert.rejects(
    () => createPngFromHtml('   ', { browserPath: '/fake/chrome' }),
    /Screenshot export requires non-empty HTML content/,
  );
});

test('createPngFromFile rejects a missing file path', async () => {
  await assert.rejects(
    () => createPngFromFile('', { browserPath: '/fake/chrome' }),
    /Screenshot export requires a file path/,
  );
});

test('createPngFromHtml writes the rendered PNG and cleans up its temp directory on success', async () => {
  let capturedPngPath = null;
  let tempDirDuringRun = null;
  let capturedArgs = null;

  const spawnImpl = createSpawnStub({
    onSpawn: async (child, command, args) => {
      capturedArgs = args;
      const pngArg = args.find((arg) => arg.startsWith('--screenshot='));
      capturedPngPath = pngArg.slice('--screenshot='.length);
      tempDirDuringRun = capturedPngPath.replace(/\/preview\.png$/, '');
      await fs.writeFile(capturedPngPath, Buffer.from('fake-png-bytes'));
      child.emit('close', 0);
    },
  });

  const result = await createPngFromHtml('<p>document</p>', { browserPath: '/fake/chrome', spawnImpl });

  assert.equal(Buffer.isBuffer(result), true);
  assert.match(result.toString(), /fake-png-bytes/);
  assert.ok(capturedArgs.some((arg) => arg.startsWith('--window-size=')));
  assert.ok(capturedArgs.some((arg) => arg.startsWith('file://') && arg.endsWith('/preview.html')));

  await assert.rejects(() => fs.access(tempDirDuringRun), /ENOENT/);
});

test('createPngFromFile renders an existing file without copying it into the screenshot temp directory', async () => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'e3d-tokenize-existing-file-'));
  const fixturePath = path.join(fixtureDir, 'existing.html');
  let capturedArgs = null;

  const spawnImpl = createSpawnStub({
    onSpawn: async (child, command, args) => {
      capturedArgs = args;
      const pngArg = args.find((arg) => arg.startsWith('--screenshot='));
      await fs.writeFile(pngArg.slice('--screenshot='.length), Buffer.from('fake-png-bytes'));
      child.emit('close', 0);
    },
  });

  try {
    await fs.writeFile(fixturePath, '<p>existing</p>', 'utf8');
    const result = await createPngFromFile(fixturePath, { browserPath: '/fake/chrome', spawnImpl });

    assert.equal(Buffer.isBuffer(result), true);
    assert.ok(capturedArgs.includes(pathToFileURL(fixturePath).toString()));
  } finally {
    await fs.rm(fixtureDir, { recursive: true, force: true });
  }
});

test('createPngFromHtml cleans up its temp directory even when the browser process fails', async () => {
  let tempDirDuringRun = null;

  const spawnImpl = createSpawnStub({
    onSpawn: (child, command, args) => {
      const pngArg = args.find((arg) => arg.startsWith('--screenshot='));
      tempDirDuringRun = pngArg.slice('--screenshot='.length).replace(/\/preview\.png$/, '');
      child.stderr.emit('data', Buffer.from('renderer crashed'));
      child.emit('close', 1);
    },
  });

  await assert.rejects(
    () => createPngFromHtml('<p>document</p>', { browserPath: '/fake/chrome', spawnImpl }),
    /renderer crashed/,
  );

  await assert.rejects(() => fs.access(tempDirDuringRun), /ENOENT/);
});
