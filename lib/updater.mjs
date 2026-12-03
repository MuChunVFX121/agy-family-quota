import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getInstallDir } from './paths.mjs';
import { DEFAULT_REPO_URL } from './family-sync.mjs';

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const INSTALL_ITEMS = [
  'plugin.json',
  'package.json',
  'README.md',
  'README_EN.md',
  'assets',
  'lib',
  'sidecars',
  'skills',
  'scripts'
];

export function parseGitHubRepo(repoUrl = DEFAULT_REPO_URL) {
  let parsed;
  try {
    parsed = new URL(String(repoUrl || DEFAULT_REPO_URL).trim());
  } catch {
    throw new Error('无效的 GitHub 仓库地址');
  }
  if (!/^github\.com$/i.test(parsed.hostname)) {
    throw new Error('当前仅支持 GitHub 仓库检查更新');
  }
  const segs = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/i, '').split('/').filter(Boolean);
  if (segs.length < 2) {
    throw new Error('GitHub 仓库地址缺少 owner/repo');
  }
  const [owner, repo] = segs;
  return {
    owner,
    repo,
    repoUrl: `https://github.com/${owner}/${repo}`
  };
}

function parseSemverParts(v) {
  const clean = String(v || '0.0.0').trim().replace(/^v/i, '').split(/[-+]/)[0];
  const nums = clean.split('.').map(part => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  while (nums.length < 3) nums.push(0);
  return nums.slice(0, 3);
}

export function compareVersions(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function getInstalledVersion(rootDir = defaultRepoRoot) {
  const pkgPath = join(rootDir, 'package.json');
  try {
    if (!existsSync(pkgPath)) return '0.0.0';
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return typeof pkg?.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export async function checkForUpdate({
  repoUrl = DEFAULT_REPO_URL,
  currentVersion = getInstalledVersion(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前环境不支持网络请求');
  }
  const repo = parseGitHubRepo(repoUrl);
  let latestVersion = '';

  const rawUrl = `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/main/package.json`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(rawUrl, {
        cache: 'no-store',
        signal: controller.signal
      });
      if (res?.ok) {
        const data = await res.json();
        if (typeof data?.version === 'string' && data.version.trim()) {
          latestVersion = data.version.trim();
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // 尝试通过 GitHub Contents API 回退
  }

  if (!latestVersion) {
    const apiUrl = `https://api.github.com/repos/${repo.owner}/${repo.repo}/contents/package.json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'agy-family-quota-updater'
        },
        cache: 'no-store',
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res?.ok) {
      throw new Error(`检查更新失败 (HTTP ${res?.status || 'network'})`);
    }
    const payload = await res.json();
    const rawJson = payload?.content
      ? Buffer.from(String(payload.content).replace(/\s+/g, ''), 'base64').toString('utf8')
      : '';
    const pkg = JSON.parse(rawJson || '{}');
    if (typeof pkg?.version !== 'string' || !pkg.version.trim()) {
      throw new Error('远端 package.json 缺少版本号');
    }
    latestVersion = pkg.version.trim();
  }

  return {
    currentVersion,
    latestVersion,
    hasUpdate: compareVersions(latestVersion, currentVersion) > 0,
    repoUrl: repo.repoUrl,
    checkedAtMs: Date.now()
  };
}

export function copyPluginFiles(sourceDir, targetDir) {
  const required = ['plugin.json', 'package.json', join('lib', 'titlebar-client.js')];
  for (const rel of required) {
    if (!existsSync(join(sourceDir, rel))) {
      throw new Error(`更新包缺少关键文件：${rel}`);
    }
  }

  // 不删除顶层目录，防止运行中 sidecar 占用 CWD 导致 Windows EPERM
  mkdirSync(targetDir, { recursive: true });
  for (const item of INSTALL_ITEMS) {
    const src = join(sourceDir, item);
    if (!existsSync(src)) continue;
    cpSync(src, join(targetDir, item), { recursive: true, force: true });
  }
}

function runCommandAsync(cmd, args, timeoutMs = 25000) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.on('data', d => {
      stderr += d.toString();
    });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error(`${cmd} 超时`));
    }, timeoutMs);
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', code => {
      clearTimeout(timer);
      if (code === 0) resolvePromise();
      else reject(new Error(`${cmd} 执行失败 (${code}): ${stderr.trim()}`));
    });
  });
}

async function fetchRepoViaTarball(repo, tmpRoot, fetchImpl, timeoutMs) {
  const tarUrl = `https://codeload.github.com/${repo.owner}/${repo.repo}/tar.gz/refs/heads/main`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(tarUrl, {
      cache: 'no-store',
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res?.ok) {
    throw new Error(`下载更新包失败 (HTTP ${res?.status || 'network'})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const tarPath = join(tmpRoot, 'repo.tar.gz');
  const extractDir = join(tmpRoot, 'extracted');
  writeFileSync(tarPath, buf);
  mkdirSync(extractDir, { recursive: true });
  await runCommandAsync('tar', ['-xzf', tarPath, '-C', extractDir], Math.min(20000, timeoutMs));

  const dirs = readdirSync(extractDir, { withFileTypes: true }).filter(d => d.isDirectory());
  for (const d of dirs) {
    const cand = join(extractDir, d.name);
    if (existsSync(join(cand, 'plugin.json'))) return cand;
  }
  throw new Error('解压后的更新包中未找到 plugin.json');
}

export async function performSelfUpdate({
  repoUrl = DEFAULT_REPO_URL,
  targetDir = getInstallDir(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  sourceDirOverride = ''
} = {}) {
  const detectedTargetVer = getInstalledVersion(targetDir);
  const fromVersion = detectedTargetVer !== '0.0.0' ? detectedTargetVer : getInstalledVersion();

  if (sourceDirOverride) {
    copyPluginFiles(sourceDirOverride, targetDir);
    const toVersion = getInstalledVersion(targetDir);
    return {
      updated: true,
      fromVersion,
      toVersion,
      targetDir,
      restartRequired: true
    };
  }

  const repo = parseGitHubRepo(repoUrl);
  const tmpRoot = mkdtempSync(join(tmpdir(), 'agy-fq-upd-'));
  try {
    let sourceDir = '';
    const cloneDir = join(tmpRoot, 'clone');
    try {
      await runCommandAsync(
        'git',
        ['clone', '--depth', '1', '--single-branch', `${repo.repoUrl}.git`, cloneDir],
        Math.min(25000, timeoutMs)
      );
      if (existsSync(join(cloneDir, 'plugin.json'))) {
        sourceDir = cloneDir;
      }
    } catch {
      // 若本机无 git 或克隆受阻，回退到源码 tarball 下载
    }

    if (!sourceDir) {
      sourceDir = await fetchRepoViaTarball(repo, tmpRoot, fetchImpl, timeoutMs);
    }

    copyPluginFiles(sourceDir, targetDir);
    const toVersion = getInstalledVersion(targetDir);
    return {
      updated: true,
      fromVersion,
      toVersion,
      targetDir,
      restartRequired: true
    };
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}
