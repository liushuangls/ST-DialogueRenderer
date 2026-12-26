import { bindGallery } from "./gallery.js?v=2.37.6";
import { openPortraitTool } from "./portrait-tool.js?v=2.37.6";
import { IMAGE_REFERENCE } from "./portrait-reference.js?v=2.37.6";
import { DEFAULT_MOOD_GROUPS, MOOD_GROUPS, STYLE_DEFAULTS, readingSettings, READING_PALETTES, READING_FONTS, readingPaletteId, writeStyleSnapshot } from "./config.js?v=2.37.6";
import { AVATAR_POOL_SCOPE, GLOBAL_CHAR_ID, CHAR_ID_SEPARATOR, getCurrentCharId, getCurrentCharName, buildAvatarKey, buildColorConfigKey, extractDisplayName } from "./context.js?v=2.37.6";
import { applyStyles, createDialogueRow, setDialogueAvatar } from "./dom-renderer.js?v=2.37.6";
import { STORE_AVATARS } from "./storage.js?v=2.37.6";
import { compressImage, getCompressOptions, imageMeta } from "./image-utils.js?v=2.37.6";
import { buildDefaultPrompt, loadPromptSettings, PROMPT_TEMPLATE_KEY, validatePromptTemplate } from "./protocol.js?v=2.37.6";
import { bindPoolPicker, bindPoolManager } from "./pool-picker.js?v=2.37.6";
import { portraitNameFromFile } from "./avatar-pool.js?v=2.37.6";
import { panelHTML, previewPaper, avatarItemHTML, emptyAvatars, moodGroupHTML, escapeText } from "./panel-view.js?v=2.37.6";

import { bindModules } from "./module-panel.js?v=2.37.6";
import { bindRoles } from "./role-panel.js?v=2.37.6";
import { combinedPrompt } from "./modules.js?v=2.37.6";

const FONT_KEYS = ['style_narrationFontFamily', 'style_dialogueFontFamily', 'style_nameFontFamily'];

function selectedFont(settings) {
  const family = settings.style_dialogueFontFamily;
  return Object.hasOwn(READING_FONTS, family) && FONT_KEYS.every(key => settings[key] === family) ? family : 'original';
}

class AvatarManagerPanel {
  constructor(db, avatarSync, styleSync, { document = globalThis.document,
    imageService, onImagesChanged, getSettings, updateSettings, getReadingSettings, resolvePreviewAvatar, onPreview = async () => {}, onClose = async () => {}, onRefresh = async () => {},
    onStylesSaved = async () => {}, onPromptChanged = async () => {}, onError = console.error } = {}) {
    this.db = db;
    this.getSettings = getSettings;
    this.getReadingSettings = getReadingSettings;
    this.imageService = imageService;
    this.onImagesChanged = onImagesChanged;
    this.updateSettings = updateSettings;
    this.document = document;
    this.resolvePreviewAvatar = resolvePreviewAvatar;
    this.onPreview = onPreview;
    this.onClose = onClose;
    this.onRefresh = onRefresh;
    this.onStylesSaved = onStylesSaved;
    this.onPromptChanged = onPromptChanged;
    this.onError = onError;
    this.avatarSync = avatarSync;
    this.styleSync = styleSync;
    this.pendingFile = null;
    this.isOpen = false;
    this._mainWindow = null;
    this._syncOverlayLayoutBound = null;
    this._livePreviewTimer = null;
    this._styleDraftLoaded = false;
    this._styleDraftDirty = false;
    this._pendingBubbleRefresh = false;
    this._pendingBubbleRefreshDelay = 0;
    this._panelOffset = { x: 0, y: 0 };
    this._panelDragState = null;
    this._panelDragBindings = null;
    this._listRevision = 0;
    this.currentTab = 'avatar';
    this._charId = '';
    this._charName = '';
    this._expandedMoodName = null;
    this._moodConfigDirty = false;
    this._moodConfigDraft = null;
    this._promptDraft = '';
    this._avatarSyncUnsubscribe = avatarSync?.subscribe(status => {
      this._avatarSyncStatus = status;
      this._renderAvatarSyncStatus();
    });
    this._styleSyncUnsubscribe = styleSync?.subscribe(status => {
      this._styleSyncStatus = status;
      this._renderStyleSyncStatus();
    });
  }

