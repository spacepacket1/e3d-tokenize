import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { createPngFromHtml } from './screenshotExport.js';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const HTML_EXTENSIONS = new Set(['.html', '.htm']);
const TEXT_EXTENSIONS = new Set(['.txt', '.md']);
const PDF_EXTENSIONS = new Set(['.pdf']);

export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.html',
  '.htm',
  '.txt',
  '.md',
  '.pdf',
];

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function computeSha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function buildTextPreviewHtml(name, text) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(name)}</title>
    <style>
      :root { color-scheme: light; }
      body {
        margin: 0;
        padding: 40px;
        background: #f6f4ef;
        color: #171717;
        font: 16px/1.5 Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      }
      main {
        box-sizing: border-box;
        max-width: 960px;
        margin: 0 auto;
        padding: 32px;
        background: #ffffff;
        border: 1px solid #d9d2c7;
      }
      h1 {
        margin: 0 0 20px;
        font-size: 20px;
      }
      pre {
        margin: 0;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${escapeHtml(name)}</h1>
      <pre>${escapeHtml(text)}</pre>
    </main>
  </body>
</html>`;
}

function buildPdfPlaceholderHtml(name) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(name)}</title>
    <style>
      :root { color-scheme: light; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background: linear-gradient(180deg, #f7f5ef 0%, #ece5da 100%);
        color: #1b1b1b;
        font: 600 24px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      main {
        width: min(760px, calc(100vw - 80px));
        padding: 48px;
        background: #ffffff;
        border: 1px solid #d8d1c6;
        text-align: center;
      }
      .icon {
        display: block;
        margin-bottom: 20px;
        font-size: 56px;
      }
      .label {
        font-size: 28px;
      }
      .name {
        margin-top: 12px;
        color: #5c554c;
        font-size: 18px;
        font-weight: 500;
        overflow-wrap: anywhere;
      }
    </style>
  </head>
  <body>
    <main>
      <span class="icon">📄</span>
      <div class="label">PDF Document</div>
      <div class="name">${escapeHtml(name)}</div>
    </main>
  </body>
</html>`;
}

function buildUnsupportedTypeError(filePath) {
  const extension = path.extname(filePath || '').toLowerCase() || '(none)';
  return new Error(
    `Unsupported file extension "${extension}". Supported extensions: ${SUPPORTED_DOCUMENT_EXTENSIONS.join(', ')}`,
  );
}

export function getDocumentType(filePath) {
  const extension = path.extname(path.basename(filePath || '')).toLowerCase();

  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (HTML_EXTENSIONS.has(extension)) return 'html';
  if (TEXT_EXTENSIONS.has(extension)) return 'text';
  if (PDF_EXTENSIONS.has(extension)) return 'pdf';
  return null;
}

export function assertSupportedDocumentPath(filePath) {
  if (!getDocumentType(filePath)) {
    throw buildUnsupportedTypeError(filePath);
  }
}

export async function renderDocument(filePath, options = {}) {
  if (!filePath) {
    throw new Error('renderDocument requires a file path');
  }

  const name = path.basename(filePath);
  const documentType = getDocumentType(name);

  if (!documentType) throw buildUnsupportedTypeError(filePath);

  const originalBytes = await fs.readFile(filePath);
  const sha256 = computeSha256(originalBytes);

  if (documentType === 'image') {
    return {
      name,
      image: originalBytes,
      sha256,
    };
  }

  if (documentType === 'html') {
    const animationContent = originalBytes.toString('utf8');
    return {
      name,
      image: await createPngFromHtml(animationContent, options),
      animationContent,
      sha256,
    };
  }

  if (documentType === 'text') {
    const animationContent = originalBytes.toString('utf8');
    return {
      name,
      image: await createPngFromHtml(buildTextPreviewHtml(name, animationContent), options),
      animationContent,
      sha256,
    };
  }

  return {
    name,
    image: await createPngFromHtml(buildPdfPlaceholderHtml(name), options),
    animationContentBase64: originalBytes.toString('base64'),
    animationFilename: name,
    animationContentType: 'application/pdf',
    sha256,
  };
}
