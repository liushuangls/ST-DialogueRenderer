import { GLOBAL_CHAR_ID, storageCharIdFromSyncScope, storyCardScope } from "./context.js?v=2.40.12";
import { parseDialogueLine } from "./protocol.js?v=2.40.12";
import { canonicalName, nameKey, socialLines, speakerName } from "./role-rules.js?v=2.40.12";

export function appearanceScope(context) {
  const card=storyCardScope(context);
  return card.startsWith('card:') ? storageCharIdFromSyncScope('character-avatar:'+card.slice(5)) : card;
}

export function appearanceFor(rule,name) {
  return rule?.appearances?.find(row=>nameKey(row.name)===nameKey(name));
}

export function withAppearance(rule,name,tags,locked=false) {
  const appearances=(rule?.appearances || []).filter(row=>nameKey(row.name)!==nameKey(name));
  if (tags) appearances.push({name,tags,locked});
  return {...rule,appearances};
}

export function appearanceBook(context,rules={},fallback=true) {
  const scope=appearanceScope(context);
  const local=rules[scope],global=rules[GLOBAL_CHAR_ID];
  const user=context.name1?.trim() || '我';
  const resolve=value=>canonicalName(local,speakerName(value,user));
  const shared=name=>fallback || nameKey(name)===nameKey(user);
  const lookup=value=>{
    const name=resolve(value);
    return appearanceFor(local,name) || (shared(name) ? appearanceFor(global,canonicalName(global,name)) : undefined);
  };
  const names=new Set((local?.appearances || []).map(x=>x.name));
  for (const row of global?.appearances || []) if (shared(row.name)) names.add(row.name);
  return {scope,resolve,lookup,names:[...names].filter(n=>n.length<=64 && !/[<>{}\n\r|@]/.test(n))};
}

// Called only for a newly completed assistant reply. A quoted example or unrelated
// name must never mutate a profile, and generated text cannot modify shared rules.
export function collectAppearances(context,message,settings,fallback) {
  const rules=settings.portraitRules;
  const book=appearanceBook(context,rules,fallback);
  if (!book.scope) return;
  const names=new Set(), candidates=new Map();
  for (const line of socialLines(message)) {
    if (!/^\s*@(image|appearance):/.test(line)) continue;
    const item=parseDialogueLine(line);
    if (item.kind!=='dialogue') continue;
    if (item.type==='image' && (!item.room || settings.onlineEnabled)) {
      for (const name of item.participants) names.add(nameKey(book.resolve(name)));
    }
    if (item.type==='appearance') candidates.set(book.resolve(item.name),item.text);
  }
  let rule=rules[book.scope];
  for (const [name,tags] of candidates) {
    if (!names.has(nameKey(name))) continue;
    const existing=book.lookup(name);
    if (existing && (existing.locked || existing.tags===tags || !appearanceFor(rule,name))) continue;
    rule=withAppearance(rule,name,tags);
  }
  if (rule!==rules[book.scope]) return {...rules,[book.scope]:rule};
}

export { mergeAppearance } from "../server/nai-guidance.mjs?v=2.40.12";

export function frameFor(entry) {
  if (entry.frame) return entry.frame;
  const text=[entry.text,...(entry.naiTags || [])].join(' ').replaceAll('_',' ');
  if (entry.participants.length>1) return 'landscape';
  if (/自拍|特写|大头照|\b(selfie|close[- ]up|headshot)\b/i.test(text)) return 'square';
  if (entry.participants.length && /全身|穿搭|竖构图|\b(full body|standing|fashion pose)\b/i.test(text)) return 'portrait';
  return 'landscape';
}
