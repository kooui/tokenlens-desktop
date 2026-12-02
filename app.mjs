#!/usr/bin/env node
// TokenLens Desktop · 入口
//
//   node app.mjs                起服务 + 打开应用窗口
//   node app.mjs --no-open      只起服务（自己用浏览器开）
//   node app.mjs --port 7400    换端口
//   node app.mjs --no-collect   跳过启动时的自动采集（只看已有数据）
//
// 零 npm 依赖：只用 Node 内置模块。删掉 node_modules 这个概念，clone 完就能跑。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start, refresh } from './src/server.mjs';
import { openWindow } from './src/launch.mjs';
import * as store from './src/store.mjs';
import { DATA_DIR, EVENTS } from './src/core/schema.mjs';
import { sqliteAvailable } from './src/core/sqlite.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const arg = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

if (has('--help') || has('-h')) {
  console.log(`TokenLens Desktop v${VERSION}

用法：node app.mjs [选项]

  --port <n>     监听端口，默认 7331（只绑 127.0.0.1）
  --no-open      不自动打开窗口
  --no-collect   跳过启动采集，只读已有数据
  --open         只打开窗口后退出（服务已在跑时用）
  --version      打印版本
  --help         这段帮助

数据：事件库 ${DATA_DIR}
配置：${store.CONF_DIR}
`);
  process.exit(0);
}

if (has('--version')) {
  console.log(VERSION);
  process.exit(0);
}

const port = Number(arg('--port', '7331')) || 7331;

if (has('--open')) {
  const r = openWindow(`http://127.0.0.1:${port}/`, { profileDir: path.join(store.CONF_DIR, 'profile') });
  console.log(`[tokenlens] 已尝试打开窗口（${r.method}）`);
  process.exit(0);
}

console.log(`TokenLens Desktop v${VERSION}`);
console.log(`  事件库   ${DATA_DIR}${fs.existsSync(EVENTS) ? '' : '（还没有，首次会新建）'}`);
console.log(`  配置     ${store.CONF_DIR}`);
console.log(`  SQLite   ${sqliteAvailable() ? '可用（ZCode 等库文件源可以采集）' : '不可用（需 Node ≥ 22.5，仅影响库文件源）'}`);
console.log('');

let opened = false;
start({
  port,
  onListen: (p) => {
    const url = `http://127.0.0.1:${p}/`;
    console.log(`[tokenlens] 已启动 ${url}`);
    console.log('[tokenlens] 只监听本机回环，局域网访问不到；不点「允许联网」，一个字节都不会发出去。');
    if (!has('--no-open') && !opened) {
      opened = true;
      const r = openWindow(url, { profileDir: path.join(store.CONF_DIR, 'profile') });
      if (r.method === 'app-window') console.log(`[tokenlens] 已用应用窗口打开（${path.basename(r.browser)}）`);
      else if (r.method === 'default-browser') console.log('[tokenlens] 没找到 Chromium 系浏览器，已用默认浏览器打开');
      else console.log(`[tokenlens] 打开窗口失败：${r.error}；请手动访问上面的地址`);
    } else {
      console.log('[tokenlens] --no-open：请手动访问上面的地址');
    }
    console.log('[tokenlens] Ctrl+C 退出');
    console.log('');

    if (!has('--no-collect')) {
      // 不阻塞启动：先把已有数据渲染出来，采完页面自己会刷新
      setTimeout(async () => {
        try {
          const r = await refresh();
          const s = r?.summary;
          if (s) {
            console.log(`[tokenlens] 采集完成：${(s.tokens / 1e8).toFixed(2)} 亿 token · ${s.requests} 请求 · ${s.tools.length} 个工具`);
            if (s.unallocated_tokens) console.log(`[tokenlens] 其中 ${s.unallocated_tokens} token 为会话级总量（未分账）`);
          } else {
            console.log('[tokenlens] 采集完成（无新数据）');
          }
        } catch (e) {
          console.log(`[tokenlens] 采集失败：${e.message}`);
        }
      }, 200);
    }
  },
});

const bye = () => {
  console.log('\n[tokenlens] 已退出');
  process.exit(0);
};
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
