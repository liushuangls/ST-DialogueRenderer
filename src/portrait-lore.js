import { nameKey } from "./role-rules.js?v=2.43.1";

// Only inspect books attached to this card/chat. Never activate entries or expand executable macros.
const visual=/外[貌表观形]|相貌|容貌|面容|长相|长得|五官|脸|形象|体貌|身材|身形|身高|肤[色质]|皮肤|肌肤|头发|发[型色长饰质尾丝]|[短长卷直秀银金黑白红棕蓝粉紫]发|刘海|马尾|发髻|辫|瞳|眼[睛眸型神色镜]|双眼|眉|鼻|嘴|唇|耳[朵环饰钉]|痣|雀斑|疤|穿着|穿搭|衣[着装领]|服[装饰]|打扮|妆[容扮]|配饰|髪|顔|容姿|髮|膚色|外觀|樣貌|長相|眼鏡|\b(?:appearance|looks|features|face|facial|skin|hair\w*|eyes?|eyebrows?|glasses|freckles|lips|outfit|clothing|wearing|build|height|ears?|horns?)\b/i;
const appearanceField=/外[貌表观形]|相貌|容貌|面容|长相|五官|脸型|发[型色]|瞳色|肤色|外觀|樣貌|長相|appearance|facial features/i;
const section=/^(?:性格|个性|经历|背景|关系|人际|喜好|爱好|能力|技能|剧情|台词|秘密|示例|行为|personality|background|history|relationships?|dialogue|skills?)\s*[:：]/i;
const identity=/^(?:姓名|名字|角色名|角色|人物|name|character)\s*[:：]\s*(.+)/i;
const basic=/^(?:性别|年龄|age|gender|sex)\s*[:：]/i;
const asList=value=>Array.isArray(value)?value:[value];
const cleanNames=values=>[...new Set(values.filter(s=>typeof s==='string' && s.trim()).map(s=>s.trim()))];

function matchesName(text,names) {
  const value=nameKey(text);
  return names.some(name=>{
    if (/[^\x00-\x7f]/.test(name)) return value.includes(name);
    // A name like Ann must not match Anna.
    for (let i=value.indexOf(name);i!==-1;i=value.indexOf(name,i+1)) {
      if (!/[a-z0-9]/.test(value[i-1] || '') && !/[a-z0-9]/.test(value[i+name.length] || '')) return true;
    }
    return false;
  });
}

