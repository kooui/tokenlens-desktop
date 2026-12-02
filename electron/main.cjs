'use strict';
// TokenLens Desktop · Electron 主进程
//
// 这个文件只做四件事：起本地数据服务、开悬浮挂件窗、挂托盘、管全局快捷键。
// 业务逻辑（采集/聚合/额度）都在 src/ 里，Electron 只是一层窗口壳——
// 所以 `node app.mjs` 的无 Electron 模式与 Electron 模式共享同一份实现。
//
// ── 为什么入口是 .cjs 而不是 .mjs ──
// Electron 的 API 是 CJS 内置模块。在 ESM 入口里 import 'electron' 或
// createRequire(import.meta.url)('electron') 拿到的都是 npm 包 index.js 的导出，
// 也就是一个字符串（electron.exe 的路径），实测 typeof === 'string'，
// 完全拿不到 app / BrowserWindow。所以入口固定 CJS，业务模块保持 ESM，
// 用 await import() 加载。这个坑没有文档直说，写在这里省得下次再试。
//
// ── Windows 上做「真悬浮窗」的三个坑 ──
//   1. transparent + frame:false 时 backgroundColor 必须是 '#00000000'，
//      写成 '#000' 会把透明区填成黑色（最常见的黑边来源）。
//   2. hasShadow 必须关掉。系统阴影画在窗口矩形上，圆角内容会被方形阴影出卖；
//      阴影改由 CSS 画在透明画布里。
//   3. 窗口尺寸不能写死。字体缩放和系统 DPI 不同，写死就会截断或留白，
//      所以尺寸由渲染进程量完内容后报给主进程（IPC 'win:size'）。
const {
  app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, nativeImage, shell, clipboard,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..');

// 单实例：第二次启动把已有挂件叫到前面，而不是再起一套服务抢端口
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let widget = null;      // 悬浮挂件
let dashboard = null;   // 完整看板
let tray = null;
let server = null;
let port = 0;
let quitting = false;
let serverMod = null;   // 缓存的 ESM 业务模块
let currentMode = 'card'; // 'card' | 'bar'，由渲染进程通过 win:size 告知

// 挂件初始尺寸。只是「别闪一下」的起点——真实尺寸由渲染进程量完内容后校准，
// 所以改 CSS 不需要同步改这里。
const WIDGET_W = 324;
const COMPACT_H = 312;
const BAR_H = 36;       // 状态栏形态的初始高度（24 内容 + 上下各 6 边距）
const BAR_GUESS_W = 500; // 状态栏宽度要等渲染层量，先给个估计值避免首次跳动

/** 懒加载 ESM 业务模块（server.mjs 及其依赖全是 ESM） */
async function loadServer() {
  if (!serverMod) serverMod = await import('../src/server.mjs');
  return serverMod;
}

// ---------------------------------------------------------------- 配置持久化
const prefsFile = () => path.join(app.getPath('userData'), 'window.json');

function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function writePrefs(patch) {
  try {
    const next = { ...readPrefs(), ...patch };
    fs.mkdirSync(path.dirname(prefsFile()), { recursive: true });
    fs.writeFileSync(prefsFile(), JSON.stringify(next, null, 2));
    return next;
  } catch {
    return readPrefs();
  }
}

// ---------------------------------------------------------------- 端口
function findPort(from) {
  return new Promise((resolve, reject) => {
    let p = from;
    const attempt = () => {
      const s = net.createServer();
      s.once('error', () => {
        p += 1;
        if (p > from + 30) reject(new Error('找不到可用端口'));
        else attempt();
      });
      s.once('listening', () => s.close(() => resolve(p)));
      s.listen(p, '127.0.0.1');
    };
    attempt();
  });
}

async function bootServer() {
  const { start } = await loadServer();
  port = await findPort(7331);
  await new Promise((resolve, reject) => {
    try {
      server = start({ port, onListen: () => resolve() });
    } catch (e) {
      reject(e);
    }
  });
  return `http://127.0.0.1:${port}`;
}

// ---------------------------------------------------------------- 挂件窗口
/** 挂件当前所在的显示器。多屏时必须按窗口位置找，不能一律用主屏——
 *  否则副屏上的挂件点「贴到角落」会直接跳到主屏去。 */
function currentDisplay() {
  if (!widget || widget.isDestroyed()) return screen.getPrimaryDisplay();
  return screen.getDisplayMatching(widget.getBounds());
}

function cornerPosition(w, h) {
  const { workArea } = currentDisplay();
  const M = 18;
  return {
    x: Math.round(workArea.x + workArea.width - w - M),
    y: Math.round(workArea.y + M),
  };
}

/** 松手后如果离屏幕边缘很近，就吸过去。
 *  阈值必须小于默认边距（18px），否则窗口一创建就被吸到贴着屏幕边：
 *  初始位置距边 18，阈值 26 时会立刻吸到 0，看起来像"边距丢了"。 */
const SNAP_PX = 12;
function maybeSnap() {
  if (!widget || widget.isDestroyed()) return;
  const { workArea } = currentDisplay();
  const [x, y] = widget.getPosition();
  const [w, h] = widget.getSize();
  const left = workArea.x;
  const right = workArea.x + workArea.width;
  const top = workArea.y;
  const bottom = workArea.y + workArea.height;

  let nx = x;
  let ny = y;
  if (Math.abs(x - left) < SNAP_PX) nx = left;
  else if (Math.abs(right - (x + w)) < SNAP_PX) nx = right - w;
  if (Math.abs(y - top) < SNAP_PX) ny = top;
  else if (Math.abs(bottom - (y + h)) < SNAP_PX) ny = bottom - h;

  if (nx !== x || ny !== y) widget.setPosition(Math.round(nx), Math.round(ny));
}

/** 状态栏形态的落点：水平居中、贴屏幕顶边（workArea 已经扣掉任务栏）。
 *  用户拖动过就尊重记下来的 x，否则跟随屏幕宽度居中。 */
function barPosition(w, h) {
  const { workArea } = currentDisplay();
  const saved = readPrefs().barX;
  const centered = Math.round(workArea.x + (workArea.width - w) / 2);
  const x = typeof saved === 'number' ? saved : centered;
  const y = Math.round(workArea.y + 4);
  return { x: Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - w)), y };
}

