import { MODULES, NAI_IMAGE_PROMPT, IMAGE_PACING, ROUTED_IMAGE_PROMPT, moduleEnabled } from "./modules.js?v=2.43.0";
import { PUPPY_GROUPS } from "./puppy-stickers.js?v=2.43.0";
import { readCardModules } from "./module-presets.js?v=2.43.0";

export const SETTINGS_KEY = 'dialogue_renderer';
export const DEFAULT_SETTINGS = Object.freeze({
  aiProfileId:'',imagePacing:'medium',naiAutoReview:true,
  masterEnabled:true, enabled:true, thoughtEnabled:true, thoughtMaskEnabled:true, onlineEnabled:true, imagesEnabled:true,
  ...Object.fromEntries(PUPPY_GROUPS.map(({key}) => [key,true])),
  callsEnabled:true, notificationsEnabled:true, momentsEnabled:true, sceneEnabled:true, socialEnabled:true,
  trendsEnabled:true, lettersEnabled:true, memosEnabled:true, mailEnabled:true, newsEnabled:true, bankEnabled:true, recentAiCount:3,
});

export function renderingEnabled(settings) {
  return MODULES.some(module => moduleEnabled(settings, module));
}

export function readSettings(value) {
  const settings = { ...DEFAULT_SETTINGS };
  // An existing installation may have explicitly opted out of all built-in packs.
  if (value?.puppyDailyEnabled === false && value?.puppySocialEnabled === false) {
    settings.puppyReactionEnabled = false;
    settings.puppyCompanyEnabled = false;
  }
  for (const {key,name} of [...MODULES, ...PUPPY_GROUPS, {key:'masterEnabled', name:'渲染总'},
    {key:'thoughtMaskEnabled', name:'心声遮罩'},{key:'naiAutoReview',name:'画风智能补选'}]) {
    const fallback = key === 'thoughtEnabled' ? settings.enabled : settings[key];
    settings[key] = value?.[key] ?? fallback;
    if (typeof settings[key] !== 'boolean') throw new Error(name + '开关必须是布尔值');
  }
  const count = value?.recentAiCount ?? DEFAULT_SETTINGS.recentAiCount;
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('最近 AI 回复数量必须是 1–100 的整数');
  settings.recentAiCount = count;
  const pacing=value?.imagePacing ?? value?.naiPacing ?? DEFAULT_SETTINGS.imagePacing;
  if (typeof pacing!=='string' || !Object.hasOwn(IMAGE_PACING,pacing)) throw new Error('配图节奏无效，请选择少、中或多');
  settings.imagePacing=pacing;
  settings.modulePrompts = {};
  for (const { id } of [...MODULES, NAI_IMAGE_PROMPT, ROUTED_IMAGE_PROMPT]) {
    const prompt = value?.modulePrompts?.[id];
    if (prompt !== undefined) {
      if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('模块提示词不能为空');
      settings.modulePrompts[id] = prompt;
    }
  }
  settings.portraitRules = value?.portraitRules ?? {};
  settings.cardModules = readCardModules(value?.cardModules);
  if (typeof value?.aiProfileId==='string') settings.aiProfileId=value.aiProfileId;
  if (typeof value?.portraitStyleId==='string' && value.portraitStyleId) settings.portraitStyleId=value.portraitStyleId;
  return settings;
}

export function recentAiMessageIds(chat, count) {
  const ids = new Set();
  for (let i = chat.length - 1; i >= 0 && ids.size < count; i--) {
    const message = chat[i];
    if (!message || message.is_user || message.is_system || message.role === 'tool'
        || message.extra?.type === 'narrator') continue;
    ids.add(i);
  }
  return ids;
}
