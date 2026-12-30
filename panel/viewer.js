/**
 * [INPUT]: 文档数据、页面图片与批注状态。
 * [OUTPUT]: 渲染正文，提供选区坐标和按需加载。
 * [POS]: 把各格式的选择操作传给批注控件。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
  btnRefresh.addEventListener('click', () => {
    if (state.doc) openFile(state.doc.path, state.renderMode);
  });
  btnMode.addEventListener('click', () => {
    state.selectMode = state.selectMode === 'text' ? 'box' : 'text';
    btnMode.classList.toggle('active', state.selectMode === 'box');
    btnMode.textContent = state.selectMode === 'box' ? '框选中' : '框选';
    const paper = document.querySelector('.doc-paper');
    if (paper) paper.classList.toggle('box-mode', state.selectMode === 'box');
    showToast(state.selectMode === 'box' ? '已切换为框选模式：拖拽拉框即可批注' : '已切换为划词模式：拖选文字即可批注');
  });
  btnVisual.addEventListener('click', () => {
    if (!state.doc) return;
    openFile(state.doc.path, state.renderMode === 'visual' ? 'auto' : 'visual');
  });
  btnFullScreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else {
        showToast('按 Cmd+Option+F 或点面板右上角 ⤢ 可占满整个 Alma 窗口');
      }
    } catch {
      showToast('按 Cmd+Option+F 或点面板右上角 ⤢ 可占满整个 Alma 窗口');
    }
  });

  function applyZoom() {
    const frame = $('pageFrame');
    const stage = $('stageCol');
    const btnFit = $('btnZoomFit');
    if (frame) frame.style.width = Math.round(state.zoom * 100) + '%';
    if (stage) stage.classList.toggle('zoomed', state.zoom > 1.01);
    if (btnFit) btnFit.textContent = Math.round(state.zoom * 100) + '%';
  }

  $('btnToggleThumbs').addEventListener('click', () => {
    state.thumbsOpen = !state.thumbsOpen;
    const col = $('thumbsCol');
    if (col) col.classList.toggle('hidden', !state.thumbsOpen);
    if (state.thumbsOpen) renderThumbs();
    $('btnToggleThumbs').classList.toggle('active', state.thumbsOpen);
  });
  $('btnPrevPage').addEventListener('click', () => {
    if (state.doc?.kind === 'pages' && state.currentPage > 1) { state.currentPage--; renderCurrentPage(); }
  });
  $('btnNextPage').addEventListener('click', () => {
    if (state.doc?.kind === 'pages' && state.currentPage < state.doc.pages.length) { state.currentPage++; renderCurrentPage(); }
  });
  $('btnZoomOut').addEventListener('click', () => { state.zoom = Math.max(0.6, +(state.zoom - 0.2).toFixed(2)); applyZoom(); });
  $('btnZoomIn').addEventListener('click', () => { state.zoom = Math.min(2.5, +(state.zoom + 0.2).toFixed(2)); applyZoom(); });
  $('btnZoomFit').addEventListener('click', () => { state.zoom = 1; applyZoom(); });

  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (state.loadingFile || state.treeOpen) return;
    if (state.doc?.kind === 'pages') {
      if (e.key === 'ArrowLeft' && state.currentPage > 1) { state.currentPage--; renderCurrentPage(); }
      else if (e.key === 'ArrowRight' && state.currentPage < state.doc.pages.length) { state.currentPage++; renderCurrentPage(); }
      else if ((e.metaKey || e.ctrlKey) && (e.key === '=' || e.key === '+')) { e.preventDefault(); state.zoom = Math.min(2.5, +(state.zoom + 0.2).toFixed(2)); applyZoom(); }
      else if ((e.metaKey || e.ctrlKey) && e.key === '-') { e.preventDefault(); state.zoom = Math.max(0.6, +(state.zoom - 0.2).toFixed(2)); applyZoom(); }
      else if ((e.metaKey || e.ctrlKey) && e.key === '0') { e.preventDefault(); state.zoom = 1; applyZoom(); }
    }
  });

  // Render document dispatcher
  function renderDocument() {
    const doc = state.doc;
    if (!doc) return;
    docTitle.textContent = doc.name;
    docTitle.title = doc.path;
    docTitle.classList.remove('muted');
    btnMode.style.display = doc.kind === 'docx' ? 'inline-flex' : 'none';
    btnVisual.style.display = (doc.ext === '.docx') ? 'inline-flex' : 'none';
    btnVisual.textContent = state.renderMode === 'visual' ? '文档版' : '视觉版';
    btnVisual.classList.toggle('active', state.renderMode === 'visual');
    pageControls.classList.toggle('show', doc.kind === 'pages');
    btnFullScreen.style.display = 'inline-flex';
    btnRefresh.style.display = 'inline-flex';

    thumbObserver?.disconnect();
    thumbObserver = null;
    pendingThumbs.clear();
    previewHost.innerHTML = '';
    previewHost.appendChild(loading);

    if (doc.kind === 'pages') {
      state.currentPage = Math.min(state.currentPage || 1, doc.pages.length || 1);
      renderPagesShell();
    } else if (doc.kind === 'docx') {
      renderDocx();
    } else if (doc.kind === 'sheet') {
      state.currentSheet = Math.min(state.currentSheet || 0, Math.max(0, (doc.sheets || []).length - 1));
      renderSheetShell();
    } else if (doc.kind === 'text') {
      renderText();
    } else if (doc.kind === 'pptx-text') {
      renderPptxFallback();
    }
    syncTreeVisibility();
    if (doc.kind !== 'pages') renderOverlays();
    updateCapsule();
    renderTree();
  }

  // 1. Pages Renderer (PPT / PDF / Visual Word)
  function renderPagesShell() {
    state.thumbsOpen = window.innerWidth >= 1050;
    $('btnToggleThumbs').classList.toggle('active', state.thumbsOpen);

    const layout = document.createElement('div');
    layout.className = 'pages-layout';
    layout.innerHTML = `
      <div class="thumbs-col ${state.thumbsOpen ? '' : 'hidden'}" id="thumbsCol"></div>
      <div class="stage-col" id="stageCol">
        <div class="page-frame" id="pageFrame">
          <img id="pageImg" />
          <div class="page-overlay" id="pageOverlay"></div>
        </div>
      </div>
    `;
    previewHost.insertBefore(layout, loading);

    // Cmd/Ctrl + Wheel smooth zoom on stage
    $('stageCol').addEventListener('wheel', (e) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      state.zoom = Math.max(0.6, Math.min(2.5, +(state.zoom + delta).toFixed(2)));
      applyZoom();
    }, { passive: false });

    renderCurrentPage();
    applyZoom();
  }

  const pendingThumbs = new Set();
  let thumbObserver;

  function observeThumbs(col, doc) {
    col.innerHTML = doc.pages.map(p => `
      <div class="thumb-item" data-page="${p.page}">
        <img alt="" width="${p.width}" height="${p.height}" />
        <span class="thumb-num">${p.page}</span><span class="thumb-dot" hidden></span>
      </div>`).join('');
    col.addEventListener('click', event => {
      const item = event.target.closest('.thumb-item');
      if (!item) return;
      state.currentPage = Number(item.dataset.page);
      renderCurrentPage();
    });
    thumbObserver = new IntersectionObserver(entries => {
      if (doc !== state.doc || !state.thumbsOpen) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const number = Number(entry.target.dataset.page);
        const start = number - (number - 1) % 12;
        if (doc.pages[number - 1].thumb || pendingThumbs.has(start)) continue;
        pendingThumbs.add(start);
        alma.postMessage({ type: 'getThumbs', sig: doc.sig, page: start });
      }
    }, { root: col, rootMargin: '120px 0px' });
    for (const item of col.children) thumbObserver.observe(item);
  }

  function renderThumbs() {
    const col = $('thumbsCol');
    if (!state.thumbsOpen || !col || state.doc?.kind !== 'pages') return;
    if (!col.children.length) observeThumbs(col, state.doc);
    const counts = new Map();
    for (const { anchor } of state.annotations) {
      if (anchor?.page) counts.set(anchor.page, (counts.get(anchor.page) || 0) + 1);
    }
    for (const item of col.children) {
      const page = Number(item.dataset.page);
      const dot = item.querySelector('.thumb-dot');
      dot.hidden = !counts.has(page);
      dot.textContent = counts.get(page) || '';
      if (item.classList.toggle('active', page === state.currentPage) && col.dataset.current !== String(page)) {
        item.scrollIntoView({ block: 'nearest' });
        col.dataset.current = page;
      }
    }
  }

  function receiveThumbs(msg) {
    pendingThumbs.delete(msg.page);
    const col = $('thumbsCol');
    for (const { page, thumb } of msg.items) {
      const item = col?.children[page - 1];
      if (!item || !thumb) continue;
      state.doc.pages[page - 1].thumb = thumb;
      item.querySelector('img').src = thumb;
      thumbObserver.unobserve(item);
    }
  }

  function renderCurrentPage() {
    const doc = state.doc;
    const page = doc.pages[state.currentPage - 1];
    if (!page) return;
    $('pageIndicator').textContent = `${page.page} / ${doc.pages.length}`;
    const cachedImg = state.pageImages[page.page] || page.image;
    const imgEl = $('pageImg');
    $('pageFrame').style.aspectRatio = `${page.width} / ${page.height}`;
    if (cachedImg || page.thumb) imgEl.src = cachedImg || page.thumb;
    else imgEl.removeAttribute('src');
    if (!cachedImg) alma.postMessage({ type: 'getPage', sig: doc.sig, page: page.page });

    const overlay = $('pageOverlay');
    overlay.innerHTML = '';
    overlay.style.pointerEvents = cachedImg ? '' : 'none';

    (page.blocks || []).forEach((b) => {
      const hs = document.createElement('div');
      hs.className = 'text-hotspot';
      hs.style.left = b.x + '%';
      hs.style.top = b.y + '%';
      hs.style.width = b.w + '%';
      hs.style.height = b.h + '%';
      hs.title = '点击对此文本块添加批注';
      hs.addEventListener('click', (e) => {
        if (state.boxDrag && state.boxDrag.moved) return;
        e.stopPropagation();
        showSelectionBubble({
          location: `第 ${page.page} 页 · 文本区域`,
          quote: b.text.slice(0, 220),
          anchor: { page: page.page, box: { x: b.x, y: b.y, w: b.w, h: b.h } }
        }, e.clientX, e.clientY);
      });
      overlay.appendChild(hs);
    });

    overlay.onmousedown = (e) => {
      if (e.button !== 0 || e.target.closest('.ann-box')) return;
      hidePopups();
      const startRect = overlay.getBoundingClientRect();
      const startX = e.clientX - startRect.left;
      const startY = e.clientY - startRect.top;
      const dragEl = document.createElement('div');
      dragEl.className = 'drag-rect';
      overlay.appendChild(dragEl);
      state.boxDrag = { startX, startY, dragEl, moved: false };

      const onMove = (ev) => {
        const rect = overlay.getBoundingClientRect();
        const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        const x = Math.min(startX, curX), y = Math.min(startY, curY);
        const w = Math.abs(curX - startX), h = Math.abs(curY - startY);
        if (w > 8 || h > 8) state.boxDrag.moved = true;
        dragEl.style.left = x + 'px'; dragEl.style.top = y + 'px';
        dragEl.style.width = w + 'px'; dragEl.style.height = h + 'px';
      };

      const onUp = (ev) => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        const rect = overlay.getBoundingClientRect();
        const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        const x = Math.min(startX, curX), y = Math.min(startY, curY);
        const w = Math.abs(curX - startX), h = Math.abs(curY - startY);
        const wasMoved = state.boxDrag && state.boxDrag.moved && w > 12 && h > 12;
        setTimeout(() => { state.boxDrag = null; }, 50);
        if (!wasMoved) {
          dragEl.remove();
          return;
        }

        const px = +(x / rect.width * 100).toFixed(2);
        const py = +(y / rect.height * 100).toFixed(2);
        const pw = +(w / rect.width * 100).toFixed(2);
        const ph = +(h / rect.height * 100).toFixed(2);

        // Keep the dashed selection rectangle visible while annotating
        dragEl.className = 'pending-box';
        dragEl.style.left = px + '%'; dragEl.style.top = py + '%';
        dragEl.style.width = pw + '%'; dragEl.style.height = ph + '%';
        state.pendingBoxEl = dragEl;

        const hitTexts = (page.blocks || [])
          .filter((b) => !(b.x + b.w < px || b.x > px + pw || b.y + b.h < py || b.y > py + ph))
          .map((b) => b.text);

        showSelectionBubble({
          location: `第 ${page.page} 页 · 框选区域 (${Math.round(px)}%, ${Math.round(py)}%)`,
          quote: hitTexts.join(' / ').slice(0, 260) || '(图像/空白框选区域)',
          anchor: { page: page.page, box: { x: px, y: py, w: pw, h: ph } }
        }, ev.clientX, ev.clientY, true);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };

    renderOverlays();
  }

  // 2. Word / Docx Renderer
  function renderDocx() {
    const doc = state.doc;
    const scroll = document.createElement('div');
    scroll.className = 'doc-scroll';
    const paper = document.createElement('div');
    paper.className = 'doc-paper' + (state.selectMode === 'box' ? ' box-mode' : '');
    paper.id = 'docPaper';

    (doc.blocks || []).forEach((b) => {
      const wrap = document.createElement('div');
      wrap.className = 'doc-block';
      wrap.dataset.blockId = b.id;
      wrap.dataset.section = b.section || '';
      wrap.dataset.index = b.index || '';
      if (b.type === 'heading') {
        const tag = 'h' + Math.min(3, Math.max(1, b.level || 1));
        wrap.innerHTML = `<${tag} style="${b.align ? 'text-align:' + b.align : ''}">${b.html}</${tag}>`;
      } else if (b.type === 'paragraph') {
        wrap.innerHTML = `<p style="${b.align ? 'text-align:' + b.align : ''}">${b.html}</p>`;
      } else if (b.type === 'table') {
        const rowsHtml = (b.rows || []).map((r) =>
          '<tr>' + r.map((c) => `<td>${escapeHtml(c.text)}</td>`).join('') + '</tr>'
        ).join('');
        wrap.innerHTML = `<div class="doc-table-wrap"><table class="doc-table">${rowsHtml}</table></div>`;
      }
      paper.appendChild(wrap);
    });

    scroll.appendChild(paper);
    previewHost.insertBefore(scroll, loading);

    paper.addEventListener('mouseup', () => {
      if (state.selectMode === 'box') return;
      const sel = window.getSelection();
      const text = (sel ? sel.toString() : '').trim();
      if (!text) return;
      const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      const blk = node ? node.closest('.doc-block') : null;
      const blockId = blk ? blk.dataset.blockId : '';
      const sec = blk && blk.dataset.section ? ` · ${blk.dataset.section}` : '';
      const idxLabel = blk && blk.dataset.index ? (blockId.startsWith('t-') ? `表 ${blk.dataset.index}` : `第 ${blk.dataset.index} 段`) : '正文';
      const rangeRect = sel.getRangeAt(0).getBoundingClientRect();
      showSelectionBubble({
        location: `${idxLabel}${sec}`,
        quote: text.slice(0, 280),
        anchor: { blockId }
      }, rangeRect.left + rangeRect.width / 2, rangeRect.top);
    });

    paper.addEventListener('mousedown', (e) => {
      if (state.selectMode !== 'box' || e.button !== 0 || e.target.closest('.ann-box')) return;
      hidePopups();
      const startRect = paper.getBoundingClientRect();
      const startX = e.clientX - startRect.left;
      const startY = e.clientY - startRect.top;
      const dragEl = document.createElement('div');
      dragEl.className = 'drag-rect';
      paper.appendChild(dragEl);

      const onMove = (ev) => {
        const rect = paper.getBoundingClientRect();
        const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        dragEl.style.left = Math.min(startX, curX) + 'px';
        dragEl.style.top = Math.min(startY, curY) + 'px';
        dragEl.style.width = Math.abs(curX - startX) + 'px';
        dragEl.style.height = Math.abs(curY - startY) + 'px';
      };

      const onUp = (ev) => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        const rect = paper.getBoundingClientRect();
        const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        const x = Math.min(startX, curX), y = Math.min(startY, curY);
        const w = Math.abs(curX - startX), h = Math.abs(curY - startY);
        if (w < 14 || h < 14) {
          dragEl.remove();
          return;
        }

        // Keep the dashed selection rectangle visible while annotating
        dragEl.className = 'pending-box';
        dragEl.style.left = x + 'px'; dragEl.style.top = y + 'px';
        dragEl.style.width = w + 'px'; dragEl.style.height = h + 'px';
        state.pendingBoxEl = dragEl;

        const selRect = { left: rect.left + x, right: rect.left + x + w, top: rect.top + y, bottom: rect.top + y + h };
        const hitBlocks = [];
        paper.querySelectorAll('.doc-block').forEach((blk) => {
          const br = blk.getBoundingClientRect();
          if (!(br.right < selRect.left || br.left > selRect.right || br.bottom < selRect.top || br.top > selRect.bottom)) {
            hitBlocks.push(blk);
          }
        });
        const first = hitBlocks[0];
        const quote = hitBlocks.map((b) => b.innerText.trim()).filter(Boolean).join(' / ').slice(0, 280);
        const loc = first ? `第 ${first.dataset.index} 段 · ${first.dataset.section || '正文'} (框选)` : '文档框选区域';
        showSelectionBubble({
          location: loc,
          quote: quote || '(框选区域)',
          anchor: { blockId: first ? first.dataset.blockId : '', paperBox: { x, y, w, h } }
        }, ev.clientX, ev.clientY, true);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  // 3. Excel / CSV Renderer
  function renderSheetShell() {
    const layout = document.createElement('div');
    layout.className = 'sheet-layout';
    layout.innerHTML = `<div class="sheet-tabs" id="sheetTabs"></div><div class="sheet-scroll" id="sheetScroll"></div>`;
    previewHost.insertBefore(layout, loading);
    renderSheet();
  }

  function renderSheet() {
    const doc = state.doc;
    const tabs = $('sheetTabs');
    const scroll = $('sheetScroll');
    if (!tabs || !scroll) return;
    tabs.innerHTML = doc.sheets.map((s, idx) =>
      `<button class="sheet-tab ${idx === state.currentSheet ? 'active' : ''}" data-sidx="${idx}">${escapeHtml(s.name)}</button>`
    ).join('');
    tabs.querySelectorAll('.sheet-tab').forEach((b) => {
      b.addEventListener('click', () => {
        state.currentSheet = Number(b.dataset.sidx);
        renderSheet();
        renderOverlays();
      });
    });

    const sheet = doc.sheets[state.currentSheet];
    if (!sheet) { scroll.innerHTML = '<div class="tree-empty">空工作表</div>'; return; }

    let html = '<table class="sheet-table"><thead><tr><th class="row-hdr">#</th>';
    sheet.headers.forEach((h) => { html += `<th>${h}</th>`; });
    html += '</tr></thead><tbody>';
    sheet.rows.forEach((row, rIdx) => {
      html += `<tr><td class="row-num">${rIdx + 1}</td>`;
      row.forEach((val, cIdx) => {
        html += `<td class="cell" data-r="${rIdx}" data-c="${cIdx}" title="${escapeHtml(val)}">${escapeHtml(val)}</td>`;
      });
      html += '</tr>';
    });
    html += '</tbody></table>';
    scroll.innerHTML = html;

    const highlightRange = (r1, c1, r2, c2) => {
      const mr1 = Math.min(r1, r2), mr2 = Math.max(r1, r2);
      const mc1 = Math.min(c1, c2), mc2 = Math.max(c1, c2);
      scroll.querySelectorAll('td.cell.sel').forEach((td) => td.classList.remove('sel'));
      for (let r = mr1; r <= mr2; r++) {
        for (let c = mc1; c <= mc2; c++) {
          const td = scroll.querySelector(`td.cell[data-r="${r}"][data-c="${c}"]`);
          if (td) td.classList.add('sel');
        }
      }
    };

    scroll.onmousedown = (e) => {
      const td = e.target.closest('td.cell');
      if (!td || e.button !== 0) return;
      const r1 = Number(td.dataset.r), c1 = Number(td.dataset.c);
      state.sheetDrag = { r1, c1, r2: r1, c2: c1 };
      highlightRange(r1, c1, r1, c1);

      const onOver = (ev) => {
        const t = ev.target.closest('td.cell');
        if (!t || !state.sheetDrag) return;
        state.sheetDrag.r2 = Number(t.dataset.r);
        state.sheetDrag.c2 = Number(t.dataset.c);
        highlightRange(state.sheetDrag.r1, state.sheetDrag.c1, state.sheetDrag.r2, state.sheetDrag.c2);
      };

      const onUp = (ev) => {
        scroll.removeEventListener('mouseover', onOver);
        window.removeEventListener('mouseup', onUp);
        if (!state.sheetDrag) return;
        const mr1 = Math.min(state.sheetDrag.r1, state.sheetDrag.r2);
        const mr2 = Math.max(state.sheetDrag.r1, state.sheetDrag.r2);
        const mc1 = Math.min(state.sheetDrag.c1, state.sheetDrag.c2);
        const mc2 = Math.max(state.sheetDrag.c1, state.sheetDrag.c2);
        state.sheetDrag = null;

        const ref1 = `${sheet.headers[mc1]}${mr1 + 1}`;
        const ref2 = `${sheet.headers[mc2]}${mr2 + 1}`;
        const rangeRef = ref1 === ref2 ? `${sheet.name}!${ref1}` : `${sheet.name}!${ref1}:${ref2}`;

        const previewRows = [];
        for (let r = mr1; r <= Math.min(mr2, mr1 + 5); r++) {
          const vals = [];
          for (let c = mc1; c <= Math.min(mc2, mc1 + 6); c++) {
            vals.push(sheet.rows[r]?.[c] ?? '');
          }
          previewRows.push(vals.join(' | '));
        }

        showSelectionBubble({
          location: rangeRef,
          quote: previewRows.join(' ; ').slice(0, 260) || '(空单元格)',
          anchor: { sheetIndex: state.currentSheet, r1: mr1, c1: mc1, r2: mr2, c2: mc2 }
        }, ev.clientX, ev.clientY);
      };

      scroll.addEventListener('mouseover', onOver);
      window.addEventListener('mouseup', onUp);
    };

    renderOverlays();
  }

  // 4. Text / Markdown Renderer
  function renderText() {
    const doc = state.doc;
    const scroll = document.createElement('div');
    scroll.className = 'text-scroll';
    scroll.innerHTML = (doc.lines || []).map((line, i) =>
      `<div class="code-line" data-line="${i + 1}"><span class="line-no">${i + 1}</span><span class="line-txt">${escapeHtml(line || ' ')}</span></div>`
    ).join('');
    previewHost.insertBefore(scroll, loading);

    scroll.addEventListener('mouseup', () => {
      const sel = window.getSelection();
      const text = (sel ? sel.toString() : '').trim();
      if (!text) return;
      const getLine = (n) => {
        const el = n && (n.nodeType === 1 ? n : n.parentElement);
        const row = el ? el.closest('.code-line') : null;
        return row ? Number(row.dataset.line) : 1;
      };
      const l1 = getLine(sel.anchorNode), l2 = getLine(sel.focusNode);
      const startLine = Math.min(l1, l2), endLine = Math.max(l1, l2);
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      showSelectionBubble({
        location: startLine === endLine ? `第 ${startLine} 行` : `第 ${startLine}-${endLine} 行`,
        quote: text.slice(0, 280),
        anchor: { startLine, endLine }
      }, rect.left + rect.width / 2, rect.top);
    });
  }

  function renderPptxFallback() {
    const doc = state.doc;
    const scroll = document.createElement('div');
    scroll.className = 'doc-scroll';
    const paper = document.createElement('div');
    paper.className = 'doc-paper';
    paper.id = 'docPaper';
    paper.innerHTML = (doc.warning ? `<div style="margin-bottom:12px;padding:8px 10px;border-radius:8px;background:var(--muted);color:var(--muted-fg);font-size:12px">已自动切换文本模式预览（原因：${escapeHtml(doc.warning)}）。直接拖选文字即可批注。</div>` : '') +
      (doc.slides || []).map((s) =>
      `<div class="doc-block" data-block-id="slide-${s.page}" data-index="${s.page}" data-section="第 ${s.page} 页">
        <h3>第 ${s.page} 页</h3>
        <p>${s.texts.map(escapeHtml).join('<br/>')}</p>
      </div>`
    ).join('');
    scroll.appendChild(paper);
    previewHost.insertBefore(scroll, loading);

    paper.addEventListener('mouseup', () => {
      const sel = window.getSelection();
      const text = (sel ? sel.toString() : '').trim();
      if (!text) return;
      const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      const blk = node ? node.closest('.doc-block') : null;
      const blockId = blk ? blk.dataset.blockId : '';
      const sec = blk && blk.dataset.section ? blk.dataset.section : '幻灯片';
      const rangeRect = sel.getRangeAt(0).getBoundingClientRect();
      showSelectionBubble({
        location: sec,
        quote: text.slice(0, 280),
        anchor: { blockId }
      }, rangeRect.left + rangeRect.width / 2, rangeRect.top);
    });
  }
