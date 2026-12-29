import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DOC_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>' +
  '<polyline points="14 2 14 8 20 8"/>' +
  '<path d="M9 13h6"/>' +
  '<path d="M9 17h4"/>' +
  '</svg>';

const SUPPORTED_EXTS = new Set([
  '.pptx', '.ppt', '.docx', '.doc', '.xlsx', '.xlsm', '.csv', '.tsv', '.pdf', '.md', '.markdown', '.txt',
]);

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', '.cache', '.DS_Store',
]);

interface AnnotationItem {
  id: string;
  location: string;
  quote: string;
  comment: string;
  anchor?: Record<string, any>;
  createdAt?: number;
}

interface WorkspaceEntry {
  id: string;
  name: string;
  path: string;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  ext: string;
  supported: boolean;
  mtime: number;
}

function getAlmaBaseUrl(): string {
  return `http://127.0.0.1:${process.env.ALMA_PORT || 23001}`;
}

function resolveSofficePath(context: any): string {
  const configured = (context.settings?.get?.('sofficePath', '') || '').trim();
  if (configured && fs.existsSync(configured)) return configured;
  const fallback = '/Applications/LibreOffice.app/Contents/MacOS/soffice';
  return fs.existsSync(fallback) ? fallback : '';
}

function resolveAlmaCli(): string {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.local/bin/alma'),
    '/usr/local/bin/alma',
    '/opt/homebrew/bin/alma',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'alma';
}

async function fetchJson(url: string): Promise<any> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchWorkspaces(): Promise<WorkspaceEntry[]> {
  const data = await fetchJson(`${getAlmaBaseUrl()}/api/workspaces`);
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: WorkspaceEntry[] = [];
  for (const w of data) {
    if (!w?.path || w.archivedAt || !fs.existsSync(w.path)) continue;
    if (seen.has(w.path)) continue;
    seen.add(w.path);
    out.push({
      id: w.id,
      name: w.name || path.basename(w.path),
      path: w.path,
    });
  }
  return out;
}

function readDirEntries(dirPath: string): TreeNode[] {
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
    let mtime = 0;
    try {
      mtime = fs.statSync(full).mtimeMs;
    } catch {
      continue;
    }
    if (entry.isDirectory()) {
      nodes.push({ name: entry.name, path: full, isDir: true, ext: '', supported: true, mtime });
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      nodes.push({
        name: entry.name,
        path: full,
        isDir: false,
        ext,
        supported: SUPPORTED_EXTS.has(ext),
        mtime,
      });
    }
  }
  nodes.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  return nodes;
}

