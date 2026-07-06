import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const README_PATH = path.resolve(process.cwd(), 'README.md');

test('README documents the implemented mint command and Phase 5 positioning constraints', async () => {
  const readme = await fs.readFile(README_PATH, 'utf8');

  assert.match(
    readme,
    /e3d-tokenize mint <file\.\.\.> --wallet <address> --confirm-public \[--name "\.\.\."\] \[--description "\.\.\."\]/,
  );
  assert.match(
    readme,
    /e3d-tokenize mint \.\/resume\.pdf --wallet 0xYourWalletAddress --confirm-public/,
  );
  assert.match(
    readme,
    /e3d-tokenize mint \.\/resume\.pdf \.\/certificate\.png \.\/portfolio\.md --wallet 0xYourWalletAddress --confirm-public --name "Application Packet" --description "Resume, certificate, and portfolio"/,
  );

  assert.match(readme, /existed, unaltered, at a wallet address, at a point in time/i);
  assert.match(readme, /does not prove legal ownership, legal title, truth/i);
  assert.match(readme, /Real-property tokenization is explicitly out of scope/i);

  assert.match(readme, /second caller of the same generic `e3d\.ai` mint API/i);
  assert.match(readme, /`e3d-netdoctor` has a `--redact` option/i);
  assert.match(readme, /no automatic redaction step at all/i);

  assert.match(readme, /3 files, you approve 4 transactions total: 3 item mints plus 1 group mint/i);
  assert.match(readme, /N\+1 approval flow is a known limitation in v1/i);
  assert.match(readme, /automatically exposes a standard ERC-2981 creator royalty/i);

  for (const nonGoal of [
    'Real per-page PDF thumbnails',
    'Batch or multicall minting',
    'Office document formats such as `.docx`, `.xlsx`, and `.pptx`',
    'Real-property tokenization',
    '`linkedNFTContracts`-based royalty distribution to arbitrary chosen wallets',
    'Per-item custom name or description overrides within a multi-file batch',
  ]) {
    assert.match(readme, new RegExp(nonGoal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});
