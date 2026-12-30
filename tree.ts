/**
 * [INPUT]: 文件系统、Alma 本地存储和工作区路径。
 * [OUTPUT]: 提供目录读取、搜索、路径校验和浏览位置恢复。
 * [POS]: 为 main.ts 生成文件树。仅持久化路径和滚动位置。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const SUPPORTED_EXTS = new Set([
  '.pptx', '.ppt', '.docx', '.doc', '.xlsx', '.xlsm', '.csv', '.tsv', '.pdf', '.md', '.markdown', '.txt',
]);

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', '.cache', '.DS_Store',
]);

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  ext: string;
  supported: boolean;
}

export function resolveTreeTarget(root: string, target: string) {
  if (!path.isAbsolute(target)) throw new Error('文件路径无效');
  const base = fs.realpathSync(root);
  const file = fs.realpathSync(target);
  const relative = path.relative(base, file);
  if (!relative || relative === '..' || relative.startsWith('../')) {
    throw new Error('目标不在当前工作区');
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() && !stat.isDirectory()) throw new Error('文件类型无效');
  return { file, directory: stat.isDirectory() };
}

export function readDirEntries(dirPath: string): TreeNode[] {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  const nodes: TreeNode[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      nodes.push({ name: entry.name, path: full, isDir: true, ext: '', supported: true });
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      nodes.push({
        name: entry.name,
        path: full,
        isDir: false,
        ext,
        supported: SUPPORTED_EXTS.has(ext),
      });
    }
  }
  nodes.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  return nodes;
}

export function searchWorkspaceFiles(rootPath: string, query: string, limit = 50): Array<TreeNode & { rel: string; mtime: number }> {
  if (!rootPath || !fs.existsSync(rootPath)) return [];
  const q = query.trim().toLowerCase();
  const out: Array<TreeNode & { rel: string; mtime: number }> = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 5 || out.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      if (entry.name.startsWith('.') || IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUPPORTED_EXTS.has(ext)) continue;
        const rel = path.relative(rootPath, full);
        if (!q || entry.name.toLowerCase().includes(q) || rel.toLowerCase().includes(q)) {
          let mtime = 0;
          try { mtime = fs.statSync(full).mtimeMs; } catch {}
          out.push({ name: entry.name, path: full, rel, isDir: false, ext, supported: true, mtime });
        }
      }
    }
  };
  walk(rootPath, 0);
  out.sort((a, b) => b.mtime - a.mtime);
  return out;
}

interface TreePosition {
  rootPath: string;
  expanded: string[];
  scrollTop: number;
  filePath: string;
}

const historyKey = 'treePositions';
const historyLimit = 20;

export function isDirectory(dir?: string) {
  try {
    return !!dir && fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

export async function createTreeHistory(context: any) {
  const storage = context.storage.local;
  const saved = await storage.get(historyKey, []);
  let positions: TreePosition[] = Array.isArray(saved) ? saved.filter(p =>
    p && typeof p.rootPath === 'string' && Array.isArray(p.expanded)
  ) : [];
  let writing = Promise.resolve();

  function remember(position: TreePosition) {
    positions = [position, ...positions.filter(p => p.rootPath !== position.rootPath)].slice(0, historyLimit);
    const snapshot = positions;
    writing = writing.then(async () => {
      if (snapshot === positions) await storage.set(historyKey, snapshot);
    }).catch(err => context.logger.warn(`保存目录位置失败: ${err.message}`));
    return writing;
  }

  function restore(rootPath: string) {
    const previous = positions.find(p => p.rootPath === rootPath);
    const expanded = new Set(previous?.expanded);
    const dirCache: Record<string, TreeNode[]> = {};
    const pending = [rootPath];
    let filePath = '';
    // 只沿实际存在且已展开的目录读取，不直接访问历史中的子路径。
    for (const dir of pending) {
      const entries = readDirEntries(dir);
      dirCache[dir] = entries;
      for (const entry of entries) {
        if (entry.isDir && expanded.has(entry.path)) pending.push(entry.path);
        if (!entry.isDir && entry.path === previous?.filePath) filePath = entry.path;
      }
    }
    const position = { rootPath, expanded: pending.slice(1), scrollTop: previous?.scrollTop || 0, filePath };
    return { position, dirCache };
  }

  return { remember, restore, lastRoot: () => positions[0]?.rootPath, flush: () => writing };
}
