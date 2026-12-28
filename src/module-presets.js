import { MODULES } from "./modules.js?v=2.42.0";

// The gallery switch also gates avatar generation. Changing genre must never enable it.
export const PRESET_MODULES = MODULES.filter(m => m.id !== 'image');
const core = ['say','think','scene','letter'];
function genre(name,{only,off=[]}={}) {
  const flags = Object.fromEntries(PRESET_MODULES.map(({id,key})=>[key,only ? only.includes(id) : !off.includes(id)]));
  return { name, flags:Object.freeze(flags), count:Object.values(flags).filter(Boolean).length };
}

export const MODULE_PRESETS = {
  modern:   genre('现代'),
  ancient:  genre('古代',{only:core}),
  fantasy:  genre('奇幻',{only:[...core,'memo']}),
  survival: genre('末世',{off:['moment','post','trend','bank']}),
};

const record = value => value && typeof value === 'object' && !Array.isArray(value);

// 2.41.4 kept edits per genre. Read the active mix without rewriting other
// cards. The first explicit edit replaces just this card with one switch set.
function cardFlags(entry) {
  if (!entry || entry.preset==='global') return null;
  if (!Object.hasOwn(entry,'preset')) return entry;
  return { ...MODULE_PRESETS[entry.preset].flags, ...entry.edits[entry.preset] };
}

const keys = new Set(PRESET_MODULES.map(m=>m.key));
export function readCardModules(value = {}) {
  if (!record(value)) throw new Error('角色卡模块配置格式无效');
  for (const [scope,entry] of Object.entries(value)) {
    if (!/^(card|group):.+/.test(scope) || !record(entry)) throw new Error('角色卡模块配置无效：'+scope);
    if (Object.hasOwn(entry,'preset')) {
      if (!record(entry.edits) || typeof entry.preset!=='string' ||
          (entry.preset!=='global' && !Object.hasOwn(MODULE_PRESETS,entry.preset))) {
        throw new Error('角色卡原预设无效：'+scope);
      }
    }
    const flags = cardFlags(entry);
    if (flags && (Object.keys(flags).length!==keys.size ||
        Object.entries(flags).some(([key,on])=>!keys.has(key) || typeof on!=='boolean'))) {
      throw new Error('角色卡模块开关无效：'+scope);
    }
  }
  return value;
}

export function settingsForCard(saved,scope) {
  const flags = cardFlags(saved.cardModules[scope]);
  return flags ? { ...saved, ...flags } : saved;
}

export function routeModuleChanges(saved,scope,changes) {
  if (!scope || !Object.keys(changes).some(key=>keys.has(key))) return changes;
  const current = settingsForCard(saved,scope);
  const patch = { ...changes };
  const flags = {};
  for (const key of keys) {
    flags[key] = Object.hasOwn(patch,key) ? patch[key] : current[key];
    delete patch[key];
  }
  return { ...patch, cardModules:{ ...saved.cardModules, [scope]:flags } };
}
