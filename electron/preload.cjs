// TokenLens Desktop · preload
//
// 只暴露四个方法，全部是「动作」而不是「能力」：页面拿不到 fs、拿不到 ipcRenderer，
// 只能请主进程做这几件写死的事。sandbox:true 下 preload 必须是 CommonJS。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tl', {
  /** 版本、端口、平台、窗口偏好 */
  info: () => ipcRenderer.invoke('app:info'),
  /** 隐藏 / 打开看板 / 菜单 / 切换透明度 / 退出 */
  action: (name) => ipcRenderer.send('app:action', name),
  /** 把内容实际尺寸报给主进程，由主进程 setContentSize */
  resize: (w, h) => ipcRenderer.send('win:size', { w, h }),
  /** 主进程推来的轻提示 */
  onToast: (cb) => ipcRenderer.on('toast', (_e, msg) => cb(String(msg))),
});
