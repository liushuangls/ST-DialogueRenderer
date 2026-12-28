import { weightedTags } from "../server/nai-metadata.mjs?v=2.43.1";

// Compare visible traits locally. Missing observations never mean deletion.
const names={
  'short hair':'短发','medium hair':'中长发','long hair':'长发','very long hair':'超长发','shoulder-length hair':'及肩发',
  'straight hair':'直发','wavy hair':'波浪发','curly hair':'卷发','wispy bangs':'薄刘海','blunt bangs':'齐刘海',
  'long bangs':'长刘海','short bangs':'短刘海','parted bangs':'分缝刘海','swept bangs':'斜刘海','bangs':'刘海',
  'hair behind ear':'耳后发','sidelocks':'脸侧鬓发','long eyelashes':'长睫毛','pale skin':'白皙肤色','dark skin':'深肤色',
  'fair skin':'白皙肤色','light skin':'浅肤色','tan skin':'小麦肤色','mole on neck':'颈侧小痣','mole':'痣',
  'mole under eye':'眼下痣','mole under mouth':'嘴角痣','freckles':'雀斑','heterochromia':'异色瞳','pointy ears':'尖耳',
  'round face':'圆脸','oval face':'椭圆脸','baby face':'娃娃脸','tareme':'下垂眼','tsurime':'上挑眼',
  'tall':'高挑','short':'矮个子','slender':'纤细','slim':'纤细','petite':'娇小','athletic':'健美',
  'adult woman':'成年女性','adult man':'成年男性','mature female':'成熟女性','mature male':'成熟男性',
  'small breasts':'小胸','medium breasts':'中等胸围','large breasts':'丰满胸围',
};
const colors={black:'黑',brown:'棕',purple:'紫',blue:'蓝',red:'红',green:'绿',orange:'橙',pink:'粉',
  blonde:'金',gold:'金',silver:'银',white:'白',gray:'灰',amber:'琥珀色',hazel:'榛色',yellow:'黄',violet:'紫罗兰',aqua:'水蓝'};
const shades={dark:'深',light:'浅',pale:'淡',deep:'深',bright:'亮'};
const groups=[
  ['发长',/^(?:(?:very |absurdly )?(?:short|medium|long)|shoulder-length) hair$/],
  ['发质',/^(straight|curly|wavy) hair$/],
  ['刘海长度',/^(short|long|eyebrow-length) bangs$/],
  ['刘海',/^(?!short |long |eyebrow-length ).+ bangs$/],
  ['肤色',/^(?:pale|light|fair|dark|brown|tan|tanned|olive|white|black|deep|dark brown) skin$/],
  ['脸型',/^(round|oval|square|heart-shaped|long) face$/],
  ['眼型',/^(tareme|tsurime|round eyes|almond eyes|almond-shaped eyes|narrow eyes)$/],
  ['身高',/^(tall|short|petite)$/],['体型',/^(slender|athletic|curvy|muscular|chubby|plump|skinny)$/],
  ['胸围',/^(small|medium|large|huge|gigantic|flat|very large) (breasts|chest)$/],
  ['人物',/^(adult (woman|man)|mature (female|male)|woman|man|girl|boy|female|male)$/],
];
// A model can occasionally copy parts of the illustration prompt into its tags.
const temporary=/\b(?:smil\w*|grin\w*|wink\w*|blush\w*|laugh\w*|frown\w*|angry|crying|expression|looking|closed eyes|open mouth|standing|sitting|pose|tilt|portrait|upper body|solo|background|lighting|shadow|light|highlights?|makeup|lipstick|clothes|outfit|uniform|dress|shirt|blouse|skirt|hoodie|sweater|jacket|coat|cardigan|sleeves?|suit|kimono|costume|collar|necktie|ribbons?|bows?|bowtie|hairclips?|hairpins?|ornaments?|hairband|headband|brooch|flowers?|earrings?|necklace|jewelry|pearls?|accessor\w*|glasses|hat|wig|quality|masterpiece|watermark|border|braid|ponytail|hair bun|twintails)\b/i;
const keyOf=tag=>tag.trim().toLowerCase()
  .replace(/[_\s]+/g,' ').replace(/\bgrey\b/g,'gray').replace(/\bblond\b/g,'blonde').replace(/^slim$/,'slender');

