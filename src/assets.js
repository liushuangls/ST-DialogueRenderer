import { assignedReference } from "./portrait-reference.js?v=2.40.14";
import { DEFAULT_MOOD_GROUPS, STYLE_DEFAULTS, readingSettings, normalizeMoodConfig } from "./config.js?v=2.40.14";
import { GLOBAL_CHAR_ID, getCurrentCharId, getCurrentContext } from "./context.js?v=2.40.14";
import { FontCatalog } from "./fonts.js?v=2.40.14";

import { canonicalName } from "./role-rules.js?v=2.40.14";
import { SETTINGS_KEY } from "./settings.js?v=2.40.14";
import { groupedAvatarPool, pickPoolAvatar, poolPortraitUrl } from "./avatar-pool.js?v=2.40.14";

export class RenderAssets {
  constructor(db, { onError = console.error, fonts = new FontCatalog() } = {}) {
    this.db = db;
    this.onError = onError;
    this.fonts = fonts;
    this.savedSettings = { ...STYLE_DEFAULTS };
    this.preview = null;
    this.moods = new Map();
    this.cache = new Map();
    this.pool = null;
    this.fontUrls = new Map();
    this.fontNodes = [];
    this.fontSignature = null;
    this.fontRevision = 0;
    this.revision = 0;
    this.destroyed = false;
    this.updateMoodGroups(DEFAULT_MOOD_GROUPS);
  }

  get settings() { return { ...this.savedSettings, ...this.preview }; }

  setPreview(changes) { this.preview = changes ? { ...changes } : null; }

  updateMoodGroups(groups) {
    this.moods = new Map(groups.flatMap(group => group.words.map(word => [word, group])));
  }

  async refresh() {
    if (this.destroyed) return;
    const revision = ++this.revision;
    const config = await this.db.getAllConfig();
    if (this.destroyed || revision !== this.revision) return;
    this.savedSettings = readingSettings(config);
    this.updateMoodGroups(config.mood_config === undefined ? DEFAULT_MOOD_GROUPS
      : normalizeMoodConfig(JSON.parse(config.mood_config)).groups);
    this.cache.clear();
    this.pool = null;
  }

  getMood(text) { return this.moods.get(text.trim()) || null; }

  portraitIdentity(name) {
    const charId = getCurrentCharId();
    const groupId = getCurrentContext().groupId;
    const scope = charId || (groupId != null && groupId !== '' ? 'group:' + groupId : 'no-card');
    const globalFallback = this.settings.style_globalAvatarFallback === true;
    const rules = getCurrentContext().extensionSettings?.[SETTINGS_KEY]?.portraitRules || {};
    const groupKey = rules[charId]?.pool || 'simple';
    const primary = canonicalName(rules[charId], name);
    const shared = globalFallback ? canonicalName(rules[GLOBAL_CHAR_ID], primary) : primary;
    return {charId,primary,shared,scope,groupKey,globalFallback};
  }

  async resolveReference(name) {
    const {charId,primary,shared,globalFallback} = this.portraitIdentity(name);
    const local = charId ? await assignedReference(this.db,charId,primary) : null;
    if (local || !globalFallback) return local;
    return assignedReference(this.db,GLOBAL_CHAR_ID,shared);
  }

  resolve(name, mood) {
    const {charId,primary,shared,scope,groupKey,globalFallback} = this.portraitIdentity(name);
    const group = this.getMood(mood);
    const key = JSON.stringify([scope, primary.toLowerCase(), shared.toLowerCase(), group?.id, globalFallback, groupKey]);
    if (!this.cache.has(key)) {
      const pending = this.resolveUncached(charId, primary, group?.id, globalFallback, scope, groupKey, shared);
      this.cache.set(key, pending);
      pending.catch(() => { if (this.cache.get(key) === pending) this.cache.delete(key); });
    }
    return this.cache.get(key);
  }

  async resolveUncached(charId, name, moodId, globalFallback, scope, groupKey, shared) {
    let avatar = charId && moodId ? await this.db.getMoodAvatarBlobUrl(charId, name, moodId) : null;
    if (!avatar && charId) avatar = await this.db.getBlobUrl(charId, name);
    if (!avatar && globalFallback && moodId) avatar = await this.db.getMoodAvatarBlobUrl(GLOBAL_CHAR_ID, shared, moodId);
    if (!avatar && globalFallback) avatar = await this.db.getBlobUrl(GLOBAL_CHAR_ID, shared);
    if (avatar) return { avatar };
    if (!this.pool) {
      const loading = groupedAvatarPool(this.db);
      this.pool = loading;
      loading.catch(() => { if (this.pool === loading) this.pool = null; });
    }
    const pools = await this.pool;
    const candidates = (pools.find(group => group.id === groupKey) || pools.find(group => group.id === 'simple'))?.items || [];
    if (!candidates.length) return { avatar: null };
    const pick = pickPoolAvatar(candidates, scope, shared);
    return { avatar: await poolPortraitUrl(this.db, pick), poolId: pick.id };
  }

  async syncFonts(doc) {
    if (this.destroyed) return;
    const revision = ++this.fontRevision;
    const [fonts, local, cssSources] = await Promise.all([
      this.fonts.getRemote(this.settings.style_fontConfigUrl),
      this.db.listLocalFonts(), this.db.getCssFontSources(),
    ]);
    if (this.destroyed || revision !== this.fontRevision) return;
    const signature = JSON.stringify([fonts, cssSources, local.map(font =>
      [font.id, font.family, font.createdAt, font.fontBlob?.size, font.mimeType])]);
    if (signature === this.fontSignature) return;
    const cssUrls = new Set(cssSources.map(source => source.url));
    const rules = [];
    const nextUrls = new Map();
    const nextNodes = [];
    try {
      for (const font of fonts) {
        if (font.type === 'css') cssUrls.add(font.url);
        else rules.push(`@font-face{font-family:${JSON.stringify(font.family)};src:url(${JSON.stringify(font.url)});font-display:swap}`);
      }
      for (const font of local) {
        if (!font.family || !font.fontBlob) throw new Error('本地字体记录缺少字体族或内容');
        const url = URL.createObjectURL(font.fontBlob);
        nextUrls.set(font.id, url);
        rules.push(`@font-face{font-family:${JSON.stringify(font.family)};src:url(${JSON.stringify(url)});font-display:swap}`);
      }
      if (rules.length) {
        const node = doc.createElement('style');
        node.textContent = rules.join('\n'); nextNodes.push(node);
      }
      for (const url of cssUrls) {
        if (typeof url !== 'string' || !url.trim()) throw new Error('CSS 字体源 URL 无效');
        const node = doc.createElement('link');
        node.rel = 'stylesheet'; node.href = url; nextNodes.push(node);
      }
      // Keep the current font set intact until its replacement is fully prepared.
      doc.head.append(...nextNodes);
    } catch (error) {
      for (const node of nextNodes) node.remove();
      for (const url of nextUrls.values()) URL.revokeObjectURL(url);
      throw error;
    }
    for (const node of this.fontNodes) node.remove();
    for (const url of this.fontUrls.values()) URL.revokeObjectURL(url);
    this.fontNodes = nextNodes; this.fontUrls = nextUrls; this.fontSignature = signature;
  }

  destroy() {
    this.destroyed = true;
    this.revision++; this.fontRevision++;
    this.fonts.destroy(); this.cache.clear();
    for (const node of this.fontNodes) node.remove();
    for (const url of this.fontUrls.values()) URL.revokeObjectURL(url);
    this.fontNodes = []; this.fontUrls.clear();
  }
}