function excerpt(entry,names,owner) {
  if (!entry || entry.disable || entry.enabled===false || typeof entry.content!=='string') return;
  const title=cleanNames([entry.comment,entry.name]).join(' ');
  const keys=cleanNames([...asList(entry.key ?? entry.keys),...asList(entry.keysecondary ?? entry.secondary_keys)]);
  const primary=keys.some(k=>names.includes(nameKey(k))) || matchesName(title,names);
  const appearanceTitle=visual.test(title);
  const generic=owner && !keys.length && /^(?:外貌|外表|外观|形象|appearance)(?:设定|描写|描述)?$/i.test(title);
  const direct=primary || generic;
  if (!direct && !matchesName(entry.content,names)) return;
  // A roster may list every character as a trigger. Scope each named section separately.
  const parts=entry.content.split(/\r?\n|(?<=[。！？；;])|(?<=[.!?])\s+/);
  const roster=parts.some(part=>{
    const heading=part.trim().match(/^(?:#{1,6}\s*|【)(.{1,60}?)(?:】|$)|^([^:：]{1,30})[:：]/);
    return heading && names.includes(nameKey(heading[1] || heading[2]));
  });
  let relevant=direct && !roster;
  const lines=[];
  let inAppearance=appearanceTitle && relevant;
  for (const raw of parts) {
    const line=raw.trim();
    if (!line) continue;
    const plain=line.replace(/^[\s#>*\-•]+/,'').replaceAll('**','').replaceAll('_',' ');
    const person=plain.match(identity);
    const named=matchesName(plain,names);
    if (person) {
      relevant=matchesName(person[1].split(/[，,|]/)[0],names);
      inAppearance=false;
    } else if (!direct || roster) {
      if (line.startsWith('#') || /^【[^】]+】$/.test(plain)) {
        if (!visual.test(plain)) relevant=named;
      } else if (named) relevant=true;
      else if (/^[\p{L}\d· ]{1,20}[:：]/u.test(plain) && !visual.test(plain.split(/[:：]/)[0]) && !basic.test(plain)) relevant=false;
    }
    if (section.test(plain)) {
      inAppearance=false;
      continue;
    }
    if (!relevant || /<script\b|<%|\{\{(?:setvar|setglobalvar|run|exec)\b/i.test(line)) continue;
    if (visual.test(plain)) {
      lines.push(line);
      inAppearance=/[:：]\s*$/.test(plain) || /^(?:外貌|外表|容貌|appearance)$/i.test(plain);
    } else if (inAppearance || basic.test(plain)) lines.push(line);
  }
  if (!lines.length || (!appearanceTitle && !visual.test(lines.join(' ').replaceAll('_',' ')))) return;
  const text=lines.join('\n').slice(0,1800);
  return {text,direct,explicit:appearanceTitle || appearanceField.test(text)};
}

function sourcesFor(ctx,name,aliases) {
  const names=cleanNames([name,...aliases]).map(nameKey);
  const group=ctx.groupId!=null && ctx.groupId!=='';
  const members=group && ctx.groups?.find(g=>String(g.id)===String(ctx.groupId))?.members;
  const id=group ? ctx.characters?.findIndex(c=>members?.includes(c?.avatar) && names.includes(nameKey(c?.name || ''))) : ctx.characterId;
  const card=ctx.characters?.[id];
  const owner=names.includes(nameKey(card?.name || card?.data?.name || ''));
  if (owner) names.push('{{char}}');
  if (ctx.name1 && names.includes(nameKey(ctx.name1))) names.push('{{user}}');
  const primary=String(card?.data?.extensions?.world || '').trim();
  const file=card && (ctx.getCharaFilename?.(id) || card.avatar?.replace(/\.[^/.]+$/,''));
  const aux=file ? ctx.getCharaAuxWorlds?.(file,{storedOnly:true}) : [];
  const chat=ctx.chatWorldInfo?.getNames?.() ?? ctx.chatMetadata?.world_info;
  const linked=cleanNames([primary,...asList(aux),...asList(chat)]);
  const embedded=!primary && card?.data?.character_book;
  return {names,owner,primary,linked,embedded};
}

export function hasPortraitBook(ctx,name,aliases) {
  const {linked,embedded}=sourcesFor(ctx,name,aliases);
  return !!(linked.length || embedded);
}

export async function portraitLore(ctx,name,aliases=[],signal) {
  const {names,owner,primary,linked,embedded}=sourcesFor(ctx,name,aliases);
  const hits=[];
  function collect(book,source,own) {
    if (!book?.entries || typeof book.entries!=='object') throw new Error('无法读取世界书「'+source+'」，请检查绑定。');
    for (const entry of Object.values(book.entries)) {
      const hit=excerpt(entry,names,own);
      if (hit) hits.push({...hit,source});
    }
  }
  if (embedded) collect(embedded,embedded.name || '内嵌世界书',owner);
  if (!embedded && !linked.length) throw new Error('当前角色卡或聊天没有关联世界书。');
  if (linked.length && !ctx.loadWorldInfo) throw new Error('当前酒馆不支持读取世界书。');
  const books=await Promise.all(linked.map(async source=>{
    try { return await ctx.loadWorldInfo(source); }
    catch { throw new Error('读取世界书「'+source+'」失败，请检查绑定和网络。'); }
  }));
  signal?.throwIfAborted();
  books.forEach((book,i)=>collect(book,linked[i],owner && primary===linked[i]));
  // Named profiles outrank incidental mentions in another character's entry.
  const direct=hits.filter(hit=>hit.direct);
  const candidates=direct.length ? direct : hits;
  const explicit=candidates.filter(hit=>hit.explicit);
  const passages=[],sources=new Set(),seen=new Set();
  let remaining=4800;
  for (const {text,source} of explicit.length ? explicit : candidates) {
    if (seen.has(text)) continue;
    seen.add(text);
    sources.add(source);
    passages.push(text.slice(0,remaining));
    remaining-=text.length;
    if (remaining<=0 || passages.length===6) break;
  }
  if (!passages.length) throw new Error('未找到「'+name+'」的外貌设定，请检查角色别名或世界书条目。');
  return {passages,sources:[...sources]};
}
