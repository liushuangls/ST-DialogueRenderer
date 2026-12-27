const key=tag=>tag.toLowerCase().replaceAll('_',' ').trim();
const colors='black|white|grey|gray|silver|blonde|blond|brown|red|pink|blue|purple|green|yellow|orange|aqua|gold|golden|violet|hazel|amber|multicolored';
const color=new RegExp('(?:^| )('+colors+') (hair|eyes)$');
const paintedPart=new RegExp('^('+colors+') (hair|eyes|shirt|sweater|dress|jacket|coat|kimono|hoodie|skirt|pants)$');
const hairParts=new RegExp('^((?:(?:very|absurdly) )?(?:long|short|medium)|shoulder-length)(?: (curly|straight|wavy))? ('+colors+') hair$');
function components(tag) {
  const match=hairParts.exec(tag);
  return match ? match.slice(1).filter(Boolean).map(part=>part+' hair') : [tag];
}
function trait(tag) {
  const match=color.exec(tag);
  if (match) return match[2]+' color';
  if (/^(very |absurdly )?(long|short|medium|shoulder-length) hair$/.test(tag)) return 'length';
  if (/^(ponytail|side ponytail|high ponytail|twintails|braid|braided hair|hair bun|hair down|bob cut)$/.test(tag)) return 'hairstyle';
  if (/^(curly|straight|wavy) hair$/.test(tag)) return 'texture';
  if (/^(tall|short|petite)$/.test(tag)) return 'height';
}

// A gallery suggestion is metadata only. Never pass it as a character prompt.
export function validAvatarAppearance(value) {
  const {tags,summary}=value || {};
  return typeof tags==='string' && tags.length<=600 && /[a-z]/i.test(tags)
    && !/[|;；<>@\r\n\x60]|\p{Script=Han}/u.test(tags) && !/\b(?:artist|rating|pos)\s*:|\b\d+(?:girls?|boys?|others?)\b/i.test(tags)
    && (summary===undefined || (typeof summary==='string' && summary.length<=180 && !/[<>\r\n]/.test(summary)));
}

// For hand-written English prompts, only take explicit, recognizable traits.
// Stop at the first sentence to avoid pulling in poses or negative instructions.
export function explicitAvatarAppearance(prompt) {
  if (typeof prompt!=='string') return;
  const parts=prompt.split(/[.!?;\n]/,1)[0].split(/[,，]/).map(key).flatMap(tag=>{
    const hair=/^((?:very )?(?:long|short|medium)|shoulder-length) (curly|straight|wavy) hair$/.exec(tag);
    return hair ? [hair[1]+' hair',hair[2]+' hair'] : components(tag);
  });
  const tags=[...new Set(parts.filter(tag=>/^[a-z -]+$/.test(tag) &&
    (['length','texture'].includes(trait(tag)) || (color.exec(tag)?.[0]===tag)
      || ['freckles','heterochromia','pointy ears','bangs','blunt bangs','eyebrow-length bangs',
        'bob cut','sidelocks','ahoge','baby face','long eyelashes','tareme','tsurime'].includes(tag))))].join(', ');
  return tags && validAvatarAppearance({tags}) ? {tags} : undefined;
}

export function mergeAppearance(dynamic,fixed) {
  if (!fixed) return dynamic;
  const current=dynamic.split(/[,，]/).map(key).flatMap(components);
  const used=new Set(current),changed=new Set(current.map(trait).filter(Boolean));
  // A new hair length can replace just the length of "long blonde hair".
  const extra=fixed.split(/[,，]/).flatMap(raw=>{
    const tag=raw.trim();
    if (!tag) return [];
    const parts=components(key(tag));
    const keep=parts.filter(t=>!used.has(t) && !changed.has(trait(t)));
    return keep.length===parts.length ? [tag] : keep;
  });
  return [dynamic,...extra].filter(Boolean).join(', ');
}