function searchWorkspaceFiles(rootPath: string, query: string, limit = 50): Array<TreeNode & { rel: string }> {
  if (!rootPath || !fs.existsSync(rootPath)) return [];
  const q = query.trim().toLowerCase();
  const out: Array<TreeNode & { rel: string }> = [];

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

function formatAnnotationsPrompt(filePath: string, annotations: AnnotationItem[]): string {
  const lines: string[] = [
    `请根据以下文档批注修改文件：`,
    `- 目标文件：\`${filePath}\``,
    '',
    `批注列表（共 ${annotations.length} 条）：`,
  ];

  annotations.forEach((ann, idx) => {
    lines.push(`${idx + 1}. **位置**：${ann.location}`);
    if (ann.quote) {
      const cleanQuote = ann.quote.replace(/\s+/g, ' ').trim();
      lines.push(`   - **选中内容**：${cleanQuote}`);
    }
    lines.push(`   - **修改意见**：${ann.comment}`);
  });

  lines.push('');
  lines.push('请逐条落实上述修改并保留原有文档格式与结构；修改完成后简要汇报每条批注的处理结果，并可调用 `doc-annotator` 的 `open_document` 工具刷新右侧预览面板。');
  return lines.join('\n');
}

export async function activate(context: any) {
  const engineBin = path.join(context.extensionPath, 'doc_engine');
  const htmlPath = path.join(context.extensionPath, 'panel.html');
  const cacheRoot = path.join(context.storagePath || path.join(os.tmpdir(), 'alma-doc-annotator'), 'cache');
  const panelHtml = fs.readFileSync(htmlPath, 'utf-8');

  let currentDoc: any = null;
  let lastThreadId: string | undefined;
  let activeRootPath: string | undefined;

  const panel = context.ui.createPanel({
    id: 'viewer',
    title: '文档批注',
    icon: DOC_ICON_SVG,
    html: panelHtml,
  });

  const statusItem = context.ui.createStatusBarItem({
    id: 'ann-status',
    alignment: 'right',
    priority: 15,
  });
  statusItem.icon = DOC_ICON_SVG;
  statusItem.text = '文档批注';
  statusItem.tooltip = '打开文档预览与批注面板';
  statusItem.command = `${context.id}.openPanel`;
  statusItem.show();

  const toolbarBtn = context.ui.createToolbarButton({
    id: 'open-annotator',
    icon: DOC_ICON_SVG,
    tooltip: '文档预览与批注 (Word / Excel / PPT / PDF)',
    priority: 20,
    onClick: ({ threadId }: { threadId?: string } = {}) => {
      if (threadId) lastThreadId = threadId;
      panel.toggle();
    },
  });

  async function getAllAnnotationsMap(): Promise<Record<string, AnnotationItem[]>> {
    return (await context.storage.local.get('annotationsByFile', {})) || {};
  }

  async function getAnnotationsForFile(filePath: string): Promise<AnnotationItem[]> {
    const map = await getAllAnnotationsMap();
    return map[filePath] || [];
  }

  async function saveAnnotationsForFile(filePath: string, annotations: AnnotationItem[]) {
    const map = await getAllAnnotationsMap();
    if (annotations.length === 0) {
      delete map[filePath];
    } else {
      map[filePath] = annotations;
    }
    await context.storage.local.set('annotationsByFile', map);
    await refreshStatusBar();
  }

  async function refreshStatusBar() {
    const map = await getAllAnnotationsMap();
    const total = currentDoc?.path
      ? (map[currentDoc.path]?.length || 0)
      : Object.values(map).reduce((sum, list) => sum + list.length, 0);
    statusItem.text = total > 0 ? `批注: ${total}` : '文档批注';
    statusItem.tooltip = total > 0
      ? `当前有 ${total} 条待发送批注，点击打开文档批注面板`
      : '打开文档预览与批注面板';
  }

  async function resolveActiveThreadId(): Promise<string | undefined> {
    try {
      const active = await context.chat?.getActiveThread?.();
      if (active?.id) return active.id;
    } catch {
      // ignore
    }
    if (lastThreadId) return lastThreadId;
    try {
      const threads = await context.chat?.listThreads?.();
      if (Array.isArray(threads) && threads.length > 0 && threads[0]?.id) {
        return threads[0].id;
      }
    } catch {
      // ignore
    }
    return undefined;
  }

  async function resolveWorkspaceState(preferredRoot?: string) {
    const workspaces = await fetchWorkspaces();
    let rootPath = preferredRoot && fs.existsSync(preferredRoot) ? preferredRoot : undefined;

    if (!rootPath) {
      const tid = await resolveActiveThreadId();
      if (tid) {
        const threadMeta = await fetchJson(`${getAlmaBaseUrl()}/api/threads/${tid}`);
        const wsId = threadMeta?.workspaceId || threadMeta?.artifactWorkspaceId;
        if (wsId) {
          const matched = workspaces.find((w) => w.id === wsId);
          if (matched) rootPath = matched.path;
        }
      }
    }
    if (!rootPath && activeRootPath && fs.existsSync(activeRootPath)) {
      rootPath = activeRootPath;
    }
    if (!rootPath && context.workspace?.rootPath && fs.existsSync(context.workspace.rootPath)) {
      rootPath = context.workspace.rootPath;
    }
    if (!rootPath && workspaces.length > 0) {
      rootPath = workspaces[0].path;
    }
    if (!rootPath) {
      rootPath = os.homedir();
    }

    activeRootPath = rootPath;
    const entries = readDirEntries(rootPath);
    const annMap = await getAllAnnotationsMap();
    const annCounts: Record<string, number> = {};
    for (const [k, v] of Object.entries(annMap)) {
      if (v.length) annCounts[k] = v.length;
    }
    return { rootPath, workspaces, entries, annCounts };
  }

  function prefetchPageInBackground(pdfPath: string | undefined, cacheDir: string | undefined, pageNum: number, totalPages: number) {
    if (!pdfPath || !cacheDir || pageNum < 1 || pageNum > totalPages) return;
    execFile(engineBin, ['page', pdfPath, cacheDir, String(pageNum)], { maxBuffer: 16 * 1024 * 1024, timeout: 30000 }, () => {
      // silent background warmup into disk cache
    });
  }

  async function parseDocument(filePath: string, renderMode = 'auto') {
    const resolved = path.isAbsolute(filePath)
      ? filePath
      : path.resolve(activeRootPath || context.workspace?.rootPath || os.homedir(), filePath);
    const sofficePath = resolveSofficePath(context);

    context.logger.info(`Parsing document via Blood doc_engine: ${resolved} (mode=${renderMode})`);
    const { stdout } = await execFileAsync(
      engineBin,
      ['parse', resolved, cacheRoot, sofficePath, renderMode],
      { maxBuffer: 64 * 1024 * 1024, timeout: 180000 }
    );

    const parsed = JSON.parse(stdout);
    if (!parsed.ok) {
      throw new Error(parsed.error || '文档解析失败');
    }
    currentDoc = parsed;
    if (parsed.kind === 'pages' && parsed.totalPages > 1) {
      prefetchPageInBackground(parsed.pdfPath, parsed.cacheDir, 2, parsed.totalPages);
    }
    return parsed;
  }

  async function renderPageOnDemand(pdfPath: string, cacheDir: string, pageNum: number) {
    const { stdout } = await execFileAsync(
      engineBin,
      ['page', pdfPath, cacheDir, String(pageNum)],
      { maxBuffer: 32 * 1024 * 1024, timeout: 60000 }
    );
    const res = JSON.parse(stdout);
    if (!res.ok) {
      throw new Error(res.error || `渲染第 ${pageNum} 页失败`);
    }
    if (currentDoc?.kind === 'pages' && currentDoc.totalPages) {
      prefetchPageInBackground(pdfPath, cacheDir, pageNum + 1, currentDoc.totalPages);
    }
    return res;
  }

  async function openAndPushDocument(filePath: string, renderMode = 'auto', showPanel = false) {
    try {
      const doc = await parseDocument(filePath, renderMode);
      const annotations = await getAnnotationsForFile(doc.path);
      if (showPanel) panel.show();
      panel.postMessage({ type: 'docLoaded', doc, annotations });
      await refreshStatusBar();
      return { ok: true, path: doc.path, kind: doc.kind, name: doc.name, annotationCount: annotations.length };
    } catch (err: any) {
      const msg = err?.message || String(err);
      context.logger.error(`Failed to parse ${filePath}: ${msg}`);
      panel.postMessage({ type: 'docError', error: msg });
      return { ok: false, error: msg };
    }
  }

  async function sendAnnotationsToChat(filePath: string, annotations: AnnotationItem[], clearAfter: boolean) {
    if (!annotations.length) {
      return { ok: false, error: '没有可发送的批注' };
    }
    const threadId = await resolveActiveThreadId();
    if (!threadId) {
      return { ok: false, error: '未找到当前活跃对话，请先在一个对话窗口中打开本面板' };
    }

    const prompt = formatAnnotationsPrompt(filePath, annotations);
    const almaCli = resolveAlmaCli();
    try {
      await execFileAsync(almaCli, ['thread', 'send', threadId, prompt], {
        timeout: 30000,
        env: {
          ...process.env,
          PATH: `${path.join(os.homedir(), '.local/bin')}:/usr/local/bin:/opt/homebrew/bin:${process.env.PATH || ''}`,
        },
      });

      if (clearAfter) {
        await saveAnnotationsForFile(filePath, []);
      }
      context.ui.showNotification(`已发送 ${annotations.length} 条批注给当前对话执行修改`, { type: 'success' });
      return { ok: true, cleared: clearAfter, message: `已发送 ${annotations.length} 条批注，AI 正在处理修改` };
    } catch (err: any) {
      const errMsg = err?.stderr || err?.message || String(err);
      context.logger.error(`alma thread send failed: ${errMsg}`);
      context.ui.showError(`发送批注失败: ${errMsg}`);
      return { ok: false, error: `发送失败: ${errMsg}` };
    }
  }

  const msgSub = panel.onMessage(async (msg: any) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'ready') {
      const wsState = await resolveWorkspaceState();
      const annotations = currentDoc?.path ? await getAnnotationsForFile(currentDoc.path) : [];
      panel.postMessage({ type: 'init', ...wsState, doc: currentDoc, annotations });
      await refreshStatusBar();
    } else if (msg.type === 'setRoot') {
      const wsState = await resolveWorkspaceState(msg.rootPath);
      panel.postMessage({ type: 'treeRoot', ...wsState });
    } else if (msg.type === 'expandDir') {
      const entries = readDirEntries(msg.dirPath);
      panel.postMessage({ type: 'dirEntries', dirPath: msg.dirPath, entries });
    } else if (msg.type === 'searchTree') {
      const results = searchWorkspaceFiles(msg.rootPath || activeRootPath || '', msg.query || '');
      panel.postMessage({ type: 'searchResults', query: msg.query || '', results });
    } else if (msg.type === 'openFile') {
      await openAndPushDocument(msg.filePath, msg.renderMode || 'auto', false);
    } else if (msg.type === 'getPage') {
      try {
        const pdfPath = msg.pdfPath || currentDoc?.pdfPath;
        const dir = msg.cacheDir || currentDoc?.cacheDir;
        const pageNum = Number(msg.page);
        if (pdfPath && dir && Number.isInteger(pageNum) && pageNum >= 1) {
          const rendered = await renderPageOnDemand(pdfPath, dir, pageNum);
          // Sync blocks into currentDoc cache so panel reload preserves them
          if (currentDoc?.pages && currentDoc.pages[pageNum - 1]) {
            currentDoc.pages[pageNum - 1].blocks = rendered.blocks || [];
            currentDoc.pages[pageNum - 1].blocksLoaded = true;
          }
          panel.postMessage({
            type: 'pageImage',
            sig: msg.sig || currentDoc?.sig,
            page: pageNum,
            image: rendered.image,
            blocks: rendered.blocks || [],
          });
        }
      } catch (err: any) {
        context.logger.error(`Failed to render page on demand: ${err?.message || err}`);
      }
    } else if (msg.type === 'saveAnnotations') {
      await saveAnnotationsForFile(msg.filePath, msg.annotations || []);
    } else if (msg.type === 'sendAnnotations') {
      const res = await sendAnnotationsToChat(msg.filePath, msg.annotations || [], !!msg.clearAfter);
      panel.postMessage({ type: 'sendResult', ...res });
    }
  });

  // Sync file tree when user switches threads
  const threadSub = context.events.on('thread.activated', async (input: any) => {
    if (input?.threadId) {
      lastThreadId = input.threadId;
      const wsState = await resolveWorkspaceState();
      panel.postMessage({ type: 'treeRoot', ...wsState });
    }
  });

  // Register Commands
  const cmdOpenPanel = context.commands.register('openPanel', {
    title: '打开文档预览与批注面板',
    handler: async () => {
      panel.toggle();
      return { ok: true };
    },
  });

  const cmdOpenFile = context.commands.register('openFile', {
    title: '打开指定文档进行预览与批注',
    handler: async (filePath?: string) => {
      const target = filePath || (await context.ui.showInputBox({
        title: '打开文档预览',
        prompt: '请输入要预览的 Word / Excel / PPT / PDF / Markdown 文件路径',
        placeholder: '/path/to/file.pptx',
      }));
      if (!target) return { cancelled: true };
      return await openAndPushDocument(target, 'auto', true);
    },
  });

  // Register AI Tools
  const toolOpen = context.tools.register('open_document', {
    description: '在 Alma 右侧的「文档批注」面板中打开或刷新指定路径的 Office/PDF/Markdown 文件，让用户直接预览并提出批注。',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: '要打开或刷新的文件绝对路径（或相对当前工作区路径）' },
        renderMode: {
          type: 'string',
          enum: ['auto', 'visual'],
          description: '可选。auto 为默认模式（Word 流式可划词、PPT/PDF 视觉页）；visual 强制以视觉分页模式渲染 Word。',
        },
      },
      required: ['filePath'],
    },
    execute: async (params: { filePath: string; renderMode?: string }) => {
      return await openAndPushDocument(params.filePath, params.renderMode || 'auto', true);
    },
  });

  const toolGetAnns = context.tools.register('get_annotations', {
    description: '读取用户在文档批注面板中暂存的待处理批注列表。',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: '可选，指定文件路径；留空则返回当前打开文档或全部待处理批注' },
      },
    },
    execute: async (params: { filePath?: string }) => {
      const map = await getAllAnnotationsMap();
      if (params?.filePath) {
        const resolved = path.resolve(params.filePath);
        return { filePath: resolved, annotations: map[resolved] || [] };
      }
      if (currentDoc?.path) {
        return { filePath: currentDoc.path, annotations: map[currentDoc.path] || [] };
      }
      return { allAnnotations: map };
    },
  });

  const toolResolve = context.tools.register('resolve_annotations', {
    description: '在完成按批注修改文档后，清空该文件的待处理批注队列，并可选择立即刷新右侧预览面板。',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: '已完成修改的文件路径' },
        refreshPreview: { type: 'boolean', description: '是否立即刷新右侧预览面板（默认 true）' },
      },
      required: ['filePath'],
    },
    execute: async (params: { filePath: string; refreshPreview?: boolean }) => {
      const resolved = path.resolve(params.filePath);
      await saveAnnotationsForFile(resolved, []);
      panel.postMessage({ type: 'annotationsUpdated', filePath: resolved, annotations: [] });
      if (params.refreshPreview !== false) {
        return await openAndPushDocument(resolved, 'auto', true);
      }
      return { ok: true, filePath: resolved, cleared: true };
    },
  });

  await refreshStatusBar();
  context.logger.info('doc-annotator plugin activated');

  return {
    dispose() {
      msgSub.dispose();
      threadSub.dispose();
      cmdOpenPanel.dispose();
      cmdOpenFile.dispose();
      toolOpen.dispose();
      toolGetAnns.dispose();
      toolResolve.dispose();
      toolbarBtn.dispose();
      statusItem.dispose();
      panel.dispose();
    },
  };
}
