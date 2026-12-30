/**
 * [INPUT]: doc_engine、系统快速查看与文档路径。
 * [OUTPUT]: 提供文档解析、预览图、单页与缩略图。
 * [POS]: 宿主的渲染服务。合并相同版本的并发请求。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

interface PagedDocument {
  sig: string;
  pdfPath: string;
  cacheDir: string;
  pages: { page: number }[];
}

export function createPreviewService(engineBin: string, cacheRoot: string) {
  const jobs = new Map<string, Promise<any>>();
  const profile = path.join(cacheRoot, 'office-profile');
  let profileBusy = false;

  function invoke(args: string[], version = '') {
    const key = JSON.stringify([args, version]);
    const pending = jobs.get(key);
    if (pending) return pending;
    const env = { ...process.env };
    delete env.ALMA_DOC_LO_PROFILE;
    const office = args[0] === 'parse' && (/\.(pptx?|doc)$/i.test(args[1]) || args[4] === 'visual');
    const reuse = office && !profileBusy;
    if (reuse) {
      fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
      env.ALMA_DOC_LO_PROFILE = pathToFileURL(profile).href;
      profileBusy = true;
    }
    const job = run(engineBin, args, {
      env,
      maxBuffer: 64 * 1024 * 1024, timeout: args[0] === 'parse' ? 180000 : 60000,
    }).then(({ stdout }) => {
      const result = JSON.parse(stdout);
      if (!result.ok) throw new Error(result.error || '文档解析失败');
      return result;
    }).finally(() => {
      jobs.delete(key);
      if (reuse) profileBusy = false;
    });
    jobs.set(key, job);
    return job;
  }

  function parse(file: string, soffice: string, mode: string) {
    const stat = fs.statSync(file, { bigint: true });
    return invoke(['parse', file, cacheRoot, soffice, mode], `${stat.size}:${stat.mtimeNs}`);
  }

  function page(doc: PagedDocument, number: number, thumbs = false) {
    return invoke([thumbs ? 'thumbs' : 'page', doc.pdfPath, doc.cacheDir, String(number)]);
  }

  function prefetch(doc: PagedDocument, number: number) {
    if (number <= doc.pages.length) void page(doc, number).catch(() => {});
  }

  return { parse, page, prefetch };
}

async function embeddedCover(file: string, signal: AbortSignal) {
  if (!/\.pptx$/i.test(file)) return;
  try {
    const { stdout } = await run('/usr/bin/unzip', [
      '-p', file, 'docProps/thumbnail.*',
    ], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024, timeout: 700, signal });
    if (stdout.length < 8) return;
    const mime = stdout.readUInt16BE(0) === 0xffd8 ? 'jpeg' :
      stdout.readUInt32BE(0) === 0x89504e47 ? 'png' : '';
    if (mime) return 'data:image/' + mime + ';base64,' + stdout.toString('base64');
  } catch {
    // 未保存封面的演示稿交给快速查看。
  }
}

// 缓存命中时通常会在定时器触发前完成，避免额外启动系统进程。
export function scheduleCover(file: string, show: (image: string) => void) {
  if (!/\.pptx?$/i.test(file) || process.platform !== 'darwin') return;
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(async () => {
    let dir: string | undefined;
    try {
      const cover = await embeddedCover(file, signal);
      if (signal.aborted) return;
      if (cover) {
        show(cover);
        return;
      }
      dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'alma-cover-'));
      await run('/usr/bin/nice', ['-n', '10', '/usr/bin/qlmanage', '-t', '-s', '960', '-o', dir, file], { timeout: 6000, signal });
      const data = await fs.promises.readFile(path.join(dir, path.basename(file) + '.png'));
      if (!signal.aborted && data.length) show('data:image/png;base64,' + data.toString('base64'));
    } catch {
      // 快速查看无法生成封面时，仍由原生引擎返回完整页面。
    } finally {
      if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }, 80);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}
