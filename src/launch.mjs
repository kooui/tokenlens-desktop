// TokenLens Desktop · 打开一个「像应用」的窗口
//
// 刻意不打包 Electron（那要 120MB+ 和一套构建链）。做法是：
// 让系统里已有的 Chromium 系浏览器以 --app 模式打开，去掉地址栏、标签栏、书签栏，
// 独立 profile 让它不进你的日常浏览历史，看起来就是一个普通桌面窗口。
// 找不到 Chromium 系浏览器就退回默认浏览器（只是多了地址栏，功能一样）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WIN_CANDIDATES = [
  ['PROGRAMFILES(X86)', 'Microsoft/Edge/Application/msedge.exe'],
  ['PROGRAMFILES', 'Microsoft/Edge/Application/msedge.exe'],
  ['LOCALAPPDATA', 'Microsoft/Edge/Application/msedge.exe'],
  ['PROGRAMFILES', 'Google/Chrome/Application/chrome.exe'],
  ['LOCALAPPDATA', 'Google/Chrome/Application/chrome.exe'],
  ['PROGRAMFILES', 'BraveSoftware/Brave-Browser/Application/brave.exe'],
  ['PROGRAMFILES', 'Vivaldi/Application/vivaldi.exe'],
];

const MAC_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  `${os.homedir()}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`,
];

const LINUX_BINS = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];

function findChromium() {
  if (process.platform === 'win32') {
    for (const [envKey, rel] of WIN_CANDIDATES) {
      const base = process.env[envKey];
      if (!base) continue;
      const p = path.join(base, rel);
      if (fs.existsSync(p)) return p;
    }
    return null;
  }
  if (process.platform === 'darwin') {
    return MAC_CANDIDATES.find((p) => fs.existsSync(p)) || null;
  }
  // linux：靠 PATH 找，不 shell out 到 which
  const dirs = (process.env.PATH || '').split(path.delimiter);
  for (const bin of LINUX_BINS) {
    for (const d of dirs) {
      const p = path.join(d, bin);
      try { if (fs.existsSync(p)) return p; } catch { /* ignore */ }
    }
  }
  return null;
}

function spawnDetached(cmd, args) {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return child;
}

export function openWindow(url, { profileDir } = {}) {
  const chromium = findChromium();
  if (chromium) {
    const args = [
      `--app=${url}`,
      '--window-size=1320,900',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,MediaRouter',
      '--disable-extensions',
    ];
    // 独立 profile：不污染日常浏览记录，也避免和已开着的浏览器实例抢窗口
    if (profileDir) args.push(`--user-data-dir=${profileDir}`);
    try {
      spawnDetached(chromium, args);
      return { method: 'app-window', browser: chromium };
    } catch {
      /* 落到默认浏览器 */
    }
  }

  try {
    if (process.platform === 'win32') {
      spawnDetached('cmd', ['/c', 'start', '', url]);
    } else if (process.platform === 'darwin') {
      spawnDetached('open', [url]);
    } else {
      spawnDetached('xdg-open', [url]);
    }
    return { method: 'default-browser', browser: null };
  } catch (e) {
    return { method: 'failed', error: e.message };
  }
}
