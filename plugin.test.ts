/**
 * [INPUT]: Bun 测试工具、临时工作区与本地引擎。
 * [OUTPUT]: 验证路径边界、目录恢复、版本隔离和并发请求。
 * [POS]: 从宿主服务边界验证插件，不依赖 Alma 界面。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { afterEach, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createTreeHistory, resolveTreeTarget } from './tree';
import { createPreviewService } from './preview';

const roots: string[] = [];

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'annotator-test-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

test('外部打开保留特殊字符，拒绝越界链接和失效路径', () => {
  const root = workspace();
  const other = workspace();
  const file = path.join(root, "文档 ' & $.txt");
  fs.writeFileSync(file, '');
  expect(resolveTreeTarget(root, file)).toEqual({ file: fs.realpathSync(file), directory: false });
  const link = path.join(root, 'link');
  fs.symlinkSync(other, link);
  for (const target of [root, other, link, 'relative', path.join(root, 'missing')]) {
    expect(() => resolveTreeTarget(root, target)).toThrow();
  }
});

function storageContext() {
  const values = new Map<string, unknown>();
  const local = {
    get: async (key: string, fallback: unknown) => values.get(key) ?? fallback,
    set: async (key: string, value: unknown) => values.set(key, structuredClone(value)),
  };
  return { storage: { local }, logger: { warn: (message: string) => { throw new Error(message); } } };
}

test('按工作区恢复多层目录、选中文件和滚动位置', async () => {
  const context = storageContext();
  const rootPath = workspace();
  const expanded = [path.join(rootPath, '资料'), path.join(rootPath, '资料', '讲义')];
  fs.mkdirSync(expanded[1], { recursive: true });
  const filePath = path.join(expanded[1], '课件.pptx');
  fs.writeFileSync(filePath, '');
  const position = { rootPath, expanded, filePath, scrollTop: 240 };
  const history = await createTreeHistory(context);
  const other = workspace();
  await history.remember(position);
  await history.remember({ rootPath: other, expanded: [], filePath: '', scrollTop: 0 });
  const restored = await createTreeHistory(context);
  expect(restored.lastRoot()).toBe(other);
  expect(restored.restore(rootPath).position).toEqual(position);
  fs.renameSync(expanded[1], path.join(expanded[0], '新讲义'));
  const next = restored.restore(rootPath);
  expect(next.position.expanded).toEqual([expanded[0]]);
  expect(next.position.filePath).toBe('');
  expect(next.dirCache[expanded[0]][0].name).toBe('新讲义');
});

test('快速收起目录后只恢复最后一次位置，不遍历历史中无效的路径', async () => {
  const context = storageContext();
  const history = await createTreeHistory(context);
  const rootPath = workspace();
  const dir = path.join(rootPath, '资料');
  fs.mkdirSync(dir);
  const position = { rootPath, expanded: [dir], filePath: '', scrollTop: 64 };
  void history.remember(position);
  void history.remember({ ...position, expanded: [workspace()], scrollTop: 0 });
  await history.flush();
  const restored = await createTreeHistory(context);
  expect(Object.keys(restored.restore(rootPath).dirCache)).toEqual([rootPath]);
  expect(restored.restore(rootPath).position.scrollTop).toBe(0);
});

test('同版本共享解析请求，内容变更后重新读取', async () => {
  const dir = workspace();
  const engine = createPreviewService(path.join(import.meta.dir, 'doc_engine'), dir);
  const file = path.join(dir, '记录.txt');
  fs.writeFileSync(file, '第一版');
  const first = engine.parse(file, '', 'auto');
  expect(engine.parse(file, '', 'auto')).toBe(first);
  const parsed = await first;
  fs.writeFileSync(file, '第二版已更新');
  const updated = await engine.parse(file, '', 'auto');
  expect(updated.sig).not.toBe(parsed.sig);
  expect(updated.lines[0]).toBe('第二版已更新');
});