// Treat edited tags and merged profiles identically. Only reject a competing
// value if this person has a single known value for the same visible feature.
function distinctTraits(text) {
  text=key(text);
  const values=new Map();
  const skipHair=/\b(two[- ]tone|multicolou?red|gradient|streaked|split[- ]colou?r|rainbow) hair\b|\b(hair streaks|colored tips|[a-z]+ hair tips|[a-z]+ streaks)\b/i.test(text);
  const skipEyes=/\b(heterochromia|multicolou?red eyes)\b/i.test(text);
  for (const tag of text.split(/[,，]/).map(s=>s.trim()).flatMap(components)) {
    const painted=paintedPart.exec(tag);
    if (painted && painted[1]!=='multicolored') {
      const [,shade,part]=painted;
      if ((skipHair && part==='hair') || (skipEyes && part==='eyes')) continue;
      const canonical=shade.replace(/^blond$/,'blonde').replace(/^grey$/,'gray').replace(/^golden$/,'gold');
      const value=canonical+' '+part;
      values.set(part,values.has(part) && values.get(part)!==value ? null : value);
    } else if (trait(tag)==='length') {
      const value=tag.replace(/^(very |absurdly )/,'');
      values.set('length',values.has('length') && values.get('length')!==value ? null : value);
    }
  }
  return values;
}

function negatives(all,index) {
  const excluded=new Set();
  for (const [part,value] of all[index]) {
    if (!value) continue;
    for (const traits of all) {
      const other=traits.get(part);
      if (other && other!==value) excluded.add(other);
    }
  }
  return [...excluded].slice(0,8).join(', ');
}

// pos:X/Y is a local percentage hint. Never send it as a tag or pin just
// some of the cast when a coordinate is missing, ambiguous or overlaps.
function actor(text,v5) {
  const clean=[];
  const pins=[];
  for (const tag of text.split(/[,，]/)) {
    if (!/^\s*pos\s*[:：]/i.test(tag)) { clean.push(tag);continue; }
    const match=/^\s*pos\s*[:：]\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/i.exec(tag);
    const point=n=>v5 ? n/100 : (Math.min(4,Math.floor(n/20))*2+1)/10;
    pins.push(match && +match[1]>0 && +match[2]>0 ? {x:point(+match[1]),y:point(+match[2])} : null);
  }
  return {text:pins.length ? clean.join(',').trim() : text,pinned:pins.length>0,center:pins.length===1 ? pins[0] : null};
}

export function characterGuidance(tags,participants,model,scene='') {
  const cast=tags.map(text=>actor(text,model.startsWith('nai-diffusion-5-')));
  const complete=cast.length>1 && cast.length===participants.length;
  const traits=complete ? cast.map(c=>distinctTraits(c.text)) : [];
  // Old prompts may specify an unambiguous location. Gaze directions are not positions.
  if (complete && !cast.some(c=>c.pinned)) {
    for (const c of cast) {
      const placements=c.text.split(/[,，]/).map(key).filter(t=>/^(on the (left|right)|in the cent(er|re))$/.test(t));
      if (placements.length===1) c.center={x:placements[0].endsWith('left') ? 0.3 : placements[0].endsWith('right') ? 0.7 : 0.5,y:0.5};
    }
  }
  const touching=/\b(hug|hugs|hugging|embrac(?:e|ing)|kiss(?:es|ing)?|cuddl(?:e|ing)|overlapping|piggyback)\b/i.test([scene,...tags].join(' '));
  const useCoords=complete && !touching && cast.every(({center},i)=>center && cast.slice(0,i).every(prev=>
    center.x>=prev.center.x && Math.hypot(center.x-prev.center.x,center.y-prev.center.y)>=0.12));
  const positive=cast.map(({text,center})=>({char_caption:text,centers:[useCoords ? center : {x:0.5,y:0.5}]}));
  const negative=positive.map(({centers},i)=>({centers,char_caption:complete ? negatives(traits,i) : ''}));
  return {useCoords,positive,negative};
}
