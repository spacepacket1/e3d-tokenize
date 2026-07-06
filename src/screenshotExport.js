import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SCREENSHOT_BROWSER_INSTALL_HINT = 'Install Google Chrome, Chromium, or Microsoft Edge to enable NFT '
  + 'preview screenshots (e3d-tokenize shells out to the browser\'s built-in --headless --screenshot, no npm '
  + 'dependency required). You can also point e3d-tokenize at a specific binary with E3D_TOKENIZE_BROWSER_PATH.';

export const DEFAULT_SCREENSHOT_TIMEOUT_MS = 20_000;
export const DEFAULT_SCREENSHOT_WINDOW_SIZE = '1200,1600';

const CANDIDATE_BINARY_NAMES = [
  'google-chrome-stable',
  'google-chrome',
  'chromium-browser',
  'chromium',
  'microsoft-edge-stable',
  'microsoft-edge',
  'brave-browser',
];

const DARWIN_APP_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
];

async function pathExists(candidate) {
  try {
    await fs.access(candidate);
    return true;
  } catch {
    return false;
  }
}

function resolveFromPath(name, spawnImpl) {
  return new Promise((resolve) => {
    const child = spawnImpl(name, ['--version'], { stdio: 'ignore' });
    child.on('error', () => resolve(null));
    child.on('exit', (code) => resolve(code === 0 || code === null ? name : null));
  });
}

export async function findBrowserExecutable(options = {}) {
  if (options.browserPath) return options.browserPath;
  if (process.env.E3D_TOKENIZE_BROWSER_PATH) return process.env.E3D_TOKENIZE_BROWSER_PATH;

  const spawnImpl = options.spawnImpl || spawn;
  const platform = options.platform || process.platform;

  if (platform === 'darwin') {
    for (const candidate of DARWIN_APP_PATHS) {
      if (await pathExists(candidate)) return candidate;
    }
  }

  for (const name of CANDIDATE_BINARY_NAMES) {
    const resolved = await resolveFromPath(name, spawnImpl);
    if (resolved) return resolved;
  }

  return null;
}

async function renderScreenshotWithBrowser(browserPath, sourceFilePath, options = {}) {
  const spawnImpl = options.spawnImpl || spawn;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_SCREENSHOT_TIMEOUT_MS;
  const windowSize = options.windowSize || DEFAULT_SCREENSHOT_WINDOW_SIZE;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'e3d-tokenize-screenshot-'));
  const pngPath = path.join(tempDir, 'preview.png');

  try {
    await new Promise((resolve, reject) => {
      const args = [
        '--headless=new',
        '--disable-gpu',
        `--window-size=${windowSize}`,
        `--screenshot=${pngPath}`,
        pathToFileURL(sourceFilePath).toString(),
        ...(options.browserArgs || []),
      ];
      const child = spawnImpl(browserPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      let timedOut = false;

      const timeoutId = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
      }, timeoutMs);

      child.stderr?.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      child.on('error', (error) => {
        clearTimeout(timeoutId);
        reject(error?.code === 'ENOENT'
          ? new Error(`Browser executable "${browserPath}" could not be launched. ${SCREENSHOT_BROWSER_INSTALL_HINT}`)
          : error);
      });

      child.on('close', (code) => {
        clearTimeout(timeoutId);
        if (timedOut) {
          reject(new Error(`Screenshot export timed out after ${timeoutMs} ms.`));
          return;
        }
        if (code !== 0) {
          reject(new Error(stderr.trim() || `Browser exited with status ${code} while exporting a screenshot.`));
          return;
        }
        resolve();
      });
    });

    return await fs.readFile(pngPath);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function createPngFromHtml(html, options = {}) {
  if (!html || !String(html).trim()) {
    throw new Error('Screenshot export requires non-empty HTML content');
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'e3d-tokenize-screenshot-html-'));
  try {
    const htmlPath = path.join(tempDir, 'preview.html');
    await fs.writeFile(htmlPath, html, 'utf8');
    return await createPngFromFile(htmlPath, options);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function createPngFromFile(filePath, options = {}) {
  if (!filePath) {
    throw new Error('Screenshot export requires a file path');
  }

  const browserPath = await findBrowserExecutable(options);
  if (!browserPath) {
    throw new Error(`No headless-capable browser was found for screenshot export. ${SCREENSHOT_BROWSER_INSTALL_HINT}`);
  }

  return await renderScreenshotWithBrowser(browserPath, filePath, options);
}