/** 回到卡片形态：优先用上次记下的角落位置，没有就回右上角 */
function cardPosition(w, h) {
  const p = readPrefs();
  const cp = p.cardPos;
  if (cp && typeof cp.x === 'number' && typeof cp.y === 'number') {
    return { x: cp.x, y: cp.y };
  }
  return cornerPosition(w, h);
}

function createWidget() {
  const prefs = readPrefs();
  // 上次退出时是状态栏形态，就直接按状态栏开，避免先出现在角落再跳到顶部
  const startBar = prefs.mode === 'bar';
  currentMode = startBar ? 'bar' : 'card';
  const w = startBar ? (prefs.barW || BAR_GUESS_W) : (prefs.w || WIDGET_W);
  const h = startBar ? BAR_H : (prefs.h || COMPACT_H);
  const pos = startBar ? barPosition(w, h) : cardPosition(w, h);

  widget = new BrowserWindow({
    width: w,
    height: h,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000', // 坑 1
    hasShadow: false,             // 坑 2
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    acceptFirstMouse: true,
    show: false,
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // 'floating' 让它在全屏应用之上也保持可见（macOS 语义；Windows 上等价于 TOPMOST）
  widget.setAlwaysOnTop(true, 'floating');
  widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (prefs.opacity) widget.setOpacity(prefs.opacity);

  // 形态通过 URL 参数下发：渲染层的 localStorage 是它自己的记忆，
  // 但「这次该用什么形态」必须由主进程说了算（它要靠这个决定窗口初始尺寸和落点）。
  // 两处各存一份、谁也不服谁，就会出现「设了状态栏却还是卡片」。
  widget.loadURL(`http://127.0.0.1:${port}/widget.html?mode=${currentMode}`);

  widget.once('ready-to-show', () => {
    widget.showInactive(); // 不抢焦点，避免打断正在打字的用户
  });

  // 关闭 = 收进托盘，真正退出走托盘菜单
  widget.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      widget.hide();
    }
  });

  // 位置记忆 + 边缘吸附：拖动停下后落盘（move 事件频率很高，必须 debounce）
  let moveTimer = null;
  widget.on('move', () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!widget || widget.isDestroyed()) return;
      if (currentMode === 'bar') {
        // 状态栏只记水平位置；纵向由 barPosition 固定在贴顶，
        // 边缘吸附在这里没有意义（它本来就贴边了）
        const [x] = widget.getPosition();
        const [w2] = widget.getSize();
        writePrefs({ barX: x, barW: w2, mode: 'bar' });
      } else {
        maybeSnap();
        const [x, y] = widget.getPosition();
        const [w2, h2] = widget.getSize();
        writePrefs({ x, y, w: w2, h: h2, cardPos: { x, y }, mode: 'card' });
      }
    }, 400);
  });

  // 安全：禁止开新窗口、禁止导航到外部站点
  widget.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  widget.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) e.preventDefault();
  });

  widget.on('closed', () => { widget = null; });
}

