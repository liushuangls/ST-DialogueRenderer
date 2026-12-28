import { GLOBAL_CHAR_ID, storageCharIdFromSyncScope } from "./context.js?v=2.42.1";
import { parseDialogueLine } from "./protocol.js?v=2.42.1";

export const nameKey = value => value.trim().normalize('NFKC').toLowerCase();

export function canonicalName(rule, name) {
  const key = nameKey(name);
  return rule?.aliases?.find(row => row.aliases.some(value => nameKey(value) === key))?.name || name;
}

export function updateAliases(rule, name, input, assigned = []) {
  const key = nameKey(name);
  const rows = (rule?.aliases || []).filter(row => nameKey(row.name) !== key);
  const taken = new Set([...assigned, ...rows.flatMap(row => [row.name,...row.aliases])].map(nameKey));
  if (rows.some(row => row.aliases.some(item => nameKey(item) === key))) throw new Error('请先解除已有别名');
  const aliases = [];
  const seen = new Set([key]);
  for (const item of input.split(/[,，、\n]/).map(s => s.trim()).filter(Boolean)) {
    if (/[|\r]/.test(item)) throw new Error('别名不能包含竖线');
    const alias = nameKey(item);
    if (seen.has(alias)) continue;
    if (taken.has(alias)) throw new Error('「' + item + '」已属于其他角色');
    seen.add(alias);
    aliases.push(item);
  }
  if (aliases.length) rows.push({name, aliases});
  return { ...rule, aliases:rows };
}

export function speakerName(name, userName = '') {
  return /^(我|\{\{user\}\})$/i.test(name) ? userName || '我' : name;
}

// Keep the original room and sender for gallery lookup, even for an attached photo.
export function isFeedImage(entry, parent, userName) {
  if (entry.type !== 'image' || !parent) return false;
  if (!entry.room) return ['moment','post','news'].includes(parent.type);
  const platform = parent.type === 'moment' ? '朋友圈' : parent.type === 'post' ? parent.platform : null;
  return !!platform && nameKey(entry.room) === nameKey(platform)
    && nameKey(speakerName(entry.name,userName)) === nameKey(speakerName(parent.name,userName));
}

export function roleResolver(context, settings, globalFallback) {
  const card = context.characters?.[context.characterId]?.avatar;
  const rules = settings.portraitRules || {};
  const local = card && (context.groupId == null || context.groupId === '')
    ? rules[storageCharIdFromSyncScope('character-avatar:'+card)] : null;
  const user = context.name1?.trim() || '我';
  return value => {
    const primary = canonicalName(local,speakerName(value,user));
    return globalFallback ? canonicalName(rules[GLOBAL_CHAR_ID],primary) : primary;
  };
}

function storyBody(message) {
  return String(message.mes || '').replace(/<(think(?:_nya)?|thinking|reasoning|details|pre|code|script|style|iframe)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
}

function* storyLines(body) {
  let fence = '';
  for (const line of body.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = '';
      yield '';
      continue;
    }
    if (!fence) yield line;
  }
}

export function* socialLines(message) {
  if (!message || message.is_system || message.is_user || message.role === 'tool' || message.extra?.type === 'narrator') return;
  yield* storyLines(storyBody(message));
}

// In a single-card chat message.name is the card title, not a speaker. A group
// message may still identify a real group member without any dialogue markers.
export function conversationNames(context) {
  const group=context.groupId!=null && context.groupId!=='';
  const names = new Map();
  const add = name => {
    if (!name || name === '-' || !name.trim() || (/[<>|{}]/.test(name) && !/^\{\{user\}\}$/i.test(name))) return;
    const value = speakerName(name.trim(), context.name1);
    if (value && !names.has(nameKey(value))) names.set(nameKey(value), value);
  };
  for (const message of [...(context.chat || [])].reverse()) {
    if (!message || message.is_system || message.role === 'tool' || message.extra?.type === 'narrator') continue;
    if (message.is_user) { add(context.name1); continue; }
    const body = storyBody(message);
    let named = false;
    for (const line of storyLines(body)) {
      if (!line.includes('@')) continue;
      const item = parseDialogueLine(line);
      if (item.kind !== 'dialogue') continue;
      if (item.name || item.participants) named = true;
      item.participants?.forEach(add);
      add(item.name);
      add(item.target);
      if (item.type === 'like') item.text.split(/[，、,]/).forEach(add);
    }
    if (group && !named && body.trim()) add(message.name);
  }
  return [...names.values()];
}

export function namesForScope(names, rules, scope, fallback) {
  const unique = new Map();
  for (const name of names) {
    const canonical = canonicalName(rules[scope], name);
    const role = fallback && scope !== GLOBAL_CHAR_ID ? canonicalName(rules[GLOBAL_CHAR_ID], canonical) : canonical;
    unique.set(nameKey(role), role);
  }
  return [...unique.values()];
}
