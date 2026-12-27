import { MODULES } from "./modules.js?v=2.41.4";

// The gallery switch also gates avatar generation. Changing genre must never enable it.
export const PRESET_MODULES = MODULES.filter(m => m.id !== 'image');
const core = ['say','think','scene','letter'];
function genre(name,{only,off=[]}={}) {
  const flags = Object.fromEntries(PRESET_MODULES.map(({id,key})=>[key,only ? only.includes(id) : !off.includes(id)]));
  return { name, flags, only, off, count:Object.values(flags).filter(Boolean).length };
}

export const MODULE_PRESETS = {
  modern:   genre('现代'),
  ancient:  genre('古代',{only:core}),
  fantasy:  genre('奇幻',{only:[...core,'memo']}),
  survival: genre('末世',{off:['moment','post','trend','bank']}),
};

const record = value => value && typeof value === 'object' && !Array.isArray(value);

export function readCardModules(value = {}) {
  if (!record(value)) throw new Error('角色卡模块预设格式无效');
  for (const [scope,entry] of Object.entries(value)) {
    if (!/^(card|group):.+/.test(scope) || !record(entry) || !record(entry.edits)
        || typeof entry.preset !== 'string' || (entry.preset !== 'global' && !Object.hasOwn(MODULE_PRESETS,entry.preset))) {
      throw new Error('角色卡模块预设无效：'+scope);
    }
    for (const [id,edits] of Object.entries(entry.edits)) {
      if (!Object.hasOwn(MODULE_PRESETS,id) || !record(edits)
          || Object.entries(edits).some(([key,on]) => !Object.hasOwn(MODULE_PRESETS[id].flags,key) || typeof on !== 'boolean')) {
        throw new Error('角色卡模块开关无效：'+scope+' / '+id);
      }
    }
  }
  return value;
}

export function settingsForCard(saved,scope) {
  const entry = saved.cardModules[scope];
  if (!entry || entry.preset === 'global') return saved;
  return { ...saved, ...MODULE_PRESETS[entry.preset].flags, ...entry.edits[entry.preset] };
}

export function selectPreset(settings,scope,preset,overrides) {
  if (!scope) throw new Error('请先选择角色卡或群聊');
  const cardModules = { ...settings.cardModules };
  const edits = { ...cardModules[scope]?.edits };
  if (overrides) {
    if (Object.keys(overrides).length) edits[preset] = overrides;
    else delete edits[preset];
  }
  if (preset === 'global' && !Object.keys(edits).length) delete cardModules[scope];
  else cardModules[scope] = { preset, edits };
  return { cardModules };
}

// Store only the switches that differ from this genre. Other settings always
// merge into the saved global values, never into a resolved card's switches.
export function routeModuleChanges(saved,scope,changes) {
  const entry = saved.cardModules[scope];
  if (!entry || entry.preset === 'global') return changes;
  const { preset } = entry;
  const flags = MODULE_PRESETS[preset].flags;
  const edits = { ...entry.edits[preset] };
  const patch = { ...changes };
  let changed = false;
  for (const key of Object.keys(flags)) {
    if (!Object.hasOwn(patch,key)) continue;
    if (patch[key] === flags[key]) delete edits[key];
    else edits[key] = patch[key];
    delete patch[key];
    changed = true;
  }
  return changed ? { ...patch, ...selectPreset(saved,scope,preset,edits) } : changes;
}