// ---------------------------------------------------------------- 完整看板
function openDashboard() {
  if (dashboard && !dashboard.isDestroyed()) {
    dashboard.show();
    dashboard.focus();
    return;
  }
  dashboard = new BrowserWindow({
    width: 1420,
    height: 950,
    minWidth: 900,
    minHeight: 600,
    title: 'TokenLens · 完整看板',
    backgroundColor: '#0b1117',
    autoHideMenuBar: true,
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  dashboard.loadURL(`http://127.0.0.1:${port}/`);
  dashboard.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  dashboard.on('closed', () => { dashboard = null; });
}

// ---------------------------------------------------------------- 托盘
function toggleWidget() {
  if (!widget) return createWidget();
  if (widget.isVisible()) widget.hide();
  else {
    widget.showInactive();
    widget.setAlwaysOnTop(true, 'floating');
  }
}

/** 切换形态：布局在渲染层，主进程只负责转达，尺寸和落点等它回报 win:size */
function setWidgetMode(mode) {
  if (!widget || widget.isDestroyed()) {
    writePrefs({ mode });
    return createWidget();
  }
  writePrefs({ mode });
  widget.webContents.send('set-mode', mode);
  if (!widget.isVisible()) widget.showInactive();
}

function snapTo(corner) {
  if (!widget) return;
  const { workArea } = currentDisplay();
  const [w, h] = widget.getSize();
  const M = 18;
  const x = corner.includes('left') ? workArea.x + M : workArea.x + workArea.width - w - M;
  const y = corner.includes('top') ? workArea.y + M : workArea.y + workArea.height - h - M;
  widget.setPosition(Math.round(x), Math.round(y));
  writePrefs({ x: Math.round(x), y: Math.round(y) });
}

function buildTrayMenu() {
  const prefs = readPrefs();
  const visible = widget ? widget.isVisible() : false;
  const opacity = prefs.opacity || 1;

  return Menu.buildFromTemplate([
    {
      label: visible ? '隐藏挂件' : '显示挂件',
      accelerator: 'CommandOrControl+Shift+L',
      click: toggleWidget,
    },
    { label: '打开完整看板', click: openDashboard },
    {
      label: '形态',
      submenu: [
        {
          label: '贴边小卡片',
          type: 'radio',
          checked: currentMode !== 'bar',
          click: () => setWidgetMode('card'),
        },
        {
          label: '顶部状态栏',
          type: 'radio',
          checked: currentMode === 'bar',
          click: () => setWidgetMode('bar'),
        },
      ],
    },
    { label: '立即重新采集',
      click: async () => {
        try {
          const { refresh } = await loadServer();
          const r = await refresh();
          if (widget) widget.webContents.send('toast', r && r.skipped ? '正在采集中…' : '已刷新');
        } catch (e) {
          if (widget) widget.webContents.send('toast', `刷新失败：${e.message}`);
        }
      },
    },
    { type: 'separator' },
    {
      label: '贴到屏幕角落',
      submenu: [
        { label: '右上角', click: () => snapTo('right-top') },
        { label: '右下角', click: () => snapTo('right-bottom') },
        { label: '左上角', click: () => snapTo('left-top') },
        { label: '左下角', click: () => snapTo('left-bottom') },
      ],
    },
    {
      label: '不透明度',
      submenu: [1, 0.92, 0.82, 0.7, 0.55].map((v) => ({
        label: v === 1 ? '不透明' : `${Math.round(v * 100)}%`,
        type: 'radio',
        checked: Math.abs(opacity - v) < 0.02,
        click: () => {
          if (widget) widget.setOpacity(v);
          writePrefs({ opacity: v });
        },
      })),
    },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] }),
    },
    { type: 'separator' },
    { label: `数据服务 127.0.0.1:${port}`, enabled: false },
    {
      label: '复制服务地址',
      click: () => clipboard.writeText(`http://127.0.0.1:${port}/`),
    },
    { type: 'separator' },
    {
      label: '退出 TokenLens',
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('TokenLens · 本机 Token 用量');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', toggleWidget);                     // 左键切换挂件
  tray.on('right-click', () => tray.setContextMenu(buildTrayMenu())); // 弹出前重建，勾选态才准
}

// ---------------------------------------------------------------- IPC
ipcMain.on('win:size', (_e, msg) => {
  if (!widget || widget.isDestroyed()) return;
  const mode = msg && msg.mode === 'bar' ? 'bar' : 'card';
  const w = msg && msg.w;
  const h = msg && msg.h;
  // 夹住尺寸，防止渲染进程报一个离谱的值把窗口撑爆。
  // 宽度上限给到 1400：状态栏形态在宽屏上会到 600 以上。
  const nw = Math.min(1400, Math.max(200, Math.round(Number(w) || WIDGET_W)));
  const nh = Math.min(720, Math.max(28, Math.round(Number(h) || COMPACT_H)));

  const [cw, ch] = widget.getSize();
  const sizeChanged = Math.abs(cw - nw) > 0 || Math.abs(ch - nh) > 0;
  const modeChanged = mode !== currentMode;

  // 切到状态栏之前先把卡片位置存下来，切回来时才能回原位
  if (mode === 'bar' && currentMode === 'card') {
    const b = widget.getBounds();
    writePrefs({ cardPos: { x: b.x, y: b.y }, mode: 'bar' });
  } else if (mode === 'card' && currentMode === 'bar') {
    writePrefs({ mode: 'card' });
  }

  if (sizeChanged) widget.setContentSize(nw, nh, false);

  if (mode === 'bar') {
    // 宽度变化时要重新居中（否则从卡片切过来会停在原 x 上，偏一边）
    if (modeChanged || sizeChanged) {
      const p = barPosition(nw, nh);
      widget.setPosition(p.x, p.y);
    }
    writePrefs({ barW: nw });
  } else {
    if (modeChanged) {
      const p = cardPosition(nw, nh);
      widget.setPosition(p.x, p.y);
    }
    writePrefs({ w: nw, h: nh });
  }

  currentMode = mode;
});

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  port,
  platform: process.platform,
  prefs: readPrefs(),
  packaged: app.isPackaged,
  loginAtStartup: app.getLoginItemSettings().openAtLogin,
}));

