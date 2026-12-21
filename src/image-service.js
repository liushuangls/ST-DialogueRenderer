import { contentId } from "./portrait-sources.js?v=2.21.0";
import { speakerName } from "./role-rules.js?v=2.21.0";
import { openaiImages } from "./openai-images.js?v=2.21.0";

export const imageProviders = [openaiImages];
function providerFor(id) {
  const provider = imageProviders.find(item=>item.id === id);
  if (!provider) throw new Error('不支持的生图服务，请重新配置');
  return provider;
}
const scopeKey = 'dialogue_renderer_image_scope';
const defaults = { provider:openaiImages.id, mode:'off', base:'', model:openaiImages.defaultModel, key:'', references:true };

async function reference(assets, name, signal) {
  const {avatar,poolId} = await assets.resolve(name,'');
  // A randomly assigned icon is not evidence of the character's appearance.
  if (!avatar || poolId || /\/portraits\/s\d\d\.png(?:\?|$)/.test(avatar)) return null;
  const response = await fetch(avatar,{signal});
  if (!response.ok) throw new Error('读取「'+name+'」的参考图失败');
  const blob = await response.blob();
  return {name,blob};
}

export class ImageService {
  constructor(db,assets,accountStorage) {
    this.db = db;
    this.assets = assets;
    this.accountStorage = accountStorage;
    this.account = '';
    this.config = {...defaults};
    this.pending = new Map();
  }

  async init() {
    // Only a namespace is kept in the host account. Secrets and preferences stay on this device.
    if (this.accountStorage) {
      this.account = this.accountStorage.getItem(scopeKey);
      if (!this.account) return;
    }
    const saved = await this.db.readStoryImage(['settings',this.account]);
    if (saved) this.config = saved;
  }

  async save({provider,mode,base,model,key,references}) {
    const service = providerFor(provider);
    if (!['off','manual','auto'].includes(mode)) throw new Error('未知生图模式');
    const next = {provider,mode,model:model.trim(),references,key:key.trim(),
      base:(base.trim() || mode !== 'off') ? service.normalizeBase(base) : ''};
    if (mode !== 'off' && !next.model) throw new Error('请填写生图模型');
    if (!next.key && provider === this.config.provider && next.base === this.config.base) next.key = this.config.key;
    if (this.accountStorage && !this.account) {
      this.account = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
      this.accountStorage.setItem(scopeKey,this.account);
    }
    await this.db.writeStoryImage(['settings',this.account],next);
    this.cancel();
    this.config = next;
  }

  async reset() {
    await this.db.writeStoryImage(['settings',this.account],defaults);
    this.cancel();
    this.config = {...defaults};
  }

  cancel() {
    for (const task of this.pending.values()) task.controller.abort();
    this.pending.clear();
  }

  // Include the source message and swipe, but not the transient DOM or display settings.
  picture(scope,entry,userName,isCurrent = ()=>true) {
    const participants = [...new Set(entry.participants.map(n=>speakerName(n,userName)))];
    const key = JSON.stringify([this.account,scope,entry.room,entry.name,participants,entry.text]);
    const cacheKey = contentId(new Blob([key])).then(hash=>['result',hash]);
    const read = async () => this.db.readStoryImage(await cacheKey);
    return {
      load: () => this.pending.get(key)?.promise ?? read(),
      generate: (replace=false) => {
        if (this.pending.has(key)) return this.pending.get(key).promise;
        const config = this.config;
        if (config.mode === 'off') throw new Error('生图已关闭');
        const controller = new AbortController();
        const signal = controller.signal;
        const run = async () => {
          if (!replace) {
            const saved = await read();
            if (saved) return saved;
          }
          signal.throwIfAborted();
          // A chat may have changed during the cache lookup. Never resolve another card's portraits.
          if (!isCurrent()) throw new Error('已切换会话，请重试');
          const timer = setTimeout(()=>controller.abort(),240000);
          try {
            const references = config.references
              ? (await Promise.all(participants.map(name=>reference(this.assets,name,signal)))).filter(Boolean) : [];
            signal.throwIfAborted();
            const input = {participants,references,description:entry.text};
            const blob = await providerFor(config.provider).generate(config,input,signal);
            signal.throwIfAborted();
            await this.db.writeStoryImage(await cacheKey,blob);
            return blob;
          } finally { clearTimeout(timer); }
        };
        const promise = run().finally(()=>{
          if (this.pending.get(key)?.controller === controller) this.pending.delete(key);
        });
        this.pending.set(key,{controller,promise});
        return promise;
      },
    };
  }
}
