// TokenLens Desktop · preload
//
// 只暴露几个方法，全部是「动作」而不是「能力」：页面拿不到 fs、拿不到 ipcRenderer，
// 只能请主进程做这几件写死的事。sandbox:true 下 preload 必须是 CommonJS。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tl', {
  /** 版本、端口、平台、窗口偏好 */
  info: () => ipcRenderer.invoke('app:info'),
  /** 隐藏 / 打开看板 / 菜单 / 切换透明度 / 退出 */
  action: (name) => ipcRenderer.send('app:action', name),
  /**
   * 把内容实际尺寸报给主进程。
   * mode 必须一起带上：bar（顶部状态栏）和 card（角落卡片）的定位策略不同，
   * 主进程要知道该水平居中贴顶、还是回到上次的角落位置。
   */
  resize: (w, h, mode) => ipcRenderer.send('win:size', { w, h, mode }),
  /** 主进程推来的轻提示 */
  onToast: (cb) => ipcRenderer.on('toast', (_e, msg) => cb(String(msg))),
  /** 主进程要求切换形态（来自托盘菜单） */
  onSetMode: (cb) => ipcRenderer.on('set-mode', (_e, mode) => cb(String(mode))),
});
