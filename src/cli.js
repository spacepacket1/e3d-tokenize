import fs from 'node:fs/promises';
import path from 'node:path';

import { assertSupportedDocumentPath, getDocumentType, renderDocument } from './documentRenderer.js';
import { E3DMintClient } from './e3dMintClient.js';
import { createPngFromHtml } from './screenshotExport.js';
import { resolveMintViaWallet } from './walletMintFlow.js';

const CONFIRM_PUBLIC_ERROR = '--confirm-public is required because every minted file is pinned permanently and publicly to IPFS with no redaction step.';

function buildGroupCoverHtml(name, description, count) {
  const safeName = escapeHtml(name);
  const safeDescription = description ? escapeHtml(description) : '';
  const label = `${count} tokenized document${count === 1 ? '' : 's'}`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${safeName}</title>
    <style>
      :root { color-scheme: light; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background:
          radial-gradient(circle at top left, #fbf3db 0%, transparent 40%),
          linear-gradient(180deg, #f6efe2 0%, #e6ded0 100%);
        color: #1b1a17;
        font: 600 24px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      main {
        width: min(860px, calc(100vw - 96px));
        padding: 56px;
        background: rgba(255, 255, 255, 0.92);
        border: 1px solid #d8cebb;
        box-shadow: 0 24px 70px rgba(65, 48, 22, 0.12);
      }
      .icon {
        font-size: 56px;
      }
      h1 {
        margin: 20px 0 12px;
        font-size: 36px;
      }
      p {
        margin: 0;
        color: #5f5648;
        font-size: 20px;
        font-weight: 500;
      }
      .description {
        margin-top: 18px;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
    </style>
  </head>
  <body>
    <main>
      <div class="icon">📁</div>
      <h1>${safeName}</h1>
      <p>${label}</p>
      ${safeDescription ? `<p class="description">${safeDescription}</p>` : ''}
    </main>
  </body>
</html>`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildEtherscanUrl(txHash) {
  return `https://etherscan.io/tx/${txHash}`;
}

function printUsage(output = process.stdout) {
  output.write(`Usage:
  e3d-tokenize mint <file...> --wallet <address> --confirm-public [--name "..."] [--description "..."]
  e3d-tokenize --help

Tokenize one or more supported documents as NFTs via the e3d wallet mint flow.

Options:
  --help, -h           Show this help.
  --wallet             Wallet address that will mint and own the NFTs.
  --confirm-public     Required acknowledgement that input files are pinned permanently and publicly to IPFS.
  --name               Optional name for the single mint, or for the multi-file group NFT.
  --description        Optional description for the single mint, or for the multi-file group NFT.
`);
}

function parseMintArgs(args) {
  const files = [];
  let wallet;
  let confirmPublic = false;
  let name;
  let description;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--wallet') {
      index += 1;
      wallet = args[index];
      if (!wallet) throw new Error('--wallet requires a value.');
      continue;
    }
    if (arg === '--confirm-public') {
      confirmPublic = true;
      continue;
    }
    if (arg === '--name') {
      index += 1;
      name = args[index];
      if (name == null) throw new Error('--name requires a value.');
      continue;
    }
    if (arg === '--description') {
      index += 1;
      description = args[index];
      if (description == null) throw new Error('--description requires a value.');
      continue;
    }
    if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    }
    files.push(arg);
  }

  return {
    files,
    wallet,
    confirmPublic,
    name,
    description,
  };
}

async function validateMintInputs(files, { fileAccess = fs.access } = {}) {
  if (files.length === 0) {
    throw new Error('mint requires at least one input file.');
  }

  for (const filePath of files) {
    assertSupportedDocumentPath(filePath);
    try {
      await fileAccess(filePath);
    } catch (error) {
      throw new Error(`Input file not found: ${filePath}`);
    }
  }
}

async function mintRenderedDocument({
  filePath,
  wallet,
  name,
  description,
  mintClient,
  renderDocumentImpl,
  resolveMintViaWalletImpl,
  output,
}) {
  const rendered = await renderDocumentImpl(filePath);
  const documentType = getDocumentType(filePath);
  const properties = {
    kind: 'tokenized_document',
    originalFilename: path.basename(filePath),
    fileType: documentType,
    sha256: rendered.sha256,
  };

  let metadataURI;
  const result = await resolveMintViaWalletImpl({
    wallet,
    name,
    description,
    imageBuffer: rendered.image,
    animationContent: rendered.animationContent,
    animationContentBase64: rendered.animationContentBase64,
    animationFilename: rendered.animationFilename,
    animationContentType: rendered.animationContentType,
    properties,
    source: 'tokenize',
    mintClient,
    onMintUrl: (url, capturedMetadataURI) => {
      metadataURI = capturedMetadataURI;
      output.write(`Mint URL for ${path.basename(filePath)}: ${url}\n`);
    },
  });

  if (!metadataURI) {
    throw new Error(`Mint session for ${path.basename(filePath)} did not provide a metadata URI.`);
  }

  return {
    filename: path.basename(filePath),
    tokenId: result.tokenId,
    txHash: result.txHash,
    metadataURI,
    sha256: rendered.sha256,
  };
}

async function mintGroupDocument({
  files,
  wallet,
  name,
  description,
  mintClient,
  createPngFromHtmlImpl,
  resolveMintViaWalletImpl,
  output,
}) {
  const groupName = name || `Tokenized document group (${files.length} items)`;
  const imageBuffer = await createPngFromHtmlImpl(buildGroupCoverHtml(groupName, description, files.length));

  const result = await resolveMintViaWalletImpl({
    wallet,
    name: groupName,
    description,
    imageBuffer,
    properties: {
      kind: 'document_group',
      name: groupName,
      description,
      members: files.map(({ filename, tokenId, metadataURI, sha256 }) => ({
        filename,
        tokenId,
        metadataURI,
        sha256,
      })),
    },
    source: 'tokenize',
    mintClient,
    onMintUrl: (url) => {
      output.write(`Mint URL for group: ${url}\n`);
    },
  });

  return {
    tokenId: result.tokenId,
    txHash: result.txHash,
    etherscanUrl: buildEtherscanUrl(result.txHash),
  };
}

export async function runCli(args = [], {
  output = process.stdout,
  errorOutput = process.stderr,
  fileAccess = fs.access,
  renderDocumentImpl = renderDocument,
  createPngFromHtmlImpl = createPngFromHtml,
  mintClientFactory = (options) => new E3DMintClient(options),
  resolveMintViaWalletImpl = resolveMintViaWallet,
} = {}) {
  if (args.includes('--help') || args.includes('-h') || args.length === 0) {
    printUsage(output);
    return 0;
  }

  if (args[0] !== 'mint') {
    errorOutput.write(`Unknown command: ${args[0]}\n`);
    printUsage(errorOutput);
    return 1;
  }

  try {
    const parsed = parseMintArgs(args.slice(1));

    if (!parsed.wallet) throw new Error('--wallet is required.');
    if (!parsed.confirmPublic) throw new Error(CONFIRM_PUBLIC_ERROR);

    await validateMintInputs(parsed.files, { fileAccess });

    const totalApprovals = parsed.files.length > 1 ? parsed.files.length + 1 : 1;
    output.write(
      parsed.files.length > 1
        ? `Preparing ${parsed.files.length} files. This batch requires ${totalApprovals} wallet approvals: ${parsed.files.length} item mints plus 1 group mint.\n`
        : 'Preparing 1 file. This mint requires 1 wallet approval.\n',
    );

    const mintClient = mintClientFactory({ e3dBaseUrl: process.env.E3D_BASE_URL });
    const mintedItems = [];

    for (const filePath of parsed.files) {
      mintedItems.push(await mintRenderedDocument({
        filePath,
        wallet: parsed.wallet,
        name: parsed.files.length === 1 ? (parsed.name || path.basename(filePath)) : path.basename(filePath),
        description: parsed.files.length === 1 ? parsed.description : undefined,
        mintClient,
        renderDocumentImpl,
        resolveMintViaWalletImpl,
        output,
      }));
    }

    if (parsed.files.length === 1) {
      const [item] = mintedItems;
      output.write(`${JSON.stringify({
        tokenId: item.tokenId,
        txHash: item.txHash,
        etherscanUrl: buildEtherscanUrl(item.txHash),
      }, null, 2)}\n`);
      return 0;
    }

    const group = await mintGroupDocument({
      files: mintedItems,
      wallet: parsed.wallet,
      name: parsed.name,
      description: parsed.description,
      mintClient,
      createPngFromHtmlImpl,
      resolveMintViaWalletImpl,
      output,
    });

    output.write(`${JSON.stringify({
      items: mintedItems.map((item) => ({
        filename: item.filename,
        tokenId: item.tokenId,
        txHash: item.txHash,
        etherscanUrl: buildEtherscanUrl(item.txHash),
      })),
      group,
    }, null, 2)}\n`);
    return 0;
  } catch (error) {
    errorOutput.write(`${error.message}\n`);
    return 1;
  }
}

export { printUsage };
