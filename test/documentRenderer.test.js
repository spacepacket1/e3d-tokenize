import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { renderDocument } from '../src/documentRenderer.js';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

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

async function withFixtureFile(name, contents, callback) {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'e3d-tokenize-renderer-'));
  const fixturePath = path.join(fixtureDir, name);

  try {
    await fs.writeFile(fixturePath, contents);
    return await callback(fixturePath);
  } finally {
    await fs.rm(fixtureDir, { recursive: true, force: true });
  }
}

test('renderDocument returns original bytes for images without invoking the screenshot renderer', async () => {
  let spawnCalls = 0;
  const originalBytes = Buffer.from('fake-png-binary');

  await withFixtureFile('photo.PNG', originalBytes, async (fixturePath) => {
    const result = await renderDocument(fixturePath, {
      browserPath: '/fake/chrome',
      spawnImpl: () => {
        spawnCalls += 1;
        throw new Error('unexpected screenshot render');
      },
    });

    assert.equal(result.name, 'photo.PNG');
    assert.deepEqual(result.image, originalBytes);
    assert.equal(result.sha256, sha256(originalBytes));
    assert.equal('animationContent' in result, false);
    assert.equal(spawnCalls, 0);
  });
});

test('renderDocument renders HTML previews and preserves the original HTML as animationContent', async () => {
  const html = '<!doctype html><html><body><h1>Hello</h1></body></html>';

  await withFixtureFile('page.html', html, async (fixturePath) => {
    const spawnImpl = createSpawnStub({
      onSpawn: async (child, command, args) => {
        const htmlArg = args.find((arg) => arg.startsWith('file://'));
        const screenshotArg = args.find((arg) => arg.startsWith('--screenshot='));
        const renderedHtml = await fs.readFile(fileURLToPath(htmlArg), 'utf8');
        assert.equal(renderedHtml, html);
        await fs.writeFile(screenshotArg.slice('--screenshot='.length), Buffer.from('png-html'));
        child.emit('close', 0);
      },
    });

    const result = await renderDocument(fixturePath, { browserPath: '/fake/chrome', spawnImpl });

    assert.equal(result.name, 'page.html');
    assert.match(result.image.toString(), /png-html/);
    assert.equal(result.animationContent, html);
    assert.equal(result.sha256, sha256(Buffer.from(html)));
  });
});

test('renderDocument renders plain text in a wrapped monospace HTML preview', async () => {
  const text = 'line one\nline two';

  await withFixtureFile('notes.txt', text, async (fixturePath) => {
    const spawnImpl = createSpawnStub({
      onSpawn: async (child, command, args) => {
        const htmlArg = args.find((arg) => arg.startsWith('file://'));
        const screenshotArg = args.find((arg) => arg.startsWith('--screenshot='));
        const renderedHtml = await fs.readFile(fileURLToPath(htmlArg), 'utf8');
        assert.match(renderedHtml, /monospace/);
        assert.match(renderedHtml, /white-space: pre-wrap/);
        assert.match(renderedHtml, /line one/);
        assert.match(renderedHtml, /line two/);
        await fs.writeFile(screenshotArg.slice('--screenshot='.length), Buffer.from('png-text'));
        child.emit('close', 0);
      },
    });

    const result = await renderDocument(fixturePath, { browserPath: '/fake/chrome', spawnImpl });

    assert.match(result.image.toString(), /png-text/);
    assert.equal(result.animationContent, text);
    assert.equal(result.sha256, sha256(Buffer.from(text)));
  });
});

test('renderDocument renders markdown via the shared HTML screenshot pipeline', async () => {
  const markdown = '# Title\n\n- first\n- second';

  await withFixtureFile('README.MD', markdown, async (fixturePath) => {
    const spawnImpl = createSpawnStub({
      onSpawn: async (child, command, args) => {
        const htmlArg = args.find((arg) => arg.startsWith('file://'));
        const screenshotArg = args.find((arg) => arg.startsWith('--screenshot='));
        const renderedHtml = await fs.readFile(fileURLToPath(htmlArg), 'utf8');
        assert.match(renderedHtml, /README\.MD/);
        assert.match(renderedHtml, /# Title/);
        await fs.writeFile(screenshotArg.slice('--screenshot='.length), Buffer.from('png-md'));
        child.emit('close', 0);
      },
    });

    const result = await renderDocument(fixturePath, { browserPath: '/fake/chrome', spawnImpl });

    assert.match(result.image.toString(), /png-md/);
    assert.equal(result.animationContent, markdown);
    assert.equal(result.sha256, sha256(Buffer.from(markdown)));
  });
});

test('renderDocument renders a PDF placeholder card and base64-encodes the original bytes', async () => {
  const pdfBytes = Buffer.from('%PDF-1.4\nfake pdf bytes\n');

  await withFixtureFile('resume.pdf', pdfBytes, async (fixturePath) => {
    const spawnImpl = createSpawnStub({
      onSpawn: async (child, command, args) => {
        const htmlArg = args.find((arg) => arg.startsWith('file://'));
        const screenshotArg = args.find((arg) => arg.startsWith('--screenshot='));
        const renderedHtml = await fs.readFile(fileURLToPath(htmlArg), 'utf8');
        assert.match(renderedHtml, /PDF Document/);
        assert.match(renderedHtml, /resume\.pdf/);
        assert.doesNotMatch(renderedHtml, /fake pdf bytes/);
        await fs.writeFile(screenshotArg.slice('--screenshot='.length), Buffer.from('png-pdf'));
        child.emit('close', 0);
      },
    });

    const result = await renderDocument(fixturePath, { browserPath: '/fake/chrome', spawnImpl });

    assert.match(result.image.toString(), /png-pdf/);
    assert.equal(result.animationContentBase64, pdfBytes.toString('base64'));
    assert.equal(result.animationFilename, 'resume.pdf');
    assert.equal(result.animationContentType, 'application/pdf');
    assert.equal(result.sha256, sha256(pdfBytes));
    assert.equal('animationContent' in result, false);
  });
});

test('renderDocument rejects unsupported extensions before attempting any rendering', async () => {
  let spawnCalls = 0;

  await withFixtureFile('resume.docx', Buffer.from('not supported'), async (fixturePath) => {
    await assert.rejects(
      () => renderDocument(fixturePath, {
        browserPath: '/fake/chrome',
        spawnImpl: () => {
          spawnCalls += 1;
          throw new Error('unexpected screenshot render');
        },
      }),
      /Unsupported file extension "\.docx"\. Supported extensions: \.png, \.jpg, \.jpeg, \.gif, \.webp, \.html, \.htm, \.txt, \.md, \.pdf/,
    );
  });

  assert.equal(spawnCalls, 0);
});
