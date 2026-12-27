import { storyCardScope } from "./context.js?v=2.41.7";
import { decorateMessage, PROTECTED_VIEWS } from "./dom-renderer.js?v=2.41.7";
import { PUPPY_GROUPS } from "./puppy-stickers.js?v=2.41.7";
import { readSettings, recentAiMessageIds, renderingEnabled, SETTINGS_KEY } from "./settings.js?v=2.41.7";
import { MODULES, usesNai } from "./modules.js?v=2.41.7";
import { isDialogueCandidate } from "./protocol.js?v=2.41.7";
import { findProfile } from "./social-profile.js?v=2.41.7";
import { contactHistory } from "./contacts.js?v=2.41.7";
import { icon } from "./story-cards.js?v=2.41.7";
import { roleResolver } from "./role-rules.js?v=2.41.7";
import { collectAppearances } from "./appearance.js?v=2.41.7";

const conversationKey=context=>JSON.stringify([storyCardScope(context),context.characterId,
  context.getCurrentChatId?.() ?? context.chatId,context.name1?.trim() || '']);

export class DialogueController {
  constructor({ getContext, assets, imageService, onAppearances, onAvatar, document, ready = Promise.resolve(), onError = console.error, onDiagnostics = () => {}, chatSurface, initialSettings }) {
    this.getContext = getContext;
    this.assets = assets;
    this.imageService = imageService;
    this.onAppearances = onAppearances;
    this.received = new Map();
    this.onAvatar = onAvatar;
    this.document = document;
    this.ready = ready;
    this.onError = onError;
    this.onDiagnostics = onDiagnostics;
    this.diagnosticSignature = '';
    this.active = new Map();
    this.mounted = new Map();
    this.dirty = new Set();
    this.listeners = [];
    this.frame = null;
    this.chatKey = null;
    this.disposed = false;
    this.managed = chatSurface?.isManagedOwnershipRequired?.() === true;
    this.settings = initialSettings ?? readSettings(getContext().extensionSettings?.[SETTINGS_KEY]);
    // Registration must be synchronous, before the first managed projection.
    if (this.managed) this.registration = chatSurface.registerParticipant({
      id: 'dialogue-renderer/message-content',
      protocolVersion: chatSurface.protocolVersion,
      didCommitContent: ({ mesid, content, signal }) => {
        const lease = { content, signal };
        this.mounted.set(mesid, lease);
        this.ready.then(() => {
          if (!signal.aborted && this.mounted.get(mesid) === lease) this.schedule();
        }).catch(onError);
        return () => {
          if (this.mounted.get(mesid) !== lease) return;
          this.release(mesid);
          this.mounted.delete(mesid);
        };
      },
    });
  }

  start() {
    const { eventSource, eventTypes } = this.getContext();
    for (const name of ['APP_READY', 'CHAT_CHANGED', 'CHAT_LOADED', 'CHARACTER_MESSAGE_RENDERED',
      'MESSAGE_UPDATED', 'MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED', 'MESSAGE_DELETED', 'MORE_MESSAGES_LOADED',
      'GENERATION_ENDED', 'GENERATION_STOPPED', 'PERSONA_CHANGED', 'PERSONA_UPDATED']) {
      const event = eventTypes[name];
      if (!event) continue;
      const listener = () => this.ready.then(() => this.schedule()).catch(this.onError);
      eventSource.on(event, listener);
      this.listeners.push(() => eventSource.removeListener(event, listener));
    }
    // Only a newly received reply can authorize automatic work. Mounting history,
    // switching chats, reopening settings and restoring a cached page do not.
    if (eventTypes.MESSAGE_RECEIVED) {
      const received = (id,type) => {
        const context = this.getContext();
        const message = context.chat?.[id];
        const config=this.imageService?.config;
        const auto=config?.mode==='auto';
        if (!this.settings.masterEnabled || !this.settings.imagesEnabled || (!auto && config?.mode!=='manual')
            || !message || type === 'first_message' || context.streamingProcessor?.isStopped
            || !/@(?:image|photo):/.test(message.mes)) return;
        this.received.set(Number(id),{message,body:message.mes,swipe:message.swipe_id,auto,chat:conversationKey(context)});
        this.ready.then(()=>this.schedule()).catch(this.onError);
      };
      eventSource.on(eventTypes.MESSAGE_RECEIVED,received);
      this.listeners.push(()=>eventSource.removeListener(eventTypes.MESSAGE_RECEIVED,received));
    }
    if (!this.managed) {
      this.observer = new this.document.defaultView.MutationObserver(records => {
        let relevant = false;
        for (const record of records) {
          const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
          if (node?.closest(PROTECTED_VIEWS + ',code')) continue;
          const content = node?.closest('.mes_text');
          if (content) {
            const message = content.closest('.mes[mesid]');
            if (message) { this.dirty.add(Number(message.getAttribute('mesid'))); relevant = true; }
          } else if (record.type === 'childList') {
            const changedContent = [...record.addedNodes, ...record.removedNodes].some(child => child.nodeType === 1
              && (child.matches('.mes[mesid],.mes_text') || child.querySelector('.mes[mesid],.mes_text')));
            if (changedContent) {
              const message = node?.closest('.mes[mesid]');
              if (message) this.dirty.add(Number(message.getAttribute('mesid')));
              relevant = true;
            }
          }
        }
        if (relevant) this.schedule();
      });
      this.observe();
    }
    this.ready.then(() => this.schedule()).catch(this.onError);
  }

