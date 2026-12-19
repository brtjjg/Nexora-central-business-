// backend/scripts/install-chrome.js
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const CACHE_ROOT = path.join(__dirname, '..', '.cache', 'puppeteer');
const CHROME_VERSION = '127.0.6533.88';
const CHROME_DIR = path.join(CACHE_ROOT, 'chrome', `linux-${CHROME_VERSION}`);
const CHROME_BIN = path.join(CHROME_DIR, 'chrome-linux64', 'chrome');

let needsCleanup = false;

if (fs.existsSync(CHROME_DIR) && !fs.existsSync(CHROME_BIN)) {
    console.log(`[chrome-install] Incomplete Chrome detected at ${CHROME_DIR} — removing...`);
    needsCleanup = true;
}

if (needsCleanup) {
    fs.rmSync(CHROME_DIR, { recursive: true, force: true });
    console.log(`[chrome-install] Removed incomplete folder`);
}

console.log(`[chrome-install] Installing Chrome ${CHROME_VERSION}...`);

try {
    execSync('npx puppeteer browsers install chrome@' + CHROME_VERSION, {
        cwd: path.join(__dirname, '..'),
        stdio: 'inherit'
    });
    console.log(`[chrome-install] Chrome installed successfully`);
} catch (err) {
    console.error('[chrome-install] Failed to install Chrome:', err.message);
    process.exit(1);
}
