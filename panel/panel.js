/**
 * [INPUT]: 面板 DOM 和 Alma 消息接口。
 * [OUTPUT]: 定义共享状态、批注编辑与定位交互。
 * [POS]: 文件树和预览视图共用的控件。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
  const state = {
    rootPath: '',
    workspaces: [],
    dirCache: {},      // dirPath -> TreeNode[]
    expanded: {},      // dirPath -> boolean
    annCounts: {},     // filePath -> number
    searchQuery: '',
    searchResults: null,
    treeOpen: true,
    selectedFile: '',
    loadingFile: '',
    doc: null,
    renderMode: 'auto',
    selectMode: 'text',
    currentPage: 1,
    pageImages: {},    // pageNum -> dataURI
    zoom: 1,
    thumbsOpen: false, // default collapsed so slide gets 100% width immediately
    currentSheet: 0,
    annotations: [],
    activeAnnIdx: -1,
    drawerOpen: false,
    pendingSelection: null,
    pendingBoxEl: null,
    lastSelectTs: 0,
    sending: false,
    sheetDrag: null,
    boxDrag: null
  };

  const $ = (id) => document.getElementById(id);
  const btnTree = $('btnTree');
  const docTitle = $('docTitle');
  const treeBackdrop = $('treeBackdrop');
  const treePanel = $('treePanel');
  const wsSelect = $('wsSelect');
  const treeSearch = $('treeSearch');
  const treeList = $('treeList');
  const previewHost = $('previewHost');
  const loading = $('loading');
  const loadingText = $('loadingText');
  const btnMode = $('btnMode');
  const btnVisual = $('btnVisual');
  const btnRefresh = $('btnRefresh');
  const btnFullScreen = $('btnFullScreen');
  const pageControls = $('pageControls');
  const selBubble = $('selBubble');
  const annPopover = $('annPopover');
  const popLoc = $('popLoc');
  const popQuote = $('popQuote');
  const popInput = $('popInput');
  const capsuleWrap = $('capsuleWrap');
  const annDrawer = $('annDrawer');
  const capCount = $('capCount');
  const capSend = $('capSend');
  const toastEl = $('toast');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  function setLoading(on, text) {
    $('cover').removeAttribute('src');
    loading.classList.remove('with-cover');
    if (!on) state.loadingFile = '';
    loadingText.textContent = text || '正在解析文档...';
    loading.classList.toggle('show', !!on);
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  function clearPendingBox() {
    if (state.pendingBoxEl) {
      state.pendingBoxEl.remove();
      state.pendingBoxEl = null;
    }
  }

  function hidePopups() {
    selBubble.classList.remove('show');
    annPopover.classList.remove('show');
    clearPendingBox();
  }

  // Popover & Selection Bubble
  function clampPopover(el, x, y) {
    const pad = 12;
    el.style.left = Math.max(pad, Math.min(window.innerWidth - el.offsetWidth - pad, x)) + 'px';
    el.style.top = Math.max(pad, Math.min(window.innerHeight - el.offsetHeight - pad, y)) + 'px';
  }

  function showSelectionBubble(selection, clientX, clientY, openImmediately) {
    state.pendingSelection = selection;
    state.lastSelectTs = Date.now();
    if (openImmediately) {
      openAnnotationPopover(clientX, clientY);
      return;
    }
    annPopover.classList.remove('show');
    selBubble.classList.add('show');
    clampPopover(selBubble, clientX - 40, clientY - 40);
  }

  function openAnnotationPopover(clientX, clientY) {
    const sel = state.pendingSelection;
    if (!sel) return;
    state.lastSelectTs = Date.now();
    selBubble.classList.remove('show');
    popLoc.textContent = sel.location;
    popQuote.textContent = sel.quote || '(框选区域)';
    popInput.value = '';
    annPopover.classList.add('show');
    clampPopover(annPopover, (clientX || window.innerWidth / 2) - 150, (clientY || 140) + 10);
    setTimeout(() => popInput.focus(), 20);
  }

  selBubble.addEventListener('mousedown', (e) => e.preventDefault());
  selBubble.addEventListener('click', (e) => {
    e.stopPropagation();
    openAnnotationPopover(e.clientX, e.clientY);
  });

  $('popCancel').addEventListener('click', () => {
    hidePopups();
    state.pendingSelection = null;
  });

  function buildAnnotationObj(comment) {
    const sel = state.pendingSelection;
    return {
      id: 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      location: sel.location,
      quote: sel.quote || '',
      comment: comment.trim(),
      anchor: sel.anchor || {},
      createdAt: Date.now()
    };
  }

  function submitAddAnnotation() {
    const comment = popInput.value.trim();
    if (!comment || !state.pendingSelection || !state.doc) return;
    const ann = buildAnnotationObj(comment);
    state.annotations.push(ann);
    state.activeAnnIdx = state.annotations.length - 1;
    state.annCounts[state.doc.path] = state.annotations.length;
    alma.postMessage({ type: 'saveAnnotations', filePath: state.doc.path, annotations: state.annotations });
    hidePopups();
    state.pendingSelection = null;
    renderOverlays();
    updateCapsule();
    renderTree();
    showToast('已加入批注队列');
  }

  function submitSendNow() {
    const comment = popInput.value.trim();
    if (!comment || !state.pendingSelection || !state.doc || state.sending) return;
    const ann = buildAnnotationObj(comment);
    hidePopups();
    state.pendingSelection = null;
    state.sending = true;
    capSend.disabled = true;
    alma.postMessage({
      type: 'sendAnnotations',
      filePath: state.doc.path,
      annotations: [ann],
      clearAfter: false
    });
  }

  $('popAdd').addEventListener('click', submitAddAnnotation);
  $('popSendNow').addEventListener('click', submitSendNow);
  popInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { hidePopups(); state.pendingSelection = null; }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitSendNow(); }
  });

  document.addEventListener('click', (e) => {
    // Ignore the click event that fires immediately after a drag/selection mouseup
    if (Date.now() - state.lastSelectTs < 350) return;
    if (!annPopover.contains(e.target) && !selBubble.contains(e.target) && !e.target.closest('.ann-pin')) {
      hidePopups();
      state.pendingSelection = null;
    }
  });

  // Capsule controls
  function updateCapsule() {
    const n = state.annotations.length;
    capsuleWrap.classList.toggle('show', n > 0 && !!state.doc);
    capCount.textContent = `⋮⋮ 这 ${n} 条批注`;
    if (n === 0) {
      state.drawerOpen = false;
      annDrawer.classList.remove('open');
      return;
    }
    annDrawer.innerHTML = state.annotations.map((a, idx) =>
      `<div class="ann-row" data-idx="${idx}">
        <div class="ann-row-hdr">
          <span class="ann-row-loc">#${idx + 1} · ${escapeHtml(a.location)}</span>
          <button class="ann-row-del" data-del="${idx}" title="删除">✕</button>
        </div>
        ${a.quote ? `<div class="ann-row-quote">「${escapeHtml(a.quote)}」</div>` : ''}
        <div class="ann-row-note">${escapeHtml(a.comment)}</div>
      </div>`
    ).join('');
    annDrawer.querySelectorAll('.ann-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.dataset.del !== undefined) return;
        jumpToAnnotation(Number(row.dataset.idx));
      });
    });
    annDrawer.querySelectorAll('.ann-row-del').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const i = Number(btn.dataset.del);
        state.annotations.splice(i, 1);
        state.annCounts[state.doc.path] = state.annotations.length;
        alma.postMessage({ type: 'saveAnnotations', filePath: state.doc.path, annotations: state.annotations });
        renderOverlays();
        updateCapsule();
        renderTree();
      });
    });
  }

  capCount.addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    annDrawer.classList.toggle('open', state.drawerOpen);
  });

  function jumpToAnnotation(idx) {
    if (!state.annotations.length) return;
    const i = ((idx % state.annotations.length) + state.annotations.length) % state.annotations.length;
    state.activeAnnIdx = i;
    const ann = state.annotations[i];
    if (state.doc.kind === 'pages' && ann.anchor.page) {
      if (state.currentPage !== ann.anchor.page) {
        state.currentPage = ann.anchor.page;
        renderCurrentPage();
      }
      const box = document.querySelector(`.ann-box[data-ann-id="${ann.id}"]`);
      if (box) {
        box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        box.classList.remove('pulse'); void box.offsetWidth; box.classList.add('pulse');
      }
    } else if (state.doc.kind === 'docx' || state.doc.kind === 'pptx-text') {
      const target = document.querySelector(`.ann-box[data-ann-id="${ann.id}"]`)
        || (ann.anchor.blockId ? document.querySelector(`[data-block-id="${ann.anchor.blockId}"]`) : null);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.remove('pulse'); void target.offsetWidth; target.classList.add('pulse');
      }
    } else if (state.doc.kind === 'sheet' && ann.anchor.sheetIndex !== undefined) {
      if (state.currentSheet !== ann.anchor.sheetIndex) {
        state.currentSheet = ann.anchor.sheetIndex;
        renderSheet();
      }
      const cell = document.querySelector(`td.cell[data-r="${ann.anchor.r1}"][data-c="${ann.anchor.c1}"]`);
      if (cell) {
        cell.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        cell.classList.remove('pulse'); void cell.offsetWidth; cell.classList.add('pulse');
      }
    } else if (state.doc.kind === 'text' && ann.anchor.startLine) {
      const lineEl = document.querySelector(`.code-line[data-line="${ann.anchor.startLine}"]`);
      if (lineEl) {
        lineEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        lineEl.classList.remove('pulse'); void lineEl.offsetWidth; lineEl.classList.add('pulse');
      }
    }
  }

  $('capPrev').addEventListener('click', () => jumpToAnnotation(state.activeAnnIdx - 1));
  $('capNext').addEventListener('click', () => jumpToAnnotation(state.activeAnnIdx + 1));
  $('capCancel').addEventListener('click', () => {
    if (!state.doc) return;
    state.annotations = [];
    state.annCounts[state.doc.path] = 0;
    alma.postMessage({ type: 'saveAnnotations', filePath: state.doc.path, annotations: [] });
    renderOverlays();
    updateCapsule();
    renderTree();
    showToast('已清空待发送批注');
  });
  capSend.addEventListener('click', () => {
    if (!state.doc || !state.annotations.length || state.sending) return;
    state.sending = true;
    capSend.disabled = true;
    capSend.textContent = '发送中...';
    alma.postMessage({
      type: 'sendAnnotations',
      filePath: state.doc.path,
      annotations: state.annotations,
      clearAfter: true
    });
  });

  // Overlays for saved annotations
  function renderOverlays() {
    if (!state.doc) return;
    if (state.doc.kind === 'pages') {
      const overlay = $('pageOverlay');
      if (!overlay) return;
      overlay.querySelectorAll('.ann-box').forEach((el) => el.remove());
      state.annotations.forEach((a, idx) => {
        if (!a.anchor || a.anchor.page !== state.currentPage || !a.anchor.box) return;
        const b = a.anchor.box;
        const box = document.createElement('div');
        box.className = 'ann-box';
        box.dataset.annId = a.id;
        box.style.left = b.x + '%'; box.style.top = b.y + '%';
        box.style.width = b.w + '%'; box.style.height = b.h + '%';
        box.title = a.comment;
        box.innerHTML = `<span class="ann-pin">${idx + 1}</span>`;
        box.addEventListener('click', (e) => {
          e.stopPropagation();
          state.drawerOpen = true;
          annDrawer.classList.add('open');
        });
        overlay.appendChild(box);
      });
      renderThumbs();
    } else if (state.doc.kind === 'docx' || state.doc.kind === 'pptx-text') {
      const paper = $('docPaper');
      if (!paper) return;
      paper.querySelectorAll('.ann-inline').forEach((el) => el.classList.remove('ann-inline'));
      paper.querySelectorAll('.ann-box, .ann-pin').forEach((el) => el.remove());
      state.annotations.forEach((a, idx) => {
        if (a.anchor && a.anchor.paperBox) {
          const b = a.anchor.paperBox;
          const box = document.createElement('div');
          box.className = 'ann-box';
          box.dataset.annId = a.id;
          box.style.left = b.x + 'px'; box.style.top = b.y + 'px';
          box.style.width = b.w + 'px'; box.style.height = b.h + 'px';
          box.title = a.comment;
          box.innerHTML = `<span class="ann-pin">${idx + 1}</span>`;
          box.addEventListener('click', (e) => {
            e.stopPropagation();
            state.drawerOpen = true;
            annDrawer.classList.add('open');
          });
          paper.appendChild(box);
        } else if (a.anchor && a.anchor.blockId) {
          const blk = paper.querySelector(`[data-block-id="${a.anchor.blockId}"]`);
          if (blk) {
            blk.classList.add('ann-inline');
            const pin = document.createElement('span');
            pin.className = 'ann-pin';
            pin.textContent = String(idx + 1);
            pin.title = a.comment;
            blk.appendChild(pin);
          }
        }
      });
    } else if (state.doc.kind === 'sheet') {
      const scroll = $('sheetScroll');
      if (!scroll) return;
      scroll.querySelectorAll('td.ann-cell').forEach((td) => td.classList.remove('ann-cell'));
      state.annotations.forEach((a) => {
        if (!a.anchor || a.anchor.sheetIndex !== state.currentSheet) return;
        for (let r = a.anchor.r1; r <= a.anchor.r2; r++) {
          for (let c = a.anchor.c1; c <= a.anchor.c2; c++) {
            const td = scroll.querySelector(`td.cell[data-r="${r}"][data-c="${c}"]`);
            if (td) td.classList.add('ann-cell');
          }
        }
      });
    } else if (state.doc.kind === 'text') {
      document.querySelectorAll('.code-line.ann-inline').forEach((el) => el.classList.remove('ann-inline'));
      state.annotations.forEach((a) => {
        if (!a.anchor || !a.anchor.startLine) return;
        for (let l = a.anchor.startLine; l <= (a.anchor.endLine || a.anchor.startLine); l++) {
          const row = document.querySelector(`.code-line[data-line="${l}"]`);
          if (row) row.classList.add('ann-inline');
        }
      });
    }
  }
