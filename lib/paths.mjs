import { homedir } from 'node:os';
import { join, win32, posix } from 'node:path';

/**
 * 解析 Antigravity 应用数据根目录（默认 ~/.gemini/antigravity）
 */
export function getAppDataDir(env = process.env, home = homedir()) {
  if (env.ANTIGRAVITY_APP_DATA_DIR) return env.ANTIGRAVITY_APP_DATA_DIR;
  return join(home, '.gemini', 'antigravity');
}

/**
 * 解析 agy-powertools 插件数据目录（用于只读读取周额度采样）
 */
export function getPowertoolsDataDir(env = process.env, home = homedir()) {
  if (env.AGY_POWERTOOLS_DATA_DIR) return env.AGY_POWERTOOLS_DATA_DIR;
  return join(getAppDataDir(env, home), 'plugin_data', 'agy-powertools');
}

/**
 * 解析本插件专属数据目录（保存昵称、成员 ID、周历史存档）
 */
export function getPluginDataDir(env = process.env, home = homedir()) {
  if (env.AGY_FAMILY_QUOTA_DATA_DIR) return env.AGY_FAMILY_QUOTA_DATA_DIR;
  return join(getAppDataDir(env, home), 'plugin_data', 'agy-family-quota');
}

/**
 * 解析 Antigravity 全局插件安装目录
 */
export function getInstallDir(home = homedir(), env = process.env) {
  if (env.AGY_FAMILY_QUOTA_INSTALL_DIR) return env.AGY_FAMILY_QUOTA_INSTALL_DIR;
  return join(home, '.gemini', 'config', 'plugins', 'agy-family-quota');
}

/**
 * 解析 Antigravity 桌面端用户数据目录（用于定位 DevToolsActivePort）
 */
export function getAntigravityUserDataDir({
  env = process.env,
  home = homedir(),
  platform = process.platform
} = {}) {
  if (env.ANTIGRAVITY_USER_DATA_DIR) return env.ANTIGRAVITY_USER_DATA_DIR;
  const pathImpl = platform === 'win32' ? win32 : posix;
  if (platform === 'win32') {
    return pathImpl.join(env.APPDATA || pathImpl.join(home, 'AppData', 'Roaming'), 'Antigravity');
  }
  if (platform === 'darwin') {
    return pathImpl.join(home, 'Library', 'Application Support', 'Antigravity');
  }
  return pathImpl.join(env.XDG_CONFIG_HOME || pathImpl.join(home, '.config'), 'Antigravity');
}

/**
 * 解析 Antigravity 本地调试端口文件 DevToolsActivePort 路径
 */
export function getDevToolsPortFile({
  portFile = '',
  env = process.env,
  home = homedir(),
  platform = process.platform
} = {}) {
  if (portFile) return portFile;
  if (env.ANTIGRAVITY_CDP_PORT_FILE) return env.ANTIGRAVITY_CDP_PORT_FILE;
  if (env.AGY_BROWSER_ACTIVE_PORT_FILE) return env.AGY_BROWSER_ACTIVE_PORT_FILE;
  const pathImpl = platform === 'win32' ? win32 : posix;
  return pathImpl.join(getAntigravityUserDataDir({ env, home, platform }), 'DevToolsActivePort');
}