  observe() {
    const chat = this.document.getElementById('chat');
    if (chat && this.observer && renderingEnabled(this.settings)) {
      this.observer.observe(chat, { childList: true, subtree: true, characterData: true });
    }
  }

  mutate(callback) {
    // Our own replacements must never enqueue another formatting pass.
    this.observer?.disconnect();
    try { return callback(); } finally { if (!this.disposed) this.observe(); }
  }

  schedule() {
    if (this.disposed || this.frame !== null || (!renderingEnabled(this.settings) && this.active.size === 0)) return;
    this.frame = this.document.defaultView.requestAnimationFrame(() => {
      this.frame = null;
      try { this.reconcile(); } catch (error) {
        this.onError(error);
        this.registration?.fault(error);
      }
    });
  }

  release(id) {
    const entry = this.active.get(id);
    if (!entry) return;
    this.mutate(() => entry.view.dispose({ replacementRoot: this.contentFor(id) }));
    this.active.delete(id);
  }

  contentFor(id) {
    return this.managed ? this.mounted.get(id)?.content
      : this.document.querySelector(`#chat > .mes[mesid="${id}"] .mes_text`);
  }

  profileOptions(context) {
    return {
      bannerScope:storyCardScope(context),
      onBannerChange: () => this.refresh(),
      onProfile: author => this.openProfile(author),
      onContact: name => this.openContact(name),
    };
  }

  closeProfile() {
    const active = this.profileDialog;
    if (!active) return;
    this.profileDialog = null;
    active.view.dispose();
    active.dialog.close?.();
    active.dialog.remove();
  }

  openProfile(author) {
    const context = this.getContext();
    const lines = findProfile(context,author);
    if (lines) this.openDetails('个人主页',lines);
  }

  openContact(name) {
    const history = contactHistory(this.getContext(),name,this.settings,this.assets.settings.style_globalAvatarFallback);
    this.openDetails('联系人资料','@contact:'+name+'|-|-|-|-|-',history);
  }

  openDetails(title,lines,history) {
    const context = this.getContext();
    this.closeProfile();
    const doc = this.document;
    const dialog = doc.createElement('dialog');
    dialog.className = 'bd-profile-dialog';
    dialog.id = 'bd-profile-dialog';
    dialog.setAttribute('aria-label',title);
    if (history) dialog.classList.add('bd-contact-dialog');
    const close = doc.createElement('button');
    close.className = 'bd-profile-close';
    close.type = 'button';
    close.setAttribute('aria-label','关闭'+title);
    close.append(icon(doc,'close'));
    const root = doc.createElement('div');
    root.tabIndex = -1;
    root.setAttribute('autofocus','');
    const p = doc.createElement('p');
    // History may not be mounted. Treat its text as data, never as raw HTML.
    p.textContent = lines;
    root.append(p);
    dialog.append(root,close);
    const view = decorateMessage(root,this.assets,{
      ...this.settings, ...this.profileOptions(context), userName:context.name1?.trim() || '',
      contactHistory:history,
      onAvatar: name => { this.closeProfile(); this.onAvatar?.(name); },
    });
    this.profileDialog = {dialog,view,contact:!!history};
    const dismiss = () => { if (this.profileDialog?.dialog === dialog) this.closeProfile(); };
    close.addEventListener('click',dismiss);
    dialog.addEventListener('close',dismiss);
    dialog.addEventListener('click',event=>{ if (event.target === dialog) dismiss(); });
    doc.body.append(dialog);
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open','');
  }