  _openImagePreview(src, title = '') {
    const doc = this._getMainDocument();
    doc.getElementById('bam-image-preview')?.remove();
    const previousFocus = doc.activeElement;
    const overlay = doc.createElement('button');
    overlay.type = 'button';
    overlay.id = 'bam-image-preview';
    overlay.setAttribute('aria-label', '关闭大图');
    const caption = doc.createElement('span');
    caption.textContent = title;
    const img = doc.createElement('img');
    img.src = src;
    img.alt = title;
    overlay.append(img, caption);
    const panel = doc.getElementById('bam-panel');
    panel.inert = true;
    const close = () => { panel.inert = false; overlay.remove(); if (previousFocus?.isConnected) previousFocus.focus({preventScroll:true}); };
    overlay.addEventListener('click', close);
    overlay.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } });
    doc.getElementById('bam-container').append(overlay);
    overlay.focus({preventScroll:true});
  }

  _getMainDocument() {
    return this.document;
  }

  /**
   * 获取主页面 window
   */
  _getMainWindow() {
    return this.document.defaultView;
  }

  /**
   * 获取当前可见视口尺寸（优先使用 visualViewport，兼容移动端）
   */
  _getViewportMetrics() {
    const mainWindow = this._mainWindow || this._getMainWindow();
    const viewport = mainWindow.visualViewport;
    const width = Math.max(1, Math.round(viewport?.width || mainWindow.innerWidth || this.document.documentElement.clientWidth || 0));
    const height = Math.max(160, Math.round(viewport?.height || mainWindow.innerHeight || this.document.documentElement.clientHeight || 0));
    const offsetTop = Math.max(0, Math.round(viewport?.offsetTop || 0));
    const offsetLeft = Math.max(0, Math.round(viewport?.offsetLeft || 0));
    return { width, height, offsetTop, offsetLeft };
  }

  _syncOverlayLayout() {
    const { container } = this._getPanelElements();
    if (!container) return;
    const { width, height, offsetTop, offsetLeft } = this._getViewportMetrics();
    const resized = container.style.height !== height + 'px';
    Object.assign(container.style, {
      width: width + 'px', height: height + 'px', top: offsetTop + 'px', left: offsetLeft + 'px',
    });
    this._syncPanelPosition();
    // Keep a focused field above the on-screen keyboard without scrolling the chat.
    const field = this.document.activeElement;
    if (resized && container.contains(field) && field.matches('input, textarea, select')) {
      const scroller = field.closest('.bam-scroll, [role=tabpanel]');
      if (!scroller) return;
      const box = field.getBoundingClientRect();
      const bounds = scroller.getBoundingClientRect();
      if (box.top < bounds.top || box.height > bounds.height) scroller.scrollTop += box.top - bounds.top - 6;
      else if (box.bottom > bounds.bottom) scroller.scrollTop += box.bottom - bounds.bottom + 6;
    }
  }

  _bindViewportSync() {
    if (!this._mainWindow || this._syncOverlayLayoutBound) return;
    this._syncOverlayLayoutBound = () => this._syncOverlayLayout();
    this._mainWindow.addEventListener('resize', this._syncOverlayLayoutBound, { passive: true });
    this._mainWindow.addEventListener('orientationchange', this._syncOverlayLayoutBound, { passive: true });
    this._mainWindow.visualViewport?.addEventListener('resize', this._syncOverlayLayoutBound, { passive: true });
    this._mainWindow.visualViewport?.addEventListener('scroll', this._syncOverlayLayoutBound, { passive: true });
  }

  _unbindViewportSync() {
    if (!this._mainWindow || !this._syncOverlayLayoutBound) return;
    this._mainWindow.removeEventListener('resize', this._syncOverlayLayoutBound);
    this._mainWindow.removeEventListener('orientationchange', this._syncOverlayLayoutBound);
    this._mainWindow.visualViewport?.removeEventListener('resize', this._syncOverlayLayoutBound);
    this._mainWindow.visualViewport?.removeEventListener('scroll', this._syncOverlayLayoutBound);
    this._syncOverlayLayoutBound = null;
  }

  _getPanelElements() {
    const doc = this._getMainDocument();
    return {
      container: doc.getElementById('bam-container'),
      panel: doc.getElementById('bam-panel'),
      handle: doc.getElementById('bam-drag-handle')
    };
  }

  _applyPanelOffset() {
    const { panel } = this._getPanelElements();
    if (!panel) return;
    panel.style.transform = `translate(${this._panelOffset.x}px, ${this._panelOffset.y}px)`;
  }

  _clampPanelOffset(nextX, nextY) {
    const { container, panel } = this._getPanelElements();
    if (!container || !panel) return { x: nextX, y: nextY };

    const containerRect = container.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const currentOffset = this._panelOffset || { x: 0, y: 0 };
    const baseLeft = panelRect.left - currentOffset.x;
    const baseTop = panelRect.top - currentOffset.y;
    const safePadding = 8;
    const clampAxis = (value, min, max) => {
      if (max < min) return min;
      return Math.min(Math.max(value, min), max);
    };

    return {
      x: clampAxis(nextX, containerRect.left + safePadding - baseLeft, containerRect.right - safePadding - panelRect.width - baseLeft),
      y: clampAxis(nextY, containerRect.top + safePadding - baseTop, containerRect.bottom - safePadding - panelRect.height - baseTop)
    };
  }

  _syncPanelPosition() {
    this._panelOffset = this._mainWindow.innerWidth <= 640
      ? { x: 0, y: 0 } : this._clampPanelOffset(this._panelOffset.x, this._panelOffset.y);
    this._applyPanelOffset();
  }

  _setupPanelDrag() {
    if (this._panelDragBindings) return;
    const doc = this._getMainDocument();
    const { panel, handle } = this._getPanelElements();
    if (!panel || !handle) return;

    const finishDrag = (event) => {
      const dragState = this._panelDragState;
      if (!dragState?.active) return;
      if (event?.pointerId !== undefined && dragState.pointerId !== null && event.pointerId !== dragState.pointerId) return;
      if (dragState.pointerId !== null && handle.hasPointerCapture?.(dragState.pointerId)) {
        try { handle.releasePointerCapture(dragState.pointerId); } catch (_) { /* ignore */ }
      }
      this._panelDragState = null;
      handle.style.cursor = 'grab';
      panel.style.transition = 'transform 0.12s ease-out';
      doc.body.style.userSelect = '';
    };

    const onPointerMove = (event) => {
      const dragState = this._panelDragState;
      if (!dragState?.active) return;
      if (dragState.pointerId !== null && event.pointerId !== dragState.pointerId) return;
      const deltaX = event.clientX - dragState.startX;
      const deltaY = event.clientY - dragState.startY;
      this._panelOffset = this._clampPanelOffset(
        dragState.originX + deltaX,
        dragState.originY + deltaY,
      );
      this._applyPanelOffset();
    };

    const onPointerDown = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      if (this._mainWindow.innerWidth <= 640 || event.target.closest('button, details, input, select, textarea, label, a')) return;
      event.preventDefault();
      this._panelDragState = {
        active: true,
        pointerId: event.pointerId ?? null,
        startX: event.clientX,
        startY: event.clientY,
        originX: this._panelOffset.x,
        originY: this._panelOffset.y
      };
      handle.style.cursor = 'grabbing';
      panel.style.transition = 'none';
      doc.body.style.userSelect = 'none';
      handle.setPointerCapture?.(event.pointerId);
    };

    const onWindowBlur = () => finishDrag();

    handle.addEventListener('pointerdown', onPointerDown);
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', finishDrag);
    handle.addEventListener('pointercancel', finishDrag);
    handle.addEventListener('lostpointercapture', finishDrag);
    this._mainWindow?.addEventListener('blur', onWindowBlur);

    this._panelDragBindings = { onPointerDown, onPointerMove, finishDrag, onWindowBlur };
  }

  _teardownPanelDrag() {
    const doc = this._getMainDocument();
    const { handle } = this._getPanelElements();
    if (this._panelDragBindings && handle) {
      handle.removeEventListener('pointerdown', this._panelDragBindings.onPointerDown);
      handle.removeEventListener('pointermove', this._panelDragBindings.onPointerMove);
      handle.removeEventListener('pointerup', this._panelDragBindings.finishDrag);
      handle.removeEventListener('pointercancel', this._panelDragBindings.finishDrag);
      handle.removeEventListener('lostpointercapture', this._panelDragBindings.finishDrag);
    }
    this._mainWindow?.removeEventListener('blur', this._panelDragBindings?.onWindowBlur);
    const pointerId = this._panelDragState?.pointerId;
    if (pointerId !== undefined && pointerId !== null && handle?.hasPointerCapture?.(pointerId)) {
      try { handle.releasePointerCapture(pointerId); } catch (_) { /* ignore */ }
    }
    if (this._panelDragState) doc.body.style.userSelect = '';
    this._panelDragBindings = null;
    this._panelDragState = null;
  }


  _getLiveStyleSettings() { return this._styleDraft; }

  async _applyBubblePreviewStyles(settings = this._styleDraft) {
    const sample = this._getMainDocument().getElementById('bam-reading-sample');
    if (sample) {
      if (!sample.querySelector('.dc-msg')) {
        const row = createDialogueRow(sample.ownerDocument, '林雪', 'say', '雨停了，我们走吧。');
        sample.append(row.node);
        this.resolvePreviewAvatar?.('林雪', '平静').then(({ avatar }) => {
          if (row.node.isConnected) setDialogueAvatar(row, avatar);
        }).catch(this.onError);
      }
      applyStyles(sample, settings);
      sample.style.backgroundColor = previewPaper(READING_PALETTES[readingPaletteId(settings)]);
    }
    const changes = Object.fromEntries(Object.entries(settings).filter(([key, value]) => value !== this._styleSavedBaseline[key]));
    await this.onPreview(changes);
  }

  _refreshBubblePreview() {
    this.onRefresh().catch(this.onError);
  }

  _scheduleBubblePreviewRefresh(delay = 80) {
    if (this._livePreviewTimer) clearTimeout(this._livePreviewTimer);
    this._livePreviewTimer = setTimeout(() => {
      this._livePreviewTimer = null;
      this._refreshBubblePreview();
    }, delay);
  }

  _requestBubblePreviewRefresh(delay = 80, deferUntilPanelClose = false) {
    if (deferUntilPanelClose && this.isOpen) {
      this._pendingBubbleRefreshDelay = this._pendingBubbleRefresh
        ? Math.min(this._pendingBubbleRefreshDelay, delay)
        : delay;
      this._pendingBubbleRefresh = true;
      return;
    }
    this._scheduleBubblePreviewRefresh(delay);
  }

  _requestAvatarAssetPreviewRefresh(delay = 80) {
    this._requestBubblePreviewRefresh(delay, true);
  }

  _renderAvatarSyncStatus() {
    if (!this.isOpen) return;
    const doc = this._getMainDocument();
    const statusEl = doc.getElementById('bam-avatar-sync-status');
    if (!statusEl) return;
    const status = this._avatarSyncStatus;
    const sync = doc.getElementById('bam-btn-sync-now');
    const error = doc.getElementById('bam-sync-error');
    const labels = { synced: '已同步', syncing: '同步中', pending: '待同步', error: '重试同步', local: '仅本地', idle: '立即同步' };
    sync.disabled = !this.avatarSync || status?.state === 'syncing';
    sync.dataset.state = status?.state || 'local';
    sync.title = status ? status.text + ' · 点击立即同步' : '同步未启用';
    statusEl.textContent = labels[sync.dataset.state] || '立即同步';
    error.hidden = status?.state !== 'error';
    error.textContent = error.hidden ? '' : (status.error || status.text);
  }

  _renderStyleSyncStatus() {
    if (!this.isOpen) return;
    const element = this.document.getElementById('bam-style-sync-status');
    if (!element) return;
    const status = this._styleSyncStatus;
    element.textContent = status?.text || '同步未启用';
    element.dataset.state = status?.state || 'local';
    this.document.getElementById('bam-btn-style-sync-now').disabled = !this.styleSync || status?.state === 'syncing';
  }

  async onGlobalStyleApplied() {
    if (this.isOpen) {
      await this._loadGlobalFallbackSetting();
      if (this._styleDraftLoaded && !this._styleDraftDirty) await this._loadStyleSettings();
    }
  }

  async _loadGlobalFallbackSetting() {
    const doc = this._getMainDocument();
    const checkbox = doc.getElementById('bam-chk-global-avatar-fallback');
    if (!checkbox) return;
    const value = await this.db.getConfig('style_globalAvatarFallback', STYLE_DEFAULTS.style_globalAvatarFallback);
    checkbox.checked = value === true || value === 'true';
  }

  async open({tab = 'avatar', speaker} = {}) {
    if (this.isOpen) { this.close(); }
    this.isOpen = true;
    try {
      await this.db.init();
      if (!this.isOpen) return;

      this._charId = getCurrentCharId() || GLOBAL_CHAR_ID;
      this._charName = this._charId === GLOBAL_CHAR_ID ? '全局头像' : getCurrentCharName();
      this._expandedMoodName = null;

      const doc = this._getMainDocument();
      this._mainWindow = this._getMainWindow();

      const container = doc.createElement('dialog');
      container.id = 'bam-container';
      container.setAttribute('aria-labelledby', 'bam-heading');
      container.innerHTML = panelHTML();
      const bodyColor = this._mainWindow.getComputedStyle(doc.body).color.match(/\d+/g);
      if (bodyColor && bodyColor.length >= 3 && (bodyColor[0] * .21 + bodyColor[1] * .72 + bodyColor[2] * .07) > 155) {
        container.dataset.theme = 'dark';
      }
      doc.body.appendChild(container);
      this._panelOffset = { x: 0, y: 0 };
      if (container.showModal) container.showModal();
      else container.setAttribute('open', '');
      this._syncOverlayLayout();
      this._bindViewportSync();
      this._setupPanelDrag();

      this.currentTab = 'avatar';
      this.roles = bindRoles(this);
      this.modules = bindModules(this);
      this.gallery = bindGallery(this);
      this._bindEvents();
      await this._loadPromptEditors();
      if (!container.isConnected) return;
      this._bindPromptEditors();
      if (tab !== 'avatar') await this._switchTab(tab);
      this._renderAvatarSyncStatus();
      this._renderStyleSyncStatus();
      await this._loadGlobalFallbackSetting();
      if (tab === 'avatar') await this._refreshList();
      if (speaker && container.isConnected) this.roles.open(speaker);
      this.avatarSync?.refreshCurrentScope({ publishLocal: true }).then(async () => {
        if (container.isConnected && this.currentTab === 'avatar' && !container.querySelector('.bam-rename:not([hidden])')) await this._refreshList();
      }).catch(this.onError);
      this.styleSync?.refresh().catch(error => console.warn('[DialogueRenderer] 打开面板时同步样式失败:', error));
    } catch (err) {
      this.close();
      console.error('[DialogueRenderer] open() 执行出错:', err);
      throw err;
    }
  }

  close() {
    const doc = this._getMainDocument();
    const shouldRefreshAfterClose = this._pendingBubbleRefresh;
    const refreshDelay = this._pendingBubbleRefreshDelay;
    this._unbindViewportSync();
    this._teardownPanelDrag();
    if (this._livePreviewTimer) {
      clearTimeout(this._livePreviewTimer);
      this._livePreviewTimer = null;
    }
    this.gallery?.dispose();
    this.gallery = null;
    this.portraitTool?.dispose();
    this.modules?.dispose();
    this.modules = null;
    this.roles = null;
    this._renderPoolManager = null;
    doc.getElementById('bam-image-preview')?.remove();
    const el = doc.getElementById('bam-container');
    el?.close?.();
    el?.remove();
    this._listRevision++;
    this.pendingPoolItem = null;
    this._mainWindow = null;
    this.pendingFile = null;
    this._styleDraftLoaded = false;
    this._styleDraftDirty = false;
    this._moodConfigDirty = false;
    this._moodConfigDraft = null;
    this._promptDraft = '';
    this._pendingBubbleRefresh = false;
    this._pendingBubbleRefreshDelay = 0;
    this._panelOffset = { x: 0, y: 0 };
    this._charId = '';
    this._charName = '';
    this._expandedMoodName = null;
    this.isOpen = false;
    this.onClose().catch(this.onError);
    if (shouldRefreshAfterClose) this._scheduleBubblePreviewRefresh(refreshDelay);
  }

  destroy() {
    if (this.isOpen) this.close();
    if (this._livePreviewTimer) clearTimeout(this._livePreviewTimer);
    this._avatarSyncUnsubscribe?.();
    this._styleSyncUnsubscribe?.();
  }

  _requestClose() {
    const doc = this.document;
    const preview = doc.getElementById('bam-image-preview');
    if (preview) { preview.click(); return; }
    if (this.gallery?.close()) return;
    if (doc.querySelector('#bam-dialogue-template.bam-expanded')) { doc.getElementById('bam-expand-prompt').click(); return; }
    if (this.portraitTool) { this.portraitTool.close(); return; }
    const backup = doc.getElementById('bam-backup');
    if (backup.open) { backup.open = false; backup.querySelector('summary').focus(); return; }
    const picker = doc.getElementById('bam-pool');
    if (picker.open) { picker.open = false; picker.querySelector('summary').focus(); return; }
    if ((this._styleDraftDirty || this._moodConfigDirty || this.modules.dirty() || this.pendingFile)
        && !doc.defaultView.confirm('还有未保存的修改。放弃修改并关闭设置？')) return;
    this.close();
  }

  _bindEvents() {
    const doc = this._getMainDocument();
    const $ = (s) => doc.querySelector(s);

    const container = $('#bam-container');
    const backup = $('#bam-backup');
    container.addEventListener('cancel', event => {
      event.preventDefault();
      this._requestClose();
    });
    container.addEventListener('click', event => {
      if (!backup.contains(event.target)) backup.open = false;
    });
    $('#bam-btn-close').addEventListener('click', () => this._requestClose());
    $('#bam-btn-style-sync-now').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await this.styleSync.refresh(); }
      catch (error) { alert('美化同步失败：' + error.message); }
      finally { this._renderStyleSyncStatus(); }
    });
    $('#bam-btn-sync-now').addEventListener('click', async event => {
      event.currentTarget.disabled = true;
      try {
        await Promise.all([this.avatarSync.refreshCurrentScope({ publishLocal: true, force: true }), this.styleSync.refresh()]);
        await this._refreshList();
      } catch (error) { alert('头像同步失败：' + error.message); }
      finally { this._renderAvatarSyncStatus(); }
    });

    const tabs = [...container.querySelectorAll('.bam-tab-btn')];
    tabs.forEach((btn, index) => {
      btn.addEventListener('click', () => this._switchTab(btn.dataset.tab).catch(this.onError));
      btn.addEventListener('keydown', event => {
        const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        const next = tabs[(target + tabs.length) % tabs.length];
        next.focus(); next.click();
      });
    });

    const scopes = [...container.querySelectorAll('input[name="bam-target-scope"]')];
    if (this._charId === GLOBAL_CHAR_ID) {
      scopes[0].disabled = true;
      scopes[1].checked = true;
    }
    scopes.forEach(radio => radio.addEventListener('change', () => {
      this._expandedMoodName = null;
      $('#bam-filter-avatars input').value = '';
      this._refreshList().catch(this.onError);
    }));
    $('#bam-filter-avatars input').addEventListener('input', () => this._filterList());
    $('#bam-chk-global-avatar-fallback')?.addEventListener('change', async (event) => {
      const checkbox = event.currentTarget;
      const enabled = Boolean(checkbox.checked);
      checkbox.disabled = true;
      try {
        await this.db.setConfig('style_globalAvatarFallback', enabled);
        writeStyleSnapshot({ style_globalAvatarFallback: enabled });
        await this._refreshList();
        this._requestAvatarAssetPreviewRefresh();
      } catch (error) {
        checkbox.checked = !enabled;
        alert('保存全局头像回退设置失败: ' + String(error.message || error));
      } finally {
        checkbox.disabled = false;
      }
    });

    // - 缩略图点击大图预览（头像 + 情绪差分统一处理）-
    container.addEventListener('click', (e) => {
      const thumb = e.target.closest('.bam-avatar-thumb');
      if (!thumb) return;
      const src = thumb.dataset.previewSrc;
      if (!src || src.startsWith('data:')) return;
      e.stopPropagation();
      this._openImagePreview(src, thumb.dataset.previewTitle || '');
    });

    const picker = bindPoolPicker($('#bam-pool'), this.db, {
      selectFile: (file, name, item) => this._handleFileSelected(file, name, item),
      imageMeta: file => this._getImageMeta(file),
    });
    this._renderPoolManager = bindPoolManager($('#bam-tab-pool'), this.db, {
      imageMeta: file => this._getImageMeta(file),
      preview: (src, label) => this._openImagePreview(src, label),
      changed: () => {
        picker.refresh();
        this._requestAvatarAssetPreviewRefresh();
        this._refreshList().catch(this.onError);
      },
    });

    $('#bam-upload-area').addEventListener('click', () => $('#bam-file-input').click());

    const uploadArea = $('#bam-upload-area');
    uploadArea.addEventListener('dragover', event => {
      event.preventDefault();
      uploadArea.classList.add('bam-dragging');
    });
    uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('bam-dragging'));
    uploadArea.addEventListener('drop', event => {
      event.preventDefault();
      uploadArea.classList.remove('bam-dragging');
      const file = event.dataTransfer.files[0];
      if (file) this._handleFileSelected(file);
    });

    $('#bam-file-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) this._handleFileSelected(file);
      e.target.value = '';
    });

    const pickAvatar = name=>this.gallery.pick('从图库选择头像',{assign:true,name,scope:this._getActiveCharId()});
    $('#bam-gallery-avatar').addEventListener('click',()=>pickAvatar(this.roles.current()));
    $('#bam-new-avatar').addEventListener('click',event=>openPortraitTool(this,event.currentTarget,'generate'));
    $('#bam-btn-cancel-upload').addEventListener('click', () => this._hideAliasInput());
    $('#bam-btn-confirm-upload').addEventListener('click', () => this._confirmUpload());
    $('#bam-alias-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) this._confirmUpload();
    });

    container.querySelectorAll('.bam-color-dot').forEach(dot => {
      dot.addEventListener('click', () => { $('#bam-color-input').value = dot.dataset.color; });
    });

    $('#bam-btn-export').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      backup.open = false;
      if (button.disabled) return;
      button.disabled = true;
      try {
        if (this.currentTab === 'modules') await this.db.exportTemplateToFile();
        else if (this.currentTab === 'style') await this.db.exportStyleSettingsToFile();
        else await this.db.exportCharacterDataToFile(this._getActiveCharId());
      }
      catch (err) { alert('导出失败: ' + err.message); }
      finally { button.disabled = false; }
    });

    $('#bam-btn-import').addEventListener('click', () => {
      backup.open = false;
      if ((this._styleDraftDirty || this._moodConfigDirty || this.modules.dirty() || this.pendingFile)
          && !doc.defaultView.confirm('导入文件可能会覆盖未保存的修改。继续导入？')) return;
      $('#bam-import-input').click();
    });
    $('#bam-import-input').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const importBtn = $('#bam-btn-import');
      importBtn.disabled = true;
      try {
        const result = await this.db.importFromFile(file, this._getActiveCharId());
        let msg = `导入完成: 成功 ${result.imported} 项`;
        if (result.errors?.length) msg += `\n错误: ${result.errors.join(', ')}`;
        alert(msg);
        await this.onRefresh();
        await this._refreshList();
        if (result.template) await this._loadPromptEditors();
        if (this.currentTab === 'style') await this._loadStyleSettings();
      } catch (err) { alert('导入失败: ' + err.message); }
      finally {
        importBtn.disabled = false;
        e.target.value = '';
      }
    });

    $('#bam-avatar-list').addEventListener('click', (e) => {
      const btn = e.target.closest('.bam-action-btn');
      if (!btn) return;
      const name = btn.dataset.name;
      if (btn.classList.contains('bam-btn-actions')) {
        const edit = btn.closest('.bam-avatar-item').querySelector('.bam-row-edit');
        edit.hidden = !edit.hidden;
        btn.setAttribute('aria-expanded', String(!edit.hidden));
      } else if (btn.classList.contains('bam-btn-delete')) this._handleDelete(name);
      else if (btn.classList.contains('bam-btn-aliases')) this.roles.open(name);
      else if (btn.classList.contains('bam-btn-appearance')) this.roles.open(name,true);
      else if (btn.classList.contains('bam-btn-rename')) this._showRename(btn, name);
      else if (btn.classList.contains('bam-btn-pool')) picker.open(name);
      else if (btn.classList.contains('bam-btn-gallery')) pickAvatar(name);
      else if (btn.classList.contains('bam-btn-reference')) openPortraitTool(this,btn,'reference',name);
      else if (btn.classList.contains('bam-btn-generate')) openPortraitTool(this,btn,'generate',name);
      else if (btn.classList.contains('bam-btn-replace')) this._handleReplace(name);
      else if (btn.classList.contains('bam-btn-mood-toggle')) this._handleMoodToggle(name);
    });

    $('#bam-avatar-list').addEventListener('click', (e) => {
      const moodBtn = e.target.closest('.bam-mood-action');
      if (!moodBtn) return;
      const name = moodBtn.dataset.name;
      const moodId = moodBtn.dataset.moodId;
      if (moodBtn.classList.contains('bam-mood-upload')) this._handleMoodUpload(name, moodId);
      else if (moodBtn.classList.contains('bam-mood-delete')) this._handleMoodDelete(name, moodId);
    });

    const styleTab = $('#bam-tab-style');
    const changeReadingStyle = event => {
      const input = event.target;
      if (!this._styleDraftLoaded || input.tagName !== 'INPUT') return;
      const draft = this._styleDraft;
      const baseline = this._styleSavedBaseline;
      if (input.name === 'bam-palette') {
        draft.style_textColorMode = input.value;
      } else if (input.name === 'bam-reading-font') {
        const original = selectedFont(baseline) === 'original' ? baseline : STYLE_DEFAULTS;
        for (const key of FONT_KEYS) draft[key] = input.value === 'original' ? original[key] : input.value;
      } else if (input.id === 'bam-range-dialogue-font') {
        draft.style_narrationFontSize = input.valueAsNumber;
        draft.style_dialogueFontSize = input.valueAsNumber - 2;
      } else if (input.id === 'bam-range-avatar-size') {
        draft.style_avatarSize = input.value === input.min ? STYLE_DEFAULTS.style_avatarSize : input.valueAsNumber;
      } else if (input.name === 'bam-avatar-shape') {
        draft.style_avatarShape = input.value;
      } else if (input.id === 'bam-chk-compress-enabled') {
        draft.style_imageCompressEnabled = input.checked;
      } else if (input.id === 'bam-range-compress-quality') {
        draft.style_imageCompressQuality = input.valueAsNumber;
      } else return;
      this._showStyleDraft();
    };
    styleTab.addEventListener('input', changeReadingStyle);
    styleTab.querySelectorAll('[data-step]').forEach(button => button.addEventListener('click', () => {
      const range = $('#bam-range-dialogue-font');
      range.stepUp(Number(button.dataset.step));
      range.dispatchEvent(new doc.defaultView.Event('input', {bubbles:true}));
    }));

    $('#bam-btn-save-style')?.addEventListener('click', async () => {
      await this._saveCurrentStyleSettings();
    });
    $('#bam-btn-reset-style').addEventListener('click', () => this._resetStyleDefaults());
  }

  // -- 文件处理 --

  _handleFileSelected(file, name, poolItem = null) {
    if (file.size > 2 * 1024 * 1024) { alert('图片不能超过 2MB'); return; }
    if (!file.type.startsWith('image/')) { alert('请选择图片文件'); return; }
    this.pendingFile = file;
    this.pendingPoolItem = poolItem;
    const doc = this._getMainDocument();
    const reader = new FileReader();
    reader.onload = e => { if (this.isOpen && this.pendingFile === file) doc.getElementById('bam-preview-img').src = e.target.result; };
    reader.readAsDataURL(file);
    doc.getElementById('bam-alias-input').value = name ?? this.roles.current() ?? poolItem?.label ?? portraitNameFromFile(file.name);
    this._showAliasInput();
  }

  _showAliasInput() {
    const doc = this._getMainDocument();
    doc.getElementById('bam-alias-input-area').hidden = false;
    doc.querySelectorAll('input[name="bam-target-scope"]').forEach(input => { input.disabled = true; });
    const input = doc.getElementById('bam-alias-input');
    input.focus();
    input.select();
  }

  _hideAliasInput() {
    const doc = this._getMainDocument();
    doc.getElementById('bam-alias-input-area').hidden = true;
    doc.querySelectorAll('input[name="bam-target-scope"]').forEach(input => {
      input.disabled = input.value === 'character' && this._charId === GLOBAL_CHAR_ID;
    });
    doc.getElementById('bam-preview-img').removeAttribute('src');
    this.pendingFile = this.pendingPoolItem = null;
  }

  async _confirmUpload() {
    const file = this.pendingFile;
    const poolItem = this.pendingPoolItem;
    if (!file) return;
    const doc = this._getMainDocument();
    const name = this.roles.canonical(doc.getElementById('bam-alias-input').value.trim());
    if (!name) { alert('请输入角色名'); return; }
    const color = doc.getElementById('bam-color-input').value;
    const charId = this._getActiveCharId();
    const button = doc.getElementById('bam-btn-confirm-upload');
    if (button.disabled) return;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = '处理中...';
    try {
      const exists = await this.db.get(charId, name);
      if (exists && !confirm(`角色名 "${name}" 已存在，是否替换图片和颜色？`)) return;
      const meta = await this._getImageMeta(file);
      if (!meta.width) throw new Error('图片无法解码');
      let blob = null;
      if (poolItem?.uploadKey) {
        const source = await this.db.get(AVATAR_POOL_SCOPE, poolItem.uploadKey);
        if (!source) throw new Error('这张池内头像已删除，请重新选择');
        Object.assign(meta, {sourceId:source.sourceId, syncedUrl:source.syncedUrl, requirePoolKey:poolItem.uploadKey});
      } else if (poolItem) {
        meta.builtinFile = poolItem.file;
      } else {
        blob = await compressImage(file, await getCompressOptions(this.db));
      }
      meta.fileSize = blob?.size ?? file.size;
      meta.mimeType = file.type;
      if (exists) await this.db.update(charId, name, blob, meta);
      else await this.db.add(charId, name, blob, meta);
      await this.db.setConfig(buildColorConfigKey(charId, name), color);
      if (button.isConnected) {
        if (this.pendingFile === file) { this._hideAliasInput(); this.roles.close(); }
        await this._refreshList();
      }
      this._requestAvatarAssetPreviewRefresh();
    } catch (error) { alert('保存头像失败：' + error.message); }
    finally { button.disabled = false; button.textContent = label; }
  }

  _getImageMeta(file) { return imageMeta(file); }

  // -- 列表操作 --

  async _handleDelete(name) {
    if (!confirm(`确定删除头像 "${name}" 及其生图参考图和所有情绪差分吗？`)) return;
    const charId = this._getActiveCharId();
    try {
      // 尝试用标准 key 删除
      await this.db.delete(charId, name);
      // 同时尝试直接用 alias 删除（兼容旧版脏数据 key 格式不一致的情况）
      try {
        const prefix = String(charId || GLOBAL_CHAR_ID) + CHAR_ID_SEPARATOR;
        const allAvatars = await new Promise((resolve, reject) => {
          const req = this.db.db.transaction(STORE_AVATARS, 'readonly').objectStore(STORE_AVATARS).getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(new Error('查询失败'));
        });
        for (const r of allAvatars) {
          if (r.alias.startsWith(prefix) && extractDisplayName(r.alias, charId) === name) {
            await new Promise((resolve, reject) => {
              const tx = this.db.db.transaction(STORE_AVATARS, 'readwrite');
              const req = tx.objectStore(STORE_AVATARS).delete(r.alias);
              req.onsuccess = () => resolve();
              req.onerror = () => reject(new Error('删除失败'));
            });
          }
        }
      } catch (_) {}
      await this.db.deleteAllMoodAvatars(charId, name);
      try { await this.db.setConfig(buildColorConfigKey(charId, name), null); } catch (_) { /* ignore */ }
      if (this._expandedMoodName === name) this._expandedMoodName = null;
      await this._refreshList();
      this._requestAvatarAssetPreviewRefresh();
    }
    catch (err) { alert('删除失败: ' + err.message); }
  }

  _showRename(button, name) {
    const form = button.closest('.bam-row-edit').querySelector('.bam-rename');
    const input = form.querySelector('input');
    const save = form.querySelector('[type="submit"]');
    const charId = this._getActiveCharId();
    const cancel = () => { form.hidden = true; button.focus(); };
    form.hidden = false;
    input.value = name;
    input.focus(); input.select();
    form.querySelector('[type="button"]').onclick = cancel;
    form.onsubmit = async event => {
      event.preventDefault();
      const next = input.value.trim();
      if (!next || save.disabled) return;
      if (next === name) { cancel(); return; }
      save.disabled = true;
      try {
        await this.roles.rename(name, next);
        if (this._expandedMoodName === name) this._expandedMoodName = null;
        await this._refreshList();
        this._requestAvatarAssetPreviewRefresh();
      } catch (error) { alert('重命名失败：' + error.message); }
      finally { save.disabled = false; }
    };
  }

  _row(name) {
    return [...this.document.querySelectorAll('#bam-avatar-list .bam-avatar-item')].find(el => el.dataset.name === name);
  }

  async _handleReplace(name) {
    const doc = this._getMainDocument();
    const charId = this._getActiveCharId();
    const replaceBtn = this._row(name)?.querySelector('.bam-btn-replace');
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/gif,image/webp';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) { alert('图片不能超过 2MB'); return; }
      const origText = replaceBtn ? replaceBtn.textContent : '';
      if (replaceBtn) { replaceBtn.disabled = true; replaceBtn.textContent = '处理中...'; }
      try {
        const meta = await this._getImageMeta(file);
        const compOpts = await getCompressOptions(this.db);
        const blob = await compressImage(file, compOpts);
        await this.db.update(charId, name, blob, meta);
        await this._refreshList();
        this._requestAvatarAssetPreviewRefresh();
      } catch (err) {
        alert('替换失败: ' + err.message);
        if (replaceBtn) { replaceBtn.disabled = false; replaceBtn.textContent = origText; }
      }
    };
    input.click();
  }

  _getActiveCharId() {
    const doc = this._getMainDocument();
    const radio = doc.querySelector('input[name="bam-target-scope"]:checked');
    if (radio && radio.value === 'global') return GLOBAL_CHAR_ID;
    return this._charId;
  }

  _filterList() {
    const query = this.document.querySelector('#bam-filter-avatars input').value.trim().toLowerCase();
    const rows = this.document.querySelectorAll('#bam-avatar-list .bam-avatar-item');
    let matched = 0;
    for (const row of rows) {
      row.hidden = !row.dataset.name.toLowerCase().includes(query);
      if (!row.hidden) matched++;
    }
    this.document.getElementById('bam-no-avatar-match').hidden = !rows.length || matched > 0;
  }

  updateGenerationButtons() {
    const settings = this.getSettings();
    const enabled = settings.masterEnabled && settings.imagesEnabled && this.imageService?.avatarEnabled;
    for (const button of this.document.querySelectorAll('#bam-tab-avatar .bam-btn-generate')) button.hidden = !enabled;
  }

  async _refreshList() {
    const doc = this.document;
    const list = doc.getElementById('bam-avatar-list');
    if (!list) return;
    const revision = ++this._listRevision;
    const charId = this._getActiveCharId();
    const global = charId === GLOBAL_CHAR_ID;
    doc.getElementById('bam-char-name').textContent = global ? '所有角色卡共享' : this._charName;
    doc.getElementById('bam-fallback').hidden = global;
    // A scope change must never leave an actionable row from the previous scope.
    if (list.dataset.scope !== charId) {
      list.replaceChildren();
      list.dataset.scope = charId;
    }
    const [avatars, stats] = await Promise.all([this.db.list(charId), this.db.getStats(charId)]);
    const rows = await Promise.all(avatars.map(async avatar => {
      const [record, color] = await Promise.all([
        this.db.get(charId, avatar.displayName),
        this.db.getConfig(buildColorConfigKey(charId, avatar.displayName), null),
      ]);
      const url = this.db._recordUrl(buildAvatarKey(charId, avatar.displayName), record);
      const source = record?.builtinFile ? '内置' : record?.syncedUrl ? '已同步' : '本地';
      return avatarItemHTML(avatar, url, color, source);
    }));
    if (revision !== this._listRevision || !list.isConnected) return;
    doc.getElementById('bam-stats').textContent = `${stats.count} 张` +
      (stats.totalSize && avatars.every(a=>a.fileSize) ? ` · ${(stats.totalSize / 1024).toFixed(1)} KB` : '');
    const filter = doc.getElementById('bam-filter-avatars');
    filter.hidden = rows.length < 5;
    if (filter.hidden) filter.querySelector('input').value = '';
    list.innerHTML = rows.length ? rows.join('') : emptyAvatars();
    this.updateGenerationButtons();
    this._filterList();
    await this.roles.refresh(charId, avatars);
    if (this._expandedMoodName) await this._renderMoodPanel(this._expandedMoodName);
  }

  async _handleMoodToggle(name) {
    const old = this._row(this._expandedMoodName)?.querySelector('.bam-mood-panel');
    if (old) old.hidden = true;
    this._expandedMoodName = this._expandedMoodName === name ? null : name;
    if (this._expandedMoodName) await this._renderMoodPanel(name);
  }

  async _renderMoodPanel(name) {
    const row = this._row(name);
    if (!row) return;
    const panel = row.querySelector('.bam-mood-panel');
    const charId = this._getActiveCharId();
    const safeName = escapeText(name);
    const moodAvatars = await this.db.listMoodAvatars(charId, name);
    const moodMap = new Map(moodAvatars.map(ma => [ma.moodId, ma]));
    moodMap.delete(IMAGE_REFERENCE);

    // 从 mood_config 动态读取颜色，回退到 MOOD_GROUPS 默认色
    const moodColorMap = new Map(MOOD_GROUPS.map(g => [g.id, g.color]));
    try {
      const raw = await this.db.getConfig('mood_config', null);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.groups)) {
          parsed.groups.forEach(g => { if (g.id && g.color) moodColorMap.set(g.id, g.color); });
        }
      }
    } catch (_) { /* 回退到默认色 */ }

    const rows = await Promise.all(MOOD_GROUPS.map(async group => {
      const record = moodMap.get(group.id);
      const url = record && await this.db.getMoodAvatarBlobUrl(charId, name, group.id);
      const attrs = `data-name="${safeName}" data-mood-id="${group.id}"`;
      const color = moodColorMap.get(group.id);
      const thumb = url ? `<button class="bam-avatar-thumb" data-preview-src="${escapeText(url)}" data-preview-title="${safeName} · ${group.label}">
        <img src="${escapeText(url)}" alt="${group.label}差分"></button>` : '';
      return `<div class="bam-line">
        <i style="--dot:${/^#[0-9a-f]{6}$/i.test(color) ? color : group.color}"></i><span class="bam-grow">${group.label}</span>
        ${thumb}<button class="bam-mood-action bam-mood-upload" ${attrs}>${record ? '替换' : '上传'}</button>
        ${record ? `<button class="bam-mood-action bam-mood-delete bam-danger" ${attrs}>删除</button>` : ''}
      </div>`;
    }));
    if (!panel.isConnected || this._expandedMoodName !== name) return;
    panel.innerHTML = `<small>情绪差分 · 已上传 ${moodMap.size}/${MOOD_GROUPS.length}</small>` + rows.join('');
    panel.hidden = false;
    row.querySelector('.bam-row-edit').hidden = false;
    row.querySelector('.bam-btn-actions').setAttribute('aria-expanded', 'true');
  }

  async _handleMoodUpload(name, moodId) {
    const doc = this._getMainDocument();
    const charId = this._getActiveCharId();
    const moodBtn = this._row(name)?.querySelector(`.bam-mood-upload[data-mood-id="${moodId}"]`);
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/gif,image/webp';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) { alert('图片不能超过 2MB'); return; }
      const origText = moodBtn ? moodBtn.textContent : '';
      if (moodBtn) { moodBtn.disabled = true; moodBtn.textContent = '处理中...'; }
      try {
        const meta = await this._getImageMeta(file);
        const compOpts = await getCompressOptions(this.db);
        const blob = await compressImage(file, compOpts);
        await this.db.addMoodAvatar(charId, name, moodId, blob, meta);
        await this._renderMoodPanel(name);
        this._requestAvatarAssetPreviewRefresh();
      } catch (err) {
        alert('上传失败: ' + err.message);
        if (moodBtn) { moodBtn.disabled = false; moodBtn.textContent = origText; }
      }
    };
    input.click();
  }

  async _handleMoodDelete(name, moodId) {
    const group = MOOD_GROUPS.find(g => g.id === moodId);
    if (!confirm(`确定删除 "${name}" 的 ${group?.label || moodId} 差分头像吗？`)) return;
    try {
      await this.db.deleteMoodAvatar(this._getActiveCharId(), name, moodId);
      await this._renderMoodPanel(name);
      this._requestAvatarAssetPreviewRefresh();
    } catch (err) { alert('删除失败: ' + err.message); }
  }

  // -- Tab 切换 --

  async _switchTab(tabName) {
    const doc = this._getMainDocument();
    const expanded = doc.querySelector('#bam-dialogue-template.bam-expanded');
    if (expanded && tabName !== 'modules') doc.getElementById('bam-expand-prompt').click();
    this.currentTab = tabName;
    if (tabName !== 'avatar') doc.getElementById('bam-pool').open = false;
    for (const btn of doc.querySelectorAll('#bam-tab-bar .bam-tab-btn')) {
      const active = btn.dataset.tab === tabName;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
      doc.getElementById(btn.getAttribute('aria-controls')).hidden = !active;
    }
    const backup = doc.getElementById('bam-backup');
    backup.open = false;
    backup.hidden = ['pool','gallery'].includes(tabName);
    const scope = tabName === 'modules' ? '情绪与提示词' : tabName === 'style' ? '美化设置' : '角色头像';
    doc.getElementById('bam-btn-import').textContent = '导入' + scope;
    doc.getElementById('bam-btn-export').textContent = '导出' + scope;
    if (tabName === 'modules' || tabName === 'gallery') this.modules.update();
    if (tabName === 'gallery') await this.gallery.refresh();
    if (tabName === 'avatar') await this._refreshList();
    if (tabName === 'pool') await this._renderPoolManager();
    if (tabName === 'style' && !this._styleDraftLoaded) await this._loadStyleSettings();
  }

  // -- 正文美化：加载配置 --

  _showStyleDraft() {
    const doc = this._getMainDocument();
    const settings = this._styleDraft;
    const setChoice = (name, value) => {
      for (const input of doc.querySelectorAll(`input[name="${name}"]`)) input.checked = input.value === value;
    };
    setChoice('bam-palette', readingPaletteId(settings));
    setChoice('bam-reading-font', selectedFont(settings));
    doc.querySelector('input[name="bam-reading-font"][value="original"]').parentElement.hidden = selectedFont(this._styleSavedBaseline) !== 'original';
    setChoice('bam-avatar-shape', settings.style_avatarShape);
    for (const [id, value, label] of [
      ['dialogue-font', settings.style_narrationFontSize, settings.style_narrationFontSize + 'px'],
      ['avatar-size', settings.style_avatarSize < 0 ? 35 : settings.style_avatarSize, settings.style_avatarSize < 0 ? '自动' : settings.style_avatarSize + 'px'],
      ['compress-quality', settings.style_imageCompressQuality, Number(settings.style_imageCompressQuality).toFixed(2)],
    ]) {
      doc.getElementById('bam-range-' + id).value = value;
      doc.getElementById('bam-val-' + id).textContent = label;
    }
    doc.getElementById('bam-chk-compress-enabled').checked = settings.style_imageCompressEnabled;
    doc.getElementById('bam-range-compress-quality').disabled = !settings.style_imageCompressEnabled;
    const range = doc.getElementById('bam-range-dialogue-font');
    doc.querySelector('#bam-tab-style [data-step="-1"]').disabled = range.value === range.min;
    doc.querySelector('#bam-tab-style [data-step="1"]').disabled = range.value === range.max;
    this._setStyleDraftDirty(Object.keys(settings).some(key => settings[key] !== this._styleSavedBaseline[key]));
    return this._applyBubblePreviewStyles(settings).catch(this.onError);
  }

  _setStyleDraftDirty(isDirty) {
    this._styleDraftDirty = Boolean(isDirty);
    const doc = this._getMainDocument();
    doc.getElementById('bam-btn-save-style').disabled = !this._styleDraftDirty;
    doc.getElementById('bam-style-save-tip').textContent = isDirty ? '预览中 · 未保存' : '已保存';
    doc.getElementById('bam-nav-style').classList.toggle('bam-dirty', this._styleDraftDirty);
  }

  async _loadStyleSettings() {
    const config = await this.db.getAllConfig();
    const settings = readingSettings(config);

    this._styleDraft = { ...settings };
    this._styleSavedBaseline = settings;
    this._styleDraftLoaded = true;
    await this._showStyleDraft();
  }

  // -- 正文美化：保存当前草稿 --

  async _saveCurrentStyleSettings() {
    const settings = this._getLiveStyleSettings();
    try {
      // 只提交相对打开面板时实际改过的字段，保留期间同步进来的其他设置。
      const changes = Object.entries(settings).filter(([key, value]) => !this._styleSavedBaseline || value !== this._styleSavedBaseline[key]);
      await Promise.all(changes.map(([key, value]) => this.db.setConfig(key, value)));
      await this.onStylesSaved();
      await this._loadStyleSettings();
    }
    catch (err) {
      console.error('保存样式配置失败:', err);
      alert('保存样式失败: ' + err.message);
    }
  }

  // -- 正文美化：恢复默认草稿 --

  async _resetStyleDefaults() {
    for (const key of [...FONT_KEYS, 'style_textColorMode', 'style_dialogueFontSize', 'style_narrationFontSize',
      'style_dialogueSpacing', 'style_narrationLineHeight', 'style_narrationIndent', 'style_narrationPaddingRight',
      'style_narrationTextIndent', 'style_narrationBorderRadius', 'style_dialogueFontWeight', 'style_narrationFontWeight', 'style_nameFontWeight',
      'style_avatarSize', 'style_avatarShape', 'style_imageCompressEnabled', 'style_imageCompressQuality']) {
      this._styleDraft[key] = STYLE_DEFAULTS[key];
    }
    this._styleDraft.style_textColorMode = readingPaletteId(STYLE_DEFAULTS);
    await this._showStyleDraft();
  }

  // -- 情绪配置 Tab --

  async _loadPromptEditors() {
    const {prompt,groups} = await loadPromptSettings(this.db);
    if (!this.isOpen) return;
    this._promptDraft = prompt;
    this._moodConfigDraft = groups.map(group=>({...group,words:[...group.words]}));
    this.document.getElementById('bam-prompt-template').value = prompt;
    this._updatePromptDraft(false);
    this._renderMoodGroups();
    this._updateMoodDraft(false);
    this._updatePromptMode();
  }

  _updatePromptMode() {
    const note = this.document.getElementById('bam-prompt-mode');
    if (note) note.textContent = combinedPrompt(this.getSettings())
      ? '台词和心声共用此模板，{{user}} 等宏由酒馆替换。'
      : '当前使用模块独立提示词。台词和心声都开启且恢复默认后，将使用此合并模板。';
  }

  _renderMoodGroups() {
    this.document.querySelector('#bam-avatar-moods .bam-groups').innerHTML = this._moodConfigDraft.map(moodGroupHTML).join('');
  }

  _updatePromptDraft(dirty) {
    const doc = this.document;
    doc.getElementById('bam-dialogue-template').classList.toggle('bam-dirty',dirty);
    this.modules.markDirty();
    doc.getElementById('bam-prompt-length').textContent = this._promptDraft.length + ' 字符';
    doc.getElementById('bam-btn-save-prompt').disabled = !dirty;
    doc.getElementById('bam-prompt-save-tip').textContent = dirty ? '尚未保存' : '已保存';
  }

  _updateMoodDraft(dirty) {
    this._moodConfigDirty = dirty;
    const doc = this.document;
    doc.getElementById('bam-nav-avatar').classList.toggle('bam-dirty', dirty);
    doc.getElementById('bam-btn-save-mood').disabled = !dirty;
    doc.getElementById('bam-mood-save-tip').textContent = dirty ? '尚未保存' : '已保存';
  }

  async _savePrompt() {
    const saved = this._promptDraft;
    await this.db.setConfig(PROMPT_TEMPLATE_KEY,validatePromptTemplate(saved));
    await this.onPromptChanged();
    if (this.isOpen) this._updatePromptDraft(this._promptDraft !== saved);
  }

  _bindPromptEditors() {
    const doc = this.document;
    const editor = doc.getElementById('bam-prompt-template');
    const template = doc.getElementById('bam-dialogue-template');
    editor.oninput = ()=>{
      this._promptDraft = editor.value;
      this._updatePromptDraft(true);
    };
    const expand = doc.getElementById('bam-expand-prompt');
    expand.onclick = ()=>{
      const full = template.classList.toggle('bam-expanded');
      expand.setAttribute('aria-expanded',String(full));
      expand.textContent = full ? '收起' : '展开编辑';
      if (full) editor.focus();
    };
    doc.getElementById('bam-btn-reset-prompt').onclick = ()=>{
      if (!confirm('恢复默认对白与心声提示词？保存后生效。')) return;
      editor.value = this._promptDraft = buildDefaultPrompt();
      this._updatePromptDraft(true);
    };
    doc.getElementById('bam-btn-save-prompt').onclick = ()=>this._savePrompt().catch(error=>{
      doc.getElementById('bam-prompt-save-tip').textContent = error.message;
    });
    const tab = doc.getElementById('bam-avatar-moods');
    tab.addEventListener('input', event => {
      const input = event.target;
      if (!input.classList.contains('bam-mood-color-picker')) return;
      this._moodConfigDraft[Number(input.dataset.groupIndex)].color = input.value;
      input.closest('.bam-mood-group').querySelector('i').style.setProperty('--dot', input.value);
      this._updateMoodDraft(true);
    });
    const redraw = (section, index) => {
      section.outerHTML = moodGroupHTML(this._moodConfigDraft[index], index);
      const next = tab.querySelector(`details[data-group-index="${index}"]`);
      next.open = true;
      this._updateMoodDraft(true);
      return next;
    };
    tab.addEventListener('submit', event => {
      event.preventDefault();
      const form = event.target;
      const section = form.closest('.bam-mood-group');
      const index = Number(section.dataset.groupIndex);
      const word = form.querySelector('input[type=text]').value.trim();
      if (!word) return;
      if (/[|\r\n]/.test(word)) { alert('情绪词不能包含分隔符或换行'); return; }
      if (this._moodConfigDraft.some(group => group.words.includes(word))) { alert('这个词已属于一个情绪分组'); return; }
      this._moodConfigDraft[index].words.push(word);
      redraw(section, index).querySelector('input[type=text]').focus({preventScroll:true});
    });
    tab.addEventListener('click', async event => {
      const remove = event.target.closest('.bam-mood-word-delete');
      if (remove) {
        const index = Number(remove.dataset.groupIndex);
        const group = this._moodConfigDraft[index];
        if (group.words.length === 1) { alert('每个分类至少保留一个匹配词'); return; }
        group.words.splice(Number(remove.dataset.wordIndex), 1);
        redraw(remove.closest('.bam-mood-group'), index);
      } else if (event.target.closest('#bam-btn-reset-mood')) {
        if (!confirm('恢复默认情绪词表？保存后生效。')) return;
        this._moodConfigDraft = DEFAULT_MOOD_GROUPS.map(group => ({ ...group, words: [...group.words] }));
        this._renderMoodGroups();
        this._updateMoodDraft(true);
      } else if (event.target.closest('#bam-btn-save-mood')) {
        await this._saveMoodConfig();
      }
    });
  }

  async _saveMoodConfig() {
    try {
      await this.db.setConfig('mood_config', JSON.stringify({groups:this._moodConfigDraft}));
      await this.onPromptChanged();
      if (this.isOpen) this._updateMoodDraft(false);
      if (this._expandedMoodName) await this._renderMoodPanel(this._expandedMoodName);
    } catch (error) {
      this.onError(error);
      alert('保存失败：' + error.message);
    }
  }
}


export { AvatarManagerPanel };
