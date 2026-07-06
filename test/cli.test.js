import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { runCli } from '../src/cli.js';

async function withFixtureDir(files, callback) {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'e3d-tokenize-cli-'));

  try {
    for (const [name, contents] of Object.entries(files)) {
      await fs.writeFile(path.join(fixtureDir, name), contents);
    }
    return await callback(fixtureDir);
  } finally {
    await fs.rm(fixtureDir, { recursive: true, force: true });
  }
}

function createCaptureStream() {
  let text = '';
  return {
    write(chunk) {
      text += String(chunk);
    },
    toString() {
      return text;
    },
  };
}

test('mint single-file invokes the wallet flow exactly once and does not mint a group', async () => {
  await withFixtureDir({ 'one-file.png': Buffer.from('png-binary') }, async (fixtureDir) => {
    const output = createCaptureStream();
    const errorOutput = createCaptureStream();
    const renderCalls = [];
    const mintCalls = [];
    const mintClient = { tag: 'shared-client' };

    const exitCode = await runCli(
      ['mint', path.join(fixtureDir, 'one-file.png'), '--wallet', '0xabc', '--confirm-public', '--name', 'Custom Name', '--description', 'Custom Description'],
      {
        output,
        errorOutput,
        renderDocumentImpl: async (filePath) => {
          renderCalls.push(filePath);
          return {
            image: Buffer.from('rendered-image'),
            sha256: 'sha-single',
          };
        },
        mintClientFactory: () => mintClient,
        resolveMintViaWalletImpl: async (args) => {
          mintCalls.push(args);
          args.onMintUrl('https://e3d.ai/mint?session=one', 'ipfs://single');
          return { tokenId: '101', txHash: '0xsingle' };
        },
      },
    );

    assert.equal(exitCode, 0);
    assert.equal(errorOutput.toString(), '');
    assert.equal(renderCalls.length, 1);
    assert.equal(mintCalls.length, 1);
    assert.equal(mintCalls[0].mintClient, mintClient);
    assert.equal(mintCalls[0].source, 'tokenize');
    assert.equal(mintCalls[0].name, 'Custom Name');
    assert.equal(mintCalls[0].description, 'Custom Description');
    assert.deepEqual(mintCalls[0].properties, {
      kind: 'tokenized_document',
      originalFilename: 'one-file.png',
      fileType: 'image',
      sha256: 'sha-single',
    });
    assert.doesNotMatch(output.toString(), /Mint URL for group:/);
    assert.match(output.toString(), /"tokenId": "101"/);
    assert.match(output.toString(), /"txHash": "0xsingle"/);
    assert.match(output.toString(), /"etherscanUrl": "https:\/\/etherscan.io\/tx\/0xsingle"/);
  });
});

test('mint multi-file invokes the wallet flow N+1 times and builds the group manifest from minted item results in order', async () => {
  await withFixtureDir(
    {
      'a.png': Buffer.from('a-image'),
      'b.html': '<html>b</html>',
      'c.md': '# c',
    },
    async (fixtureDir) => {
      const output = createCaptureStream();
      const errorOutput = createCaptureStream();
      const mintCalls = [];
      const mintResults = [
        { url: 'https://e3d.ai/mint?session=a', metadataURI: 'ipfs://meta-a', tokenId: '1', txHash: '0xa' },
        { url: 'https://e3d.ai/mint?session=b', metadataURI: 'ipfs://meta-b', tokenId: '2', txHash: '0xb' },
        { url: 'https://e3d.ai/mint?session=c', metadataURI: 'ipfs://meta-c', tokenId: '3', txHash: '0xc' },
        { url: 'https://e3d.ai/mint?session=group', metadataURI: 'ipfs://meta-group', tokenId: '99', txHash: '0xgroup' },
      ];
      const mintClient = { tag: 'shared-client' };

      const exitCode = await runCli(
        [
          'mint',
          path.join(fixtureDir, 'a.png'),
          path.join(fixtureDir, 'b.html'),
          path.join(fixtureDir, 'c.md'),
          '--wallet',
          '0xabc',
          '--confirm-public',
          '--name',
          'My Batch',
          '--description',
          'Three docs',
        ],
        {
          output,
          errorOutput,
          renderDocumentImpl: async (filePath) => {
            const base = path.basename(filePath);
            if (base === 'a.png') return { image: Buffer.from('img-a'), sha256: 'sha-a' };
            if (base === 'b.html') return { image: Buffer.from('img-b'), animationContent: '<html>b</html>', sha256: 'sha-b' };
            return { image: Buffer.from('img-c'), animationContent: '# c', sha256: 'sha-c' };
          },
          createPngFromHtmlImpl: async (html) => {
            assert.match(html, /My Batch/);
            assert.match(html, /3 tokenized documents/);
            assert.match(html, /Three docs/);
            return Buffer.from('group-cover');
          },
          mintClientFactory: () => mintClient,
          resolveMintViaWalletImpl: async (args) => {
            mintCalls.push(args);
            const next = mintResults.shift();
            args.onMintUrl(next.url, next.metadataURI);
            return { tokenId: next.tokenId, txHash: next.txHash };
          },
        },
      );

      assert.equal(exitCode, 0);
      assert.equal(errorOutput.toString(), '');
      assert.equal(mintCalls.length, 4);
      assert.ok(mintCalls.every((call) => call.mintClient === mintClient));
      assert.ok(mintCalls.every((call) => call.source === 'tokenize'));
      assert.match(output.toString(), /requires 4 wallet approvals/);

      assert.deepEqual(
        mintCalls.slice(0, 3).map((call) => call.properties),
        [
          {
            kind: 'tokenized_document',
            originalFilename: 'a.png',
            fileType: 'image',
            sha256: 'sha-a',
          },
          {
            kind: 'tokenized_document',
            originalFilename: 'b.html',
            fileType: 'html',
            sha256: 'sha-b',
          },
          {
            kind: 'tokenized_document',
            originalFilename: 'c.md',
            fileType: 'text',
            sha256: 'sha-c',
          },
        ],
      );

      assert.deepEqual(mintCalls[3].properties, {
        kind: 'document_group',
        name: 'My Batch',
        description: 'Three docs',
        members: [
          { filename: 'a.png', tokenId: '1', metadataURI: 'ipfs://meta-a', sha256: 'sha-a' },
          { filename: 'b.html', tokenId: '2', metadataURI: 'ipfs://meta-b', sha256: 'sha-b' },
          { filename: 'c.md', tokenId: '3', metadataURI: 'ipfs://meta-c', sha256: 'sha-c' },
        ],
      });

      assert.match(output.toString(), /"filename": "a\.png"/);
      assert.match(output.toString(), /"filename": "b\.html"/);
      assert.match(output.toString(), /"filename": "c\.md"/);
      assert.match(output.toString(), /"tokenId": "99"/);
      assert.match(output.toString(), /"etherscanUrl": "https:\/\/etherscan.io\/tx\/0xgroup"/);
    },
  );
});