  reconcile() {
    if (this.disposed) return;
    const context = this.getContext();
    const userName = context.name1?.trim() || '';
    const key = conversationKey(context);
    if (key !== this.chatKey) {
      this.closeProfile();
      // The first reply can arrive in the same frame as the chat switch.
      for (const [id,pending] of this.received) if (pending.chat!==key) this.received.delete(id);
      for (const id of [...this.active.keys()]) this.release(id);
      this.assets.cache.clear();
      this.chatKey = key;
    }
    const selected = renderingEnabled(this.settings)
      ? recentAiMessageIds(context.chat || [], this.settings.recentAiCount) : new Set();
    const stream = context.streamingProcessor;
    const streamingId = stream && !stream.isFinished && !stream.isStopped ? stream.messageId : null;
    for (const [id, entry] of this.active) {
      const moved = !this.managed && Number(entry.content.closest('.mes[mesid]')?.getAttribute('mesid')) !== id;
      if (!selected.has(id) || !entry.content.isConnected || moved || this.dirty.has(id) || entry.streaming !== (id === streamingId)) this.release(id);
    }
    this.dirty.clear();
    for (const id of selected) {
      if (this.active.has(id)) continue;
      const lease = this.managed ? this.mounted.get(id) : null;
      const content = this.contentFor(id);
      if (!content?.isConnected || lease?.signal.aborted) continue;
      // Avoid styling unrelated messages, tool output and third-party HTML frontends.
      const raw = String(context.chat[id]?.mes || '');
      if (!raw.split('\n').some(line => isDialogueCandidate(line, this.settings))) continue;
      if (content.querySelector('[data-bd-owned]')) continue;
      const streaming = id === streamingId;
      const message = context.chat[id];
      const profile = this.profileOptions(context);
      const chatId = context.getCurrentChatId?.() ?? context.chatId;
      const imageScope = [profile.bannerScope,chatId,
        message.send_date ?? id,message.swipe_id ?? 0];
      const view = this.mutate(() => decorateMessage(content, this.assets, {
        ...this.settings, ...profile, signal: lease?.signal, streaming, userName, onAvatar:this.onAvatar,
        bankResolve:raw.includes('@bank:') ? roleResolver(context,this.settings,this.assets.settings.style_globalAvatarFallback) : undefined,
        imageService:this.imageService, imageScope,
        isCurrentChat:()=>{
          const current = this.getContext();
          return current.chat[id] === message && conversationKey(current)===key;
        },
      }));
      this.active.set(id, { content, view, streaming });
    }
    for (const [id,received] of this.received) {
      const message = context.chat[id];
      if (!selected.has(id) || message !== received.message || message.mes !== received.body || message.swipe_id !== received.swipe) {
        this.received.delete(id);
        continue;
      }
      const entry = this.active.get(id);
      if (id===streamingId || entry?.streaming) continue;
      if (!stream?.isStopped && !received.collected && this.onAppearances && usesNai(this.imageService.storyConfig())) {
        received.collected=true;
        const rules=collectAppearances(context,message,this.settings,this.assets.settings.style_globalAvatarFallback);
        if (rules) this.onAppearances(rules).catch(this.onError);
      }
      if (!entry && received.auto) continue;
      this.received.delete(id);
      if (received.auto && this.imageService.config.mode === 'auto' && !stream?.isStopped) entry.view.generateImages?.();
    }
    const diagnostics = [...this.active].flatMap(([mesid, entry]) => entry.view.diagnostics.map(issue => ({ mesid, ...issue })));
    const signature = JSON.stringify(diagnostics);
    if (signature !== this.diagnosticSignature) {
      this.diagnosticSignature = signature;
      this.onDiagnostics(diagnostics);
    }
  }

  refreshImages(rebuild = true) {
    if (!rebuild) {
      for (const {view} of this.active.values()) view.refreshImages?.();
      return;
    }
    this.received.clear();
    for (const [id,entry] of this.active) {
      if (entry.content.querySelector('.bd-story-image')) this.dirty.add(id);
    }
    this.reconcile();
  }

  setSettings(settings) {
    const next = readSettings(settings);
    if (!next.masterEnabled || !next.imagesEnabled) {
      this.received.clear();
      this.imageService?.cancel();
    }
    if (!next.masterEnabled || (this.profileDialog?.contact ? !next.onlineEnabled : !next.socialEnabled)) this.closeProfile();
    const changed = ({key}) => next[key] !== this.settings[key];
    const modulesChanged = next.masterEnabled !== this.settings.masterEnabled || MODULES.some(changed);
    const puppiesChanged = PUPPY_GROUPS.some(changed);
    const maskChanged = next.thoughtMaskEnabled !== this.settings.thoughtMaskEnabled;
    if (modulesChanged || puppiesChanged || maskChanged) {
      for (const [id,entry] of this.active) {
        if (modulesChanged || (puppiesChanged && entry.content.querySelector('.bd-chat-row[data-kind=sticker]'))
          || (maskChanged && entry.content.querySelector('.dc-msg[data-thought="1"]'))) this.dirty.add(id);
      }
    }
    this.settings = next;
    this.observer?.disconnect();
    this.reconcile();
    this.observe();
  }

  refresh() {
    // Resource sync must not collapse the message between frames and lose the
    // host's reading position. Content changes are handled separately by reconcile.
    for (const entry of this.active.values()) entry.view.updateAssets();
    this.profileDialog?.view.updateAssets();
    this.schedule();
  }

  previewStyles(changes) {
    this.assets.setPreview(changes);
    for (const entry of this.active.values()) entry.view.updateStyles(this.assets.settings);
    this.profileDialog?.view.updateStyles(this.assets.settings);
  }

  dispose() {
    this.disposed = true;
    this.received.clear();
    this.imageService?.cancel();
    this.closeProfile();
    if (this.frame !== null) this.document.defaultView.cancelAnimationFrame(this.frame);
    this.frame = null;
    this.observer?.disconnect();
    for (const off of this.listeners) off();
    this.listeners = [];
    for (const id of [...this.active.keys()]) this.release(id);
    this.mounted.clear();
  }
}