ipcMain.on('app:action', (_e, action) => {
  switch (action) {
    case 'hide':
      if (widget) widget.hide();
      break;
    case 'dashboard':
      openDashboard();
      break;
    case 'quit':
      quitting = true;
      app.quit();
      break;
    case 'context-menu':
      if (widget) buildTrayMenu().popup({ window: widget });
      break;
    case 'opacity-cycle': {
      const cur = readPrefs().opacity || 1;
      const order = [1, 0.82, 0.7, 0.55];
      const next = order[(order.findIndex((v) => Math.abs(v - cur) < 0.02) + 1) % order.length];
      if (widget) widget.setOpacity(next);
      writePrefs({ opacity: next });
      break;
    }
    default:
      break;
  }
});

// ---------------------------------------------------------------- 启动
app.setAppUserModelId('com.tokenlens.desktop');

app.whenReady().then(async () => {
  const base = await bootServer();
  const { refresh } = await loadServer();

  // 后台定时采集：10 分钟一次。挂件自己 30 秒轮询 /api/widget（读缓存，很轻）。
  setTimeout(() => { refresh().catch(() => {}); }, 1200);
  setInterval(() => { refresh().catch(() => {}); }, 10 * 60 * 1000);

  createWidget();
  createTray();

  // 分辨率或缩放变了，之前记下的 barX 可能已经跑出屏幕边缘，清掉让它重新居中
  screen.on('display-metrics-changed', () => {
    writePrefs({ barX: null });
    if (currentMode === 'bar' && widget && !widget.isDestroyed()) {
      const [w, h] = widget.getSize();
      const p = barPosition(w, h);
      widget.setPosition(p.x, p.y);
    }
  });

  globalShortcut.register('CommandOrControl+Shift+L', toggleWidget);

  app.on('second-instance', () => {
    if (widget) {
      widget.showInactive();
      widget.setAlwaysOnTop(true, 'floating');
    }
  });

  if (process.argv.includes('--hidden') && widget) widget.hide();

  console.log(`[tokenlens] 服务 ${base}`);
}).catch((e) => {
  console.error('[tokenlens] 启动失败：', e);
  app.quit();
});

app.on('window-all-closed', () => {
  // 挂件隐藏后仍常驻托盘，不随窗口关闭退出
  if (quitting) app.quit();
});

app.on('before-quit', () => { quitting = true; });

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { if (server) server.close(); } catch { /* 进程退出时无所谓 */ }
});