test('mint rejects missing --wallet before reading files or minting', async () => {
  const output = createCaptureStream();
  const errorOutput = createCaptureStream();
  let fileAccessCalls = 0;
  let mintCalls = 0;

  const exitCode = await runCli(['mint', 'missing.png', '--confirm-public'], {
    output,
    errorOutput,
    fileAccess: async () => {
      fileAccessCalls += 1;
    },
    resolveMintViaWalletImpl: async () => {
      mintCalls += 1;
      return { tokenId: '1', txHash: '0x1' };
    },
  });

  assert.equal(exitCode, 1);
  assert.equal(fileAccessCalls, 0);
  assert.equal(mintCalls, 0);
  assert.match(errorOutput.toString(), /--wallet is required/);
});

test('mint rejects missing --confirm-public before reading files or minting', async () => {
  const output = createCaptureStream();
  const errorOutput = createCaptureStream();
  let fileAccessCalls = 0;
  let mintCalls = 0;

  const exitCode = await runCli(['mint', 'missing.png', '--wallet', '0xabc'], {
    output,
    errorOutput,
    fileAccess: async () => {
      fileAccessCalls += 1;
    },
    resolveMintViaWalletImpl: async () => {
      mintCalls += 1;
      return { tokenId: '1', txHash: '0x1' };
    },
  });

  assert.equal(exitCode, 1);
  assert.equal(fileAccessCalls, 0);
  assert.equal(mintCalls, 0);
  assert.match(errorOutput.toString(), /pinned permanently and publicly to IPFS/);
});

test('mint rejects an unsupported extension before any mint call happens', async () => {
  await withFixtureDir(
    {
      'supported.png': Buffer.from('png'),
      'unsupported.docx': Buffer.from('docx'),
    },
    async (fixtureDir) => {
      const output = createCaptureStream();
      const errorOutput = createCaptureStream();
      let mintCalls = 0;
      let renderCalls = 0;

      const exitCode = await runCli(
        [
          'mint',
          path.join(fixtureDir, 'supported.png'),
          path.join(fixtureDir, 'unsupported.docx'),
          '--wallet',
          '0xabc',
          '--confirm-public',
        ],
        {
          output,
          errorOutput,
          renderDocumentImpl: async () => {
            renderCalls += 1;
            return { image: Buffer.from('image'), sha256: 'sha' };
          },
          resolveMintViaWalletImpl: async () => {
            mintCalls += 1;
            return { tokenId: '1', txHash: '0x1' };
          },
        },
      );

      assert.equal(exitCode, 1);
      assert.equal(renderCalls, 0);
      assert.equal(mintCalls, 0);
      assert.match(errorOutput.toString(), /Unsupported file extension "\.docx"/);
    },
  );
});
