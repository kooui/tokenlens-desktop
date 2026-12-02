'use strict';
// 挂件截图工具（开发用，不参与打包运行）
//
//   npx electron tools/shot.cjs            紧凑态
//   npx electron tools/shot.cjs --expanded 展开态
//
// 用 Electron 自己的 capturePage 而不是 playwright：透明窗口的 alpha 只有这里能原样
// 拿到，用浏览器截图工具截完会丢透明信息，看不出圆角和阴影的真实效果。
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BAR = process.argv.includes('--bar');
const EXPANDED = process.argv.includes('--expanded') && !BAR;
const NAME = BAR ? 'widget-bar' : EXPANDED ? 'widget-expanded' : 'widget-compact';
const OUT = path.join(ROOT, 'docs', `${NAME}.png`);
const PORT = 7599;

app.whenReady().then(async () => {
  const { start } = await import('../src/server.mjs');
  await new Promise((resolve) => start({ port: PORT, onListen: resolve }));

  // 复刻 main.cjs 的窗口参数，并挂上同一个尺寸监听，验证「内容量尺寸 → 窗口跟随」
  const win = new BrowserWindow({
    width: 324,
    height: 312,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  let reported = null;
  ipcMain.on('win:size', (_e, msg) => {
    reported = { w: Math.round(msg.w), h: Math.round(msg.h) };
    win.setContentSize(reported.w, reported.h, false);
  });

  win.webContents.on('console-message', (_e, level, msg) => {
    if (level >= 2) console.log('[renderer]', msg);
  });

  await win.loadURL(`http://127.0.0.1:${PORT}/widget.html`);
  // 挂件会把形态记在 localStorage 里。截图前必须先钉死形态，
  // 否则上一次运行留下的状态会让两次截图的状态对调。
  await win.webContents.executeJavaScript(
    `localStorage.setItem('tl.mode','${BAR ? 'bar' : 'compact'}');` +
    `localStorage.setItem('tl.lastCard','compact');` +
    `localStorage.setItem('tl.expanded','0')`,
  );
  await win.webContents.reload();
  win.showInactive();
  await new Promise((r) => setTimeout(r, 2600)); // 等首次取数 + 尺寸回填

  if (EXPANDED) {
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-act="expand"]').click()`,
    );
    await new Promise((r) => setTimeout(r, 1000));
  }

  const img = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, img.toPNG());

  const size = img.getSize();
  console.log(`wrote ${path.relative(ROOT, OUT)}  ${size.width}x${size.height}`);
  console.log(`renderer reported: ${reported ? `${reported.w}x${reported.h}` : '(没有上报)'}`);

  app.exit(0);
}).catch((e) => {
  console.error(e);
  app.exit(1);
});
