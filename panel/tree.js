/**
 * [INPUT]: 工作区目录、已保存的路径与批注数。
 * [OUTPUT]: 刷新目录时按路径保留右键菜单，发送预览与外部打开请求。
 * [POS]: 负责文件定位，在预览时收起。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
  function syncTreeVisibility() {
    if (state.doc && !state.treeOpen) closeTreeMenu();
    if (!state.doc) {
      treePanel.classList.add('full');
      treePanel.classList.add('open');
      treeBackdrop.classList.remove('show');
      previewHost.style.display = 'none';
      btnTree.classList.add('active');
    } else {
      treePanel.classList.remove('full');
      treePanel.classList.toggle('open', state.treeOpen);
      treeBackdrop.classList.toggle('show', state.treeOpen);
      previewHost.style.display = 'flex';
      btnTree.classList.toggle('active', state.treeOpen);
    }
  }

  btnTree.addEventListener('click', () => {
    if (!state.doc) return;
    state.treeOpen = !state.treeOpen;
    syncTreeVisibility();
  });
  docTitle.addEventListener('click', () => {
    if (!state.doc) return;
    state.treeOpen = !state.treeOpen;
    syncTreeVisibility();
  });
  treeBackdrop.addEventListener('click', () => {
    state.treeOpen = false;
    syncTreeVisibility();
  });

  let scrollTimer;
  let searchTimer;
  let treeScroll = 0;

  function rememberTree() {
    clearTimeout(scrollTimer);
    if (!state.rootPath) return;
    if (!state.searchQuery && treeList.clientHeight) treeScroll = treeList.scrollTop;
    alma.postMessage({
      type: 'treePosition', rootPath: state.rootPath,
      expanded: Object.keys(state.expanded).filter(dir => state.expanded[dir]),
      scrollTop: treeScroll, filePath: state.selectedFile
    });
  }

  treeList.addEventListener('scroll', () => {
    if (state.searchQuery || !state.treeOpen || treeList.scrollTop === treeScroll) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(rememberTree, 100);
  });
  window.addEventListener('pagehide', () => {
    if (state.treeOpen && treeList.clientHeight) rememberTree();
  });

  function restoreTree(msg) {
    clearTimeout(scrollTimer);
    clearTimeout(searchTimer);
    treeSearch.value = state.searchQuery = '';
    state.searchResults = null;
    state.rootPath = msg.rootPath;
    state.workspaces = msg.workspaces;
    state.dirCache = msg.dirCache;
    state.expanded = Object.fromEntries(msg.position.expanded.map(dir => [dir, true]));
    state.selectedFile = msg.position.filePath;
    state.annCounts = msg.annCounts;
    renderWorkspaceSelect();
    renderTree();
    treeScroll = msg.position.scrollTop;
    treeList.scrollTop = treeScroll;
  }

  function selectFile(file) {
    const root = state.rootPath.replace(/\/$/, '') + '/';
    if (!state.rootPath || !file.startsWith(root)) return;
    state.selectedFile = file;
    const segments = file.slice(root.length).split('/');
    let parent = root.slice(0, -1);
    let refresh = !!state.searchQuery;
    for (const segment of segments.slice(0, -1)) {
      parent += '/' + segment;
      if (!state.expanded[parent]) refresh = true;
      state.expanded[parent] = true;
    }
    rememberTree();
    if (refresh) alma.postMessage({ type: 'setRoot', rootPath: state.rootPath, reveal: file });
  }

  function renderWorkspaceSelect() {
    const opts = [];
    const hasRoot = state.workspaces.some((w) => w.path === state.rootPath);
    if (state.rootPath && !hasRoot) {
      const base = state.rootPath.split('/').filter(Boolean).pop() || state.rootPath;
      opts.push(`<option value="${escapeHtml(state.rootPath)}" selected>${escapeHtml(base)}</option>`);
    }
    state.workspaces.forEach((w) => {
      opts.push(`<option value="${escapeHtml(w.path)}" ${w.path === state.rootPath ? 'selected' : ''}>${escapeHtml(w.name)}</option>`);
    });
    wsSelect.innerHTML = opts.join('');
  }

  function requestRoot(rootPath) {
    clearTimeout(searchTimer);
    rememberTree();
    alma.postMessage({ type: 'setRoot', rootPath });
  }
  wsSelect.addEventListener('change', () => requestRoot(wsSelect.value));
  $('btnTreeRefresh').addEventListener('click', () => requestRoot(state.rootPath));

  treeSearch.addEventListener('input', () => {
    const val = treeSearch.value.trim();
    if (!state.searchQuery && treeList.clientHeight) treeScroll = treeList.scrollTop;
    state.searchQuery = val;
    clearTimeout(searchTimer);
    if (!val) {
      state.searchResults = null;
      renderTree();
      treeList.scrollTop = treeScroll;
      return;
    }
    if (val.startsWith('/') || val.startsWith('~')) return;
    searchTimer = setTimeout(() => {
      alma.postMessage({ type: 'searchTree', rootPath: state.rootPath, query: val });
    }, 180);
  });

  treeSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = treeSearch.value.trim();
      if (val.startsWith('/') || val.startsWith('~')) {
        openFile(val);
      }
    }
  });

  function fileIcon(node) {
    if (node.isDir) return '📁';
    const e = node.ext;
    if (e === '.pptx' || e === '.ppt') return '📊';
    if (e === '.docx' || e === '.doc') return '📝';
    if (e === '.xlsx' || e === '.xlsm' || e === '.csv' || e === '.tsv') return '📗';
    if (e === '.pdf') return '📕';
    if (e === '.md' || e === '.markdown' || e === '.txt') return '📄';
    return '·';
  }

  function extClass(ext) {
    const clean = (ext || '').replace('.', '');
    return clean ? 'ext-' + clean : '';
  }

  function renderTreeNodes(dirPath, depth) {
    const nodes = state.dirCache[dirPath] || [];
    let html = '';
    for (const n of nodes) {
      const pad = 8 + depth * 16;
      const isExpanded = !!state.expanded[n.path];
      const isActive = state.selectedFile === n.path;
      const cnt = state.annCounts[n.path] || 0;
      if (n.isDir) {
        html += `<div class="tree-row" data-dir="${escapeHtml(n.path)}" style="padding-left:${pad}px">
          <span class="tree-caret ${isExpanded ? 'expanded' : ''}">▶</span>
          <span class="tree-icon">📁</span>
          <span class="tree-name">${escapeHtml(n.name)}</span>
        </div>`;
        if (isExpanded) {
          html += renderTreeNodes(n.path, depth + 1);
        }
      } else {
        html += `<div class="tree-row ${isActive ? 'active' : ''} ${n.supported ? '' : 'unsupported'}" data-file="${escapeHtml(n.path)}" data-supported="${n.supported ? '1' : '0'}" style="padding-left:${pad + 14}px">
          <span class="tree-icon">${fileIcon(n)}</span>
          <span class="tree-name" title="${escapeHtml(n.name)}">${escapeHtml(n.name)}</span>
          ${cnt ? `<span class="ann-mini-dot">${cnt}</span>` : ''}
          ${n.supported && n.ext ? `<span class="tree-badge ${extClass(n.ext)}">${escapeHtml(n.ext.replace('.', ''))}</span>` : ''}
        </div>`;
      }
    }
    return html;
  }

  const treeMenu = $('treeMenu');
  let menuTarget = null;

  function closeTreeMenu() {
    if (!menuTarget) return;
    menuTarget.row.classList.remove('context-target');
    menuTarget = null;
    treeMenu.hidePopover();
  }

  function positionTreeMenu() {
    if (!menuTarget) return;
    const clamp = (point, limit) => Math.max(6, Math.min(point, limit - 6));
    treeMenu.style.left = clamp(menuTarget.x, innerWidth - treeMenu.offsetWidth) + 'px';
    treeMenu.style.top = clamp(menuTarget.y, innerHeight - treeMenu.offsetHeight) + 'px';
  }

  window.addEventListener('resize', positionTreeMenu);
  document.addEventListener('pointerdown', (event) => {
    if (!treeMenu.contains(event.target)) closeTreeMenu();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (!menuTarget || !['Escape', 'Tab'].includes(event.key)) return;
    closeTreeMenu();
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  treeList.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('.tree-row');
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    closeTreeMenu();
    const { dir, file } = row.dataset;
    menuTarget = { row, rootPath: state.rootPath, target: dir || file, x: event.clientX, y: event.clientY };
    row.classList.add('context-target');
    treeMenu.querySelector('[data-action="open"]').textContent = dir ? '在 Finder 中打开' : '用默认应用打开';
    treeMenu.querySelector('[data-action="choose"]').hidden = !!dir;
    treeMenu.showPopover();
    positionTreeMenu();
    treeMenu.focus({ preventScroll: true });
  });

  treeMenu.addEventListener('click', (event) => {
    const action = event.target.dataset.action;
    if (!action || !menuTarget) return;
    const { rootPath, target } = menuTarget;
    closeTreeMenu();
    alma.postMessage({ type: 'treeAction', rootPath, target, action });
  });

  treeMenu.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const items = [...treeMenu.querySelectorAll('button:not([hidden])')];
    const index = items.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index <= 0 ? items.length - 1 : index - 1;
    items[next % items.length].focus();
  });

  function renderTree() {
    renderTreeRows();
    if (!menuTarget) return;
    const key = menuTarget.row.dataset.dir ? 'dir' : 'file';
    const row = treeList.querySelector('[data-' + key + '="' + CSS.escape(menuTarget.target) + '"]');
    if (!row || menuTarget.rootPath !== state.rootPath) return closeTreeMenu();
    menuTarget.row = row;
    row.classList.add('context-target');
  }

  function renderTreeRows() {
    if (state.searchResults !== null) {
      if (!state.searchResults.length) {
        treeList.innerHTML = '<div class="tree-empty">未找到匹配的可预览文档</div>';
        return;
      }
      treeList.innerHTML = state.searchResults.map((n) => {
        const isActive = state.selectedFile === n.path;
        const cnt = state.annCounts[n.path] || 0;
        return `<div class="tree-row ${isActive ? 'active' : ''}" data-file="${escapeHtml(n.path)}" data-supported="1">
          <span class="tree-icon">${fileIcon(n)}</span>
          <div style="flex:1;min-width:0">
            <div class="tree-name">${escapeHtml(n.name)}</div>
            <div class="tree-sub">${escapeHtml(n.rel)}</div>
          </div>
          ${cnt ? `<span class="ann-mini-dot">${cnt}</span>` : ''}
          <span class="tree-badge ${extClass(n.ext)}">${escapeHtml(n.ext.replace('.', ''))}</span>
        </div>`;
      }).join('');
    } else {
      const html = renderTreeNodes(state.rootPath, 0);
      treeList.innerHTML = html || '<div class="tree-empty">当前目录为空</div>';
    }
  }

  treeList.addEventListener('click', (event) => {
    const row = event.target.closest('.tree-row');
    if (!row) return;
    const dir = row.dataset.dir;
    if (dir) {
      state.expanded[dir] = !state.expanded[dir];
      if (state.expanded[dir] && !state.dirCache[dir]) {
        alma.postMessage({ type: 'expandDir', rootPath: state.rootPath, dirPath: dir });
      }
      renderTree();
      rememberTree();
    } else if (row.dataset.supported === '1') {
      openFile(row.dataset.file);
    } else {
      showToast('暂不支持该格式预览');
    }
  });

  function openFile(filePath, renderMode) {
    const fp = (filePath || '').trim();
    if (!fp) return;
    hidePopups();
    if (state.treeOpen) rememberTree();
    state.loadingFile = fp;
    state.renderMode = renderMode || 'auto';
    state.treeOpen = false;
    previewHost.style.display = 'flex';
    treePanel.classList.remove('full');
    treePanel.classList.remove('open');
    treeBackdrop.classList.remove('show');
    setLoading(true, '正在解析并渲染文档...');
    alma.postMessage({ type: 'openFile', filePath: fp, renderMode: state.renderMode });
  }
