import { ImageService } from "./image-service.js?v=2.28.0";
import { balancePrompt } from "./bank.js?v=2.28.0";
import { AvatarDB } from "./storage.js?v=2.28.0";
import { AvatarSync, GlobalStyleSync } from "./sync.js?v=2.28.0";
import { configureContext, STICKER_SCOPE } from "./context.js?v=2.28.0";
import { buildInjectionPrompt } from "./protocol.js?v=2.28.0";
import { RenderAssets } from "./assets.js?v=2.28.0";
import { DialogueController } from "./controller.js?v=2.28.0";
import { readSettings, renderingEnabled, SETTINGS_KEY } from "./settings.js?v=2.28.0";

import { stickerPrompt } from "./puppy-stickers.js?v=2.28.0";
import { MODULES, PROMPT_IDS, combinedPrompt, moduleEnabled } from "./modules.js?v=2.28.0";

export function createExtension({ getContext, document = globalThis.document,
  chatSurface = globalThis.__TAURITAVERN__?.api?.chatSurface,
  db = new AvatarDB(), syncEnabled = true } = {}) {
  configureContext(getContext);
  const context = getContext();
  const settings = readSettings(context.extensionSettings[SETTINGS_KEY]);
  context.extensionSettings[SETTINGS_KEY] = settings;
  let started = false;
  let disposed = false;
  let panel;
  let panelPromise;
  let controls;
  let promptRevision = 0;
  let replacing;
  let diagnostics = [];
  const listeners = [];
  const report = error => {
    if (disposed) return;
    console.error('[DialogueRenderer]', error);
    if (controls) controls.error.textContent = error.message || String(error);
  };
  const avatarSync = syncEnabled ? new AvatarSync(db) : null;
  const styleSync = syncEnabled ? new GlobalStyleSync(db, avatarSync, async () => {
    await refresh();
    if (panel?.isOpen) await panel.onGlobalStyleApplied();
  }) : null;
  const assets = new RenderAssets(db, { onError: report });
  const imageService = new ImageService(db,assets,getContext);
  const ready = db.init().then(() => Promise.all([assets.refresh(),imageService.init()]));
  const controller = new DialogueController({ getContext, assets, imageService, document, ready, onError: report, chatSurface,
    onAvatar: name => openManager({speaker:name}).catch(report),
    onDiagnostics: value => { diagnostics = value; renderStatus(); } });

  function renderStatus() {
    if (!controls) return;
    const modes = MODULES.filter(module => moduleEnabled(settings,module)).map(module => module.name);
    controls.status.textContent = modes.length ? `${modes.join('、')}已启用 · 最近 ${settings.recentAiCount} 条 AI 回复` : settings.masterEnabled ? '未启用渲染模块' : '已关闭 · 显示原始消息';
    controls.diagnostics.textContent = diagnostics.slice(0, 5)
      .map(issue => `消息 #${issue.mesid}，第 ${issue.marker} 个标记：${issue.reason}`).join('\n');
    if (diagnostics.length > 5) controls.diagnostics.textContent += `\n另有 ${diagnostics.length - 5} 处格式问题。`;
  }

  const bankModule = MODULES.find(m=>m.id==='bank');
  function syncBank() {
    if (disposed) return;
    const ctx = getContext();
    let text = '';
    if (moduleEnabled(settings,bankModule)) {
      const last = (ctx.chat?.length || 0)-1;
      const omit = replacing && ctx.chat?.[last]===replacing ? last : null;
      text = (settings.modulePrompts.bank ?? bankModule.prompt) + balancePrompt(controller.bankHistory(),omit);
    }
    ctx.setExtensionPrompt(PROMPT_IDS.bank,text,1,0,false,0);
    panel?.modules?.updateAccounts();
  }

  async function syncPrompt() {
    const revision = ++promptRevision;
    await ready;
    if (disposed) return;
    const joint = settings.masterEnabled && combinedPrompt(settings);
    const shared = joint ? await buildInjectionPrompt(db) : '';
    const stickers = settings.masterEnabled && settings.onlineEnabled && !settings.modulePrompts.chat
      ? (await db.list(STICKER_SCOPE)).map(item => item.displayName) : [];
    if (disposed || revision !== promptRevision) return;
    // Use the original joint template verbatim until the user splits the two modules.
    for (const module of MODULES) {
      if (module.id==='bank') { syncBank(); continue; }
      let text = '';
      if (moduleEnabled(settings,module)) {
        text = settings.modulePrompts[module.id] ?? module.prompt;
        if (joint && module.id === 'say') text = shared;
        if (joint && module.id === 'think') text = '';
        if (module.id === 'chat' && !settings.modulePrompts.chat) {
          if (settings.imagesEnabled) text += '\n聊天发图用 @image:会话|发送者|出镜角色|画面描述，发送者不一定出镜。';
          text += stickerPrompt(settings, stickers);
        }
      }
      getContext().setExtensionPrompt(PROMPT_IDS[module.id], text, 1, 0, false, 0);
    }
    renderStatus();
  }

  async function refresh() {
    await ready;
    if (disposed) return;
    await assets.refresh();
    if (disposed) return;
    await syncPrompt();
    controller.refresh();
    if (renderingEnabled(settings) || panel?.isOpen) await assets.syncFonts(document);
  }

  async function previewStyles(changes) {
    if (disposed) return;
    const previousUrl = assets.settings.style_fontConfigUrl;
    controller.previewStyles(changes);
    if (previousUrl !== assets.settings.style_fontConfigUrl) await assets.syncFonts(document);
  }

  async function saveStyles() {
    if (disposed) return;
    const fallback = assets.savedSettings.style_globalAvatarFallback;
    await assets.refresh();
    if (disposed) return;
    controller.previewStyles(null);
    if (fallback !== assets.savedSettings.style_globalAvatarFallback) controller.refresh();
    await assets.syncFonts(document);
  }

  async function refreshImages() {
    await ready;
    if (disposed) return;
    const changed = await imageService.refresh();
    if (!disposed) {
      controller.refreshImages(changed);
      if (panel?.isOpen) {
        panel.updateGenerationButtons();
        if (panel.currentTab === 'gallery' && !panel.gallery?.viewing()) await panel.gallery?.refresh();
      }
    }
  }

  async function openManager(options) {
    await ready;
    if (disposed) throw new Error('绘境已关闭');
    if (!panelPromise) {
      panelPromise = import("./manager-panel.js?v=2.28.0").then(({ AvatarManagerPanel }) => {
        if (disposed) throw new Error('绘境已关闭');
        panel = new AvatarManagerPanel(db, avatarSync, styleSync, { document,
          imageService, onImagesChanged:changed=>controller.refreshImages(changed),
          bankAccounts:()=>controller.bankHistory().accounts,
          getSettings: () => settings, updateSettings:setSettings, getReadingSettings: () => assets.settings,
          resolvePreviewAvatar: (name, mood) => assets.resolve(name, mood),
          onPreview: previewStyles, onClose: () => previewStyles(null), onRefresh: refresh,
          onStylesSaved: saveStyles,
          onPromptChanged: refresh, onError: report });
        return panel;
      }).catch(error => { panelPromise = null; throw error; });
    }
    const manager = await panelPromise;
    if (['modules','gallery'].includes(options?.tab)) await refreshImages();
    await manager.open(options);
    return manager;
  }

  async function setSettings(next) {
    const normalized = readSettings({ ...settings, ...next });
    if ('enabled' in next && !('thoughtEnabled' in next)) normalized.thoughtEnabled = normalized.enabled;
    const wasEnabled = renderingEnabled(settings);
    Object.assign(settings, normalized);
    getContext().extensionSettings[SETTINGS_KEY] = { ...settings };
    getContext().saveSettingsDebounced();
    await ready;
    if (disposed) return;
    controller.setSettings(settings);
    if (panel?.isOpen) panel.updateGenerationButtons();
    if ('portraitRules' in next) { assets.cache.clear(); controller.refresh(); }
    if (!renderingEnabled(settings)) { assets.cache.clear(); db.revokeAllUrls(); }
    await syncPrompt();
    if (renderingEnabled(settings) && !wasEnabled) await assets.syncFonts(document);
    if (controls) {
      controls.enabled.checked = settings.masterEnabled;
      controls.count.value = String(settings.recentAiCount);
    }
  }

  function mountControls() {
    if (controls) return;
    const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!container) throw new Error('未找到酒馆扩展设置容器');
    const section = document.createElement('div');
    section.className = 'bd-settings inline-drawer';
    section.innerHTML = `
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>绘境</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <div class="bd-switch-card">
          <div class="bd-switch-copy">
            <span class="bd-switch-title" id="bd-enabled-title">启用渲染</span>
            <p class="bd-switch-description" id="bd-enabled-description">统一控制已选模块及其提示词。</p>
          </div>
          <span class="bd-toggle">
            <input id="bd-enabled" class="bd-enabled bd-toggle-input" type="checkbox" role="switch"
              aria-labelledby="bd-enabled-title" aria-describedby="bd-enabled-description">
            <label class="bd-toggle-label" for="bd-enabled" aria-label="启用渲染"></label>
          </span>
        </div>
        <label class="bd-count-label">最近 AI 回复数量 <input class="bd-count text_pole" type="number" min="1" max="100" step="1"></label>
        <small>按实际 AI 回复计数，较早消息保留酒馆原始显示。</small>
        <button class="bd-manager menu_button" type="button">渲染设置</button>
        <div class="bd-status" role="status"></div>
        <div class="bd-diagnostics" role="status"></div><div class="bd-error" role="alert"></div>
      </div>`;
    container.append(section);
    controls = { section, enabled: section.querySelector('.bd-enabled'), count: section.querySelector('.bd-count'),
      status: section.querySelector('.bd-status'), diagnostics: section.querySelector('.bd-diagnostics'), error: section.querySelector('.bd-error') };
    controls.enabled.checked = settings.masterEnabled;
    controls.count.value = String(settings.recentAiCount);
    controls.enabled.addEventListener('change', () => setSettings({ masterEnabled: controls.enabled.checked }).catch(report));
    controls.count.addEventListener('change', () => setSettings({ recentAiCount: Number(controls.count.value) }).catch(error => {
      controls.count.value = String(settings.recentAiCount); report(error);
    }));
    section.querySelector('.bd-manager').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await openManager({tab:"modules"}); } catch (error) { report(error); } finally { button.disabled = false; }
    });
    renderStatus();
  }

  function start() {
    if (started || disposed) return;
    started = true;
    controller.start();
    const initialized = async () => {
      if (disposed) return;
      try {
        mountControls();
        refreshImages().catch(report);
        await ready;
        if (disposed) return;
        await syncPrompt();
        controller.schedule();
        if (renderingEnabled(settings)) assets.syncFonts(document).catch(report);
        if (syncEnabled) {
          avatarSync.init().then(refresh).catch(report);
          styleSync.refresh().catch(report);
        }
      } catch (error) { report(error); }
    };
    const event = context.eventTypes.APP_READY;
    context.eventSource.on(event, initialized);
    listeners.push(() => context.eventSource.removeListener(event, initialized));
    const chatChanged = () => {
      replacing = null;
      assets.cache.clear();
      syncPrompt().catch(report);
      if (syncEnabled) avatarSync.refreshCurrentScope({ publishLocal: true }).then(refresh).catch(report);
    };
    context.eventSource.on(context.eventTypes.CHAT_CHANGED, chatChanged);
    listeners.push(() => context.eventSource.removeListener(context.eventTypes.CHAT_CHANGED, chatChanged));
    // Both hosts emit this before dropping the old reply for a swipe or regeneration.
    const beforeGeneration = context.eventTypes.GENERATION_AFTER_COMMANDS || context.eventTypes.GENERATION_STARTED;
    if (beforeGeneration) {
      const prepare = type=>{
        replacing = type==='swipe' || type==='regenerate' ? getContext().chat?.at(-1) : null;
        syncBank();
      };
      context.eventSource.on(beforeGeneration,prepare);
      listeners.push(()=>context.eventSource.removeListener(beforeGeneration,prepare));
    }
    for (const key of ['CHAT_LOADED','MESSAGE_UPDATED','MESSAGE_EDITED','MESSAGE_SWIPED','MESSAGE_SWIPE_DELETED',
      'MESSAGE_DELETED','MESSAGE_RECEIVED','GENERATION_STOPPED','GENERATION_ENDED','PERSONA_CHANGED']) {
      const event = context.eventTypes[key];
      if (!event) continue;
      const update = ()=>{
        if (['MESSAGE_RECEIVED','GENERATION_STOPPED','GENERATION_ENDED'].includes(key)) replacing = null;
        syncBank();
      };
      context.eventSource.on(event,update);
      listeners.push(()=>context.eventSource.removeListener(event,update));
    }
    const resume = () => {
      if (document.visibilityState === 'hidden' || disposed) return;
      refreshImages().catch(report);
      if (!syncEnabled) return;
      Promise.all([avatarSync.refreshCurrentScope({ publishLocal: true }), styleSync.refresh()]).then(refresh).catch(report);
    };
    document.addEventListener('visibilitychange', resume);
    document.defaultView.addEventListener('online', resume);
    const onPageHide = event => {
      // Back/forward cache restores this same document without running APP_READY again.
      if (!event.persisted) void dispose();
    };
    document.defaultView.addEventListener('pagehide', onPageHide);
    listeners.push(() => document.removeEventListener('visibilitychange', resume),
      () => document.defaultView.removeEventListener('online', resume),
      () => document.defaultView.removeEventListener('pagehide', onPageHide));
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    promptRevision++;
    controller.dispose();
    for (const id of Object.values(PROMPT_IDS)) getContext().setExtensionPrompt(id, '', 1, 0, false, 0);
    for (const off of listeners) off();
    panel?.destroy();
    avatarSync?.destroy(); styleSync?.destroy(); assets.destroy();
    controls?.section.remove();
    await ready.catch(() => {});
    db.revokeAllUrls(); db.db?.close();
    configureContext(null);
  }

  return { start, dispose, setSettings, refresh, openManager, controller, assets, ready, get panel() { return panel; } };
}
