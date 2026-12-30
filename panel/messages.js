/**
 * [INPUT]: 宿主的目录、外部打开结果、文档和批注消息。
 * [OUTPUT]: 更新面板状态并触发对应视图。
 * [POS]: 脚本入口。绑定接收器后请求初始数据。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
  function displayDocument(msg) {
    setLoading(false);
    hidePopups();
    state.doc = msg.doc;
    state.annotations = msg.annotations || [];
    state.currentPage = 1;
    state.pageImages = msg.doc.firstPageImage ? { 1: msg.doc.firstPageImage } : {};
    state.zoom = 1;
    state.currentSheet = 0;
    state.treeOpen = false;
    renderDocument();
    alma.postMessage({ type: 'displayed', sig: state.doc.sig });
  }

  alma.onMessage((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'browse') {
      state.treeOpen = true;
      syncTreeVisibility();
      if (state.rootPath) alma.postMessage({ type: 'ready' });
    } else if (msg.type === 'init' || msg.type === 'treeRoot') {
      restoreTree(msg);
      if (msg.reveal) {
        treeList.querySelector('.tree-row.active')?.scrollIntoView({ block: 'nearest' });
        rememberTree();
      }
      if (msg.doc && !state.loadingFile) displayDocument(msg);
      else if (!state.loadingFile) syncTreeVisibility();
    } else if (msg.type === 'dirEntries') {
      if (msg.rootPath !== state.rootPath) return;
      state.dirCache[msg.dirPath] = msg.entries || [];
      renderTree();
    } else if (msg.type === 'searchResults') {
      if (msg.rootPath === state.rootPath && msg.query === state.searchQuery) {
        state.searchResults = msg.results || [];
        renderTree();
      }
    } else if (msg.type === 'cover' && msg.filePath === state.loadingFile) {
      $('cover').src = msg.image;
      loadingText.textContent = '正在加载高清页面…';
      loading.classList.add('with-cover');
    } else if (msg.type === 'docLoaded') {
      if (state.loadingFile) selectFile(msg.doc.path);
      displayDocument(msg);
    } else if (msg.type === 'thumbnails' && msg.sig === state.doc?.sig) {
      receiveThumbs(msg);
    } else if (msg.type === 'pageError' && msg.sig === state.doc?.sig) {
      if (msg.thumbs) pendingThumbs.delete(msg.page);
      else if (state.currentPage === msg.page) showToast('页面加载失败，请刷新重试');
    } else if (msg.type === 'pageImage') {
      if (state.doc && (!msg.sig || state.doc.sig === msg.sig)) {
        state.pageImages[msg.page] = msg.image;
        const pageObj = state.doc.pages && state.doc.pages[msg.page - 1];
        if (pageObj && Array.isArray(msg.blocks)) {
          pageObj.blocks = msg.blocks;
          pageObj.blocksLoaded = true;
        }
        if (state.currentPage === msg.page) {
          renderCurrentPage();
        }
      }
    } else if (msg.type === 'treeActionError') {
      showToast(msg.error);
    } else if (msg.type === 'docError') {
      setLoading(false);
      if (!state.doc) state.treeOpen = true;
      syncTreeVisibility();
      showToast(msg.error || '打开文档失败');
    } else if (msg.type === 'annotationsUpdated') {
      if (state.doc && state.doc.path === msg.filePath) {
        state.annotations = msg.annotations || [];
        state.annCounts[msg.filePath] = state.annotations.length;
        renderOverlays();
        updateCapsule();
        renderTree();
      }
    } else if (msg.type === 'sendResult') {
      state.sending = false;
      capSend.disabled = false;
      capSend.textContent = '发送';
      if (msg.ok) {
        if (msg.cleared) {
          state.annotations = [];
          if (state.doc) state.annCounts[state.doc.path] = 0;
          renderOverlays();
          updateCapsule();
          renderTree();
        }
        showToast(msg.message || '批注已发送给当前对话的 AI');
      } else {
        showToast(msg.error || '发送失败');
      }
    }
  });

  alma.postMessage({ type: 'ready' });