function describe(key) {
  const match=/^(?:(dark|light|pale|deep|bright) )?([a-z]+) (hair|eyes)$/.exec(key);
  if (match && Object.hasOwn(colors,match[2])) {
    const hair=match[3]==='hair';
    return {group:hair?'发色':'瞳色',label:(shades[match[1]]||'')+colors[match[2]]+(hair?'发':'瞳')};
  }
  const group=groups.find(([,pattern])=>pattern.test(key))?.[0];
  return {group,label:Object.hasOwn(names,key)?names[key]:key};
}

function traits(text) {
  // Split compound hair descriptions inside their original emphasis group.
  const split=text.replaceAll('，',',').replace(/[^,:{}\[\]]+/g,raw=>{
    const parts=/^((?:very |absurdly )?(?:short|medium|long)|shoulder-length) (?:(straight|curly|wavy) )?(.+) hair$/.exec(keyOf(raw));
    if (!parts || !describe(parts[3]+' hair').group) return raw;
    return parts.slice(1).filter(Boolean).map(s=>s+' hair').join(', ');
  });
  const list=[];
  weightedTags(split,tag=>{
    const key=keyOf(tag);
    list.push({key,tag,...describe(key)});
    return false;
  });
  function subset(keys) {
    const keep=new Set(keys);
    return weightedTags(split,tag=>keep.delete(keyOf(tag)));
  }
  return {list,subset};
}

export function appearancePlan(current,detected) {
  const old=traits(current),incoming=traits(detected);
  const original=old.list,seen=incoming.list;
  const oldKeys=new Set(original.map(t=>t.key));
  const options=[],excluded=[],retained=[];
  const observed=new Set(seen.map(t=>t.key));
  const changes=new Set();
  for (const t of seen) {
    if (oldKeys.has(t.key) || options.some(o=>o.key===t.key)) continue;
    if (t.key==='mole' && [...oldKeys,...observed].some(k=>k.startsWith('mole '))) continue;
    if (t.key==='bangs' && [...oldKeys,...observed].some(k=>k.endsWith(' bangs'))) continue;
    if (temporary.test(t.key) && !t.group && !Object.hasOwn(names,t.key)) {excluded.push(t.tag);continue;}
    const prior=t.group ? original.filter(o=>o.group===t.group) : [];
    const conflict=prior.length>0 || (t.group && seen.some(other=>other.group===t.group && other.key!==t.key));
    const known=t.group || Object.hasOwn(names,t.key);
    const kind=conflict?'conflict':known?'addition':'review';
    const option={...t,prior,kind,checked:kind==='addition'};
    options.push(option);
    if (prior.length) changes.add(t.group);
  }
  for (const t of original) {
    if (!observed.has(t.key) && !changes.has(t.group)) retained.push(t);
  }
  function merged() {
    const chosen=options.filter(o=>o.checked);
    if (!chosen.length) return current;
    const replaced=new Set(chosen.flatMap(o=>o.prior));
    const keep=replaced.size ? old.subset(original.filter(t=>!replaced.has(t)).map(t=>t.key)) : current;
    return [keep,incoming.subset(chosen.map(t=>t.key))].filter(Boolean).join(', ');
  }
  return {options,retained,excluded,merged};
}

export function reviewTraits(root,plan,changed) {
  const doc=root.ownerDocument;
  root.replaceChildren();
  const inputs=new Map();
  function note(text) {
    const line=doc.createElement('small');
    line.textContent=text;
    root.append(line);
  }
  for (const [kind,title] of [['conflict','有差异 · 勾选才替换原值'],['addition','可补充的特征'],['review','其他建议 · 请核对']]) {
    const rows=plan.options.filter(o=>o.kind===kind);
    if (!rows.length) continue;
    note(title);
    for (const option of rows) {
      const label=doc.createElement('label'),input=doc.createElement('input'),text=doc.createElement('span');
      label.className='bam-trait-choice';
      label.dataset.kind=kind;
      input.type='checkbox';
      input.checked=option.checked;
      const before=option.prior.map(t=>t.label).join('、');
      text.textContent=(option.group?option.group+'　':'')+(before?before+' → ':'')+option.label;
      label.append(input,text);
      root.append(label);
      inputs.set(option,input);
      input.onchange=()=>{
        option.checked=input.checked;
        if (option.checked && option.group) {
          for (const [other,box] of inputs) if (other!==option && other.group===option.group) {
            box.checked=other.checked=false;
          }
        }
        changed();
      };
    }
  }
  if (plan.retained.length) note('未识别，保留原档案 · '+plan.retained.map(t=>t.label).join('、'));
  if (plan.excluded.length) note('已排除临时特征 · '+plan.excluded.join('、'));
}
