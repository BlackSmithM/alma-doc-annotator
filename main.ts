/**
 * [INPUT]: Alma 插件上下文、文件树、预览服务和 macOS 打开方式。
 * [OUTPUT]: 导出 activate，注册面板、命令与工具。
 * [POS]: 宿主入口。把面板消息路由到本地服务。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { createTreeHistory, isDirectory, readDirEntries, resolveTreeTarget, searchWorkspaceFiles } from './tree';
import { createPreviewService, scheduleCover } from './preview';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const chooseApp = `
try
  set selectedApp to choose application with prompt "选择打开文件的应用程序" as alias
  return POSIX path of selectedApp
on error number -128
  return ""
end try`;

async function openTreeTarget(root: string, target: string, action: string) {
  const { file, directory } = resolveTreeTarget(root, target);
  if (action === 'reveal') {
    await execFileAsync('/usr/bin/open', ['-R', file]);
  } else if (action === 'open') {
    await execFileAsync('/usr/bin/open', directory ? ['-a', 'Finder', file] : [file]);
  } else if (action === 'choose' && !directory) {
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', chooseApp]);
    const app = stdout.trim();
    if (app) await execFileAsync('/usr/bin/open', ['-a', app, file]);
  }
}

const DOC_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>' +
  '<polyline points="14 2 14 8 20 8"/>' +
  '<path d="M9 13h6"/>' +
  '<path d="M9 17h4"/>' +
  '</svg>';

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
    if (!w?.path || w.archivedAt || !isDirectory(w.path)) continue;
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
  const panelHtml = fs.readFileSync(htmlPath, 'utf-8').replace(
    /<script src="(panel\/[a-z]+\.js)"><\/script>/g,
    (_, script) => `<script>\n${fs.readFileSync(path.join(context.extensionPath, script), 'utf8')}\n</script>`
  );
  const history = await createTreeHistory(context);
  const preview = createPreviewService(engineBin, cacheRoot);
  let openId = 0;
  let treeId = 0;
  let pendingToolDoc: any = null;
  let cancelCover: (() => void) | undefined;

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

  function toggleBrowser() {
    pendingToolDoc = null;
    panel.toggle();
    panel.postMessage({ type: 'browse' });
  }

  const toolbarBtn = context.ui.createToolbarButton({
    id: 'open-annotator',
    icon: DOC_ICON_SVG,
    tooltip: '文档预览与批注 (Word / Excel / PPT / PDF)',
    priority: 20,
    onClick: ({ threadId }: { threadId?: string } = {}) => {
      if (threadId) lastThreadId = threadId;
      toggleBrowser();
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
    const remembered = preferredRoot || history.lastRoot();
    let rootPath = remembered && isDirectory(remembered) ? remembered : undefined;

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
    if (!rootPath && activeRootPath && isDirectory(activeRootPath)) {
      rootPath = activeRootPath;
    }
    if (!rootPath && isDirectory(context.workspace?.rootPath)) {
      rootPath = context.workspace.rootPath;
    }
    if (!rootPath && workspaces.length > 0) {
      rootPath = workspaces[0].path;
    }
    if (!rootPath) {
      rootPath = os.homedir();
    }

    const annMap = await getAllAnnotationsMap();
    const annCounts: Record<string, number> = {};
    for (const [k, v] of Object.entries(annMap)) {
      if (v.length) annCounts[k] = v.length;
    }
    return { rootPath, workspaces, annCounts, ...history.restore(rootPath) };
  }

  async function updateTree(init: boolean, preferredRoot?: string, reveal?: string) {
    const id = ++treeId;
    const ws = await resolveWorkspaceState(preferredRoot);
    if (id !== treeId) return;
    activeRootPath = ws.rootPath;
    if (preferredRoot) void history.remember(ws.position);
    const doc = init ? pendingToolDoc : null;
    const annotations = doc ? await getAnnotationsForFile(doc.path) : [];
    if (id !== treeId) return;
    panel.postMessage({
      type: init ? 'init' : 'treeRoot', ...ws, reveal,
      doc: doc === pendingToolDoc ? doc : null, annotations,
    });
  }

  async function openAndPushDocument(filePath: string, renderMode = 'auto', showPanel = false) {
    const id = ++openId;
    const target = filePath.startsWith('~/') ? path.join(os.homedir(), filePath.slice(2)) : filePath;
    const resolved = path.resolve(activeRootPath || context.workspace?.rootPath || os.homedir(), target);
    cancelCover?.();
    cancelCover = undefined;
    if (!showPanel) {
      cancelCover = scheduleCover(resolved, image => {
        if (id === openId) panel.postMessage({ type: 'cover', image, filePath });
      });
    }
    try {
      const doc = await preview.parse(resolved, resolveSofficePath(context), renderMode);
      const annotations = await getAnnotationsForFile(doc.path);
      if (id !== openId) return { ok: false, cancelled: true };
      currentDoc = doc;
      pendingToolDoc = showPanel ? doc : null;
      if (showPanel) panel.show();
      panel.postMessage({ type: 'docLoaded', doc, annotations });
      if (doc.kind === 'pages') preview.prefetch(doc, 2);
      await refreshStatusBar();
      return { ok: true, path: doc.path, kind: doc.kind, name: doc.name, annotationCount: annotations.length };
    } catch (err: any) {
      if (id !== openId) return { ok: false, cancelled: true };
      const msg = err?.message || String(err);
      context.logger.error(`Failed to parse ${filePath}: ${msg}`);
      panel.postMessage({ type: 'docError', error: msg });
      return { ok: false, error: msg };
    } finally {
      if (id === openId) cancelCover?.();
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
      await updateTree(true);
    } else if (msg.type === 'displayed') {
      if (pendingToolDoc?.sig === msg.sig) pendingToolDoc = null;
    } else if (msg.type === 'setRoot') {
      await updateTree(false, msg.rootPath, msg.reveal);
    } else if (msg.type === 'treePosition') {
      if (msg.rootPath !== activeRootPath || !activeRootPath || !Array.isArray(msg.expanded)) return;
      await history.remember({
        rootPath: activeRootPath, expanded: msg.expanded,
        scrollTop: Math.max(0, Number(msg.scrollTop) || 0), filePath: msg.filePath || '',
      });
    } else if (msg.type === 'expandDir') {
      if (msg.rootPath !== activeRootPath) return;
      if (!activeRootPath || !path.resolve(msg.dirPath).startsWith(path.join(activeRootPath, '/'))) return;
      const entries = readDirEntries(msg.dirPath);
      panel.postMessage({ type: 'dirEntries', rootPath: activeRootPath, dirPath: msg.dirPath, entries });
    } else if (msg.type === 'searchTree') {
      if (msg.rootPath !== activeRootPath) return;
      const results = searchWorkspaceFiles(activeRootPath || '', msg.query || '');
      panel.postMessage({ type: 'searchResults', rootPath: activeRootPath, query: msg.query || '', results });
    } else if (msg.type === 'treeAction') {
      if (!activeRootPath || msg.rootPath !== activeRootPath) return;
      try {
        await openTreeTarget(activeRootPath, msg.target, msg.action);
      } catch (err: any) {
        context.logger.warn(`文件树操作失败: ${err.message}`);
        const error = err.code === 'ENOENT' ? '文件已移动或删除，请刷新目录' : '无法打开，请检查访问权限或换一个应用';
        panel.postMessage({ type: 'treeActionError', error });
      }
    } else if (msg.type === 'openFile') {
      await openAndPushDocument(msg.filePath, msg.renderMode || 'auto');
    } else if (msg.type === 'getPage' || msg.type === 'getThumbs') {
      const doc = currentDoc;
      const page = Number(msg.page);
      if (doc?.kind !== 'pages' || msg.sig !== doc.sig || !Number.isInteger(page) || !doc.pages[page - 1]) return;
      const thumbs = msg.type === 'getThumbs';
      try {
        const result = await preview.page(doc, page, thumbs);
        if (doc !== currentDoc) return;
        if (thumbs) {
          panel.postMessage({ type: 'thumbnails', sig: doc.sig, page, items: result.items });
        } else {
          panel.postMessage({ type: 'pageImage', sig: doc.sig, page, image: result.image, blocks: result.blocks });
          preview.prefetch(doc, page + 1);
        }
      } catch (err: any) {
        context.logger.warn(`渲染第 ${page} 页失败: ${err.message}`);
        if (doc === currentDoc) panel.postMessage({ type: 'pageError', sig: doc.sig, page, thumbs });
      }
    } else if (msg.type === 'saveAnnotations') {
      await saveAnnotationsForFile(msg.filePath, msg.annotations || []);
    } else if (msg.type === 'sendAnnotations') {
      const res = await sendAnnotationsToChat(msg.filePath, msg.annotations || [], !!msg.clearAfter);
      panel.postMessage({ type: 'sendResult', ...res });
    }
  });

  const threadSub = context.events.on('thread.activated', async (input: any) => {
    if (!input?.threadId) return;
    lastThreadId = input.threadId;
    if (activeRootPath && !history.lastRoot()) await updateTree(false);
  });

  // Register Commands
  const cmdOpenPanel = context.commands.register('openPanel', {
    title: '打开文档预览与批注面板',
    handler: async () => {
      toggleBrowser();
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
      openId++;
      treeId++;
      cancelCover?.();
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
      return history.flush();
    },
  };
}
