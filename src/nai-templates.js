import { importExplore, importTemplate } from "./nai-import.js?v=2.40.11";
import { imageErrorMessage } from "./image-service.js?v=2.40.11";
import { defaultNegative, defaultSampling, negativeLimit, samplers, samplingOf, samplingRanges, schedulesFor, separateWeightEnds } from "../server/nai-metadata.mjs?v=2.40.11";

const label=model=>model.replace('nai-diffusion-','V').replace('4-5','4.5').replace('-curated',' Curated').replace('-full',' Full');
export {label as naiModelLabel};
const cover=row=>'/api/plugins/huijing-images/nai-preview/'+encodeURIComponent(row.id)+'?v='+encodeURIComponent(row.revision);
const fields={sampler:'采样器',noise_schedule:'噪声调度',steps:'步数',scale:'CFG',cfg_rescale:'CFG Rescale'};

// Preserve tag order and weights. Missing UC uses the default, but an empty UC disables it.
function comparisonValues({model,artists='',style='',negative,sampling}) {
  const normalize=text=>separateWeightEnds(text).split(',').map(tag=>tag.trim().replace(/\s+/g,' ')).join(',');
  return {model,artists:normalize(artists),style:normalize(style),negative:normalize(negative ?? defaultNegative),
    sampling:{...defaultSampling,...sampling}};
}

const textFields={style:'画风标签',negative:'负面提示词'};
function differences(saved,draft) {
  const changes=[];
  if (saved.model!==draft.model) changes.push('模型 '+label(saved.model)+' → '+label(draft.model));
  for (const [key,title] of Object.entries(fields)) {
    const from=saved.sampling[key],to=draft.sampling[key];
    if (from===to) continue;
    const display=value=>key==='sampler'?samplers[value]:value;
    changes.push(title+' '+display(from)+' → '+display(to));
  }
  for (const [key,title] of Object.entries(textFields)) {
    if (saved[key]!==draft[key]) changes.push(title);
  }
  return changes;
}

// Keep weighted groups intact when listing changes, including groups with multiple tags.
function tagGroups(text) {
  const groups=[];
  let start=0,depth=0,weighted=false;
  for (const {0:token,index} of text.matchAll(/::|[{},[\]]/g)) {
    if (token==='::') weighted=!weighted;
    else if (token==='{' || token==='[') depth++;
    else if (token==='}' || token===']') depth=Math.max(0,depth-1);
    else if (!weighted && !depth) {
      groups.push(text.slice(start,index));
      start=index+1;
    }
  }
  if (text) groups.push(text.slice(start));
  return groups;
}

function extraGroups(source,other) {
  const counts=new Map();
  for (const tag of other) counts.set(tag,(counts.get(tag) || 0)+1);
  return source.filter(tag=>{
    if (!counts.get(tag)) return true;
    counts.set(tag,counts.get(tag)-1);
    return false;
  });
}

function showSimilar(root,matches) {
  const doc=root.ownerDocument;
  const opened=new Set([...root.querySelectorAll('details[open]')].map(item=>item.dataset.id));
  root.replaceChildren();
  if (!matches.length) return;
  const header=doc.createElement('strong');
  header.textContent='相似模板 · 画师串相同（已有 → 当前）';
  root.append(header);
  for (const {row,saved,draft,changes} of matches) {
    const changedText=Object.keys(textFields).filter(key=>saved[key]!==draft[key]);
    const title=doc.createElement(changedText.length?'summary':'div');
    title.textContent='「'+row.name+'」 '+changes.join(' · ');
    if (!changedText.length) {root.append(title);continue;}
    const details=doc.createElement('details');
    details.className='bam-options';
    details.dataset.id=row.id;
    details.append(title);
    details.ontoggle=()=>{
      if (!details.open || details.childElementCount>1) return;
      for (const key of changedText) {
        const from=tagGroups(saved[key]),to=tagGroups(draft[key]);
        const removed=extraGroups(from,to),added=extraGroups(to,from);
        const section=doc.createElement('div');
        section.textContent=textFields[key];
        if (!removed.length && !added.length) section.append(' · 顺序不同');
        for (const [prefix,tags] of [['减少',removed],['新增',added]]) {
          if (!tags.length) continue;
          const line=doc.createElement('div');
          line.textContent=prefix+' · '+tags.join(', ');
          section.append(line);
        }
        details.append(section);
      }
    };
    details.open=opened.has(row.id);
    root.append(details);
  }
}

function bindSampling(root,version) {
  const control=key=>root.querySelector('[name="'+key+'"]');
  const schedule=control('noise_schedule');
  const values=()=>({sampler:control('sampler').value,noise_schedule:schedule.value,
    steps:control('steps').valueAsNumber,scale:control('scale').valueAsNumber,cfg_rescale:control('cfg_rescale').valueAsNumber});
  let preferred;
  function summary() {
    const data=values();
    const valid=samplingOf(data,version.value);
    root.querySelector('.bam-nai-sampling').textContent=valid
      ? samplers[data.sampler]+' · '+schedule.selectedOptions[0].text+' · '+data.steps+' 步 · CFG '+data.scale+' · Rescale '+data.cfg_rescale
      : '请检查采样参数';
    root.parentElement.querySelector('.bam-nai-cost').hidden=!(data.steps>28);
  }
  function updateSchedules() {
    const choices=schedulesFor(version.value);
    schedule.replaceChildren();
    for (const id of choices) {
      const option=root.ownerDocument.createElement('option');
      option.value=id;
      option.textContent=id[0].toUpperCase()+id.slice(1);
      schedule.append(option);
    }
    schedule.value=choices.includes(preferred)?preferred:defaultSampling.noise_schedule;
    root.querySelector('.bam-nai-v5').hidden=choices.length>1;
    summary();
  }
  version.addEventListener('change',updateSchedules);
  schedule.addEventListener('change',()=>{preferred=schedule.value;});
  root.addEventListener('input',summary);
  root.addEventListener('change',summary);
  function set(data) {
    preferred=data.noise_schedule;
    for (const key of Object.keys(fields)) if (key!=='noise_schedule') control(key).value=data[key];
    updateSchedules();
  }
  const current=()=>samplingOf(values(),version.value);
  return {
    current,
    reset:()=>set(defaultSampling),
    show(row) {
      root.open=false;
      set({...defaultSampling,...row.sampling});
    },
    read() {
      const data=current();
      if (!data) {
        root.open=true;
        const invalid=root.querySelector('input:invalid');
        invalid?.focus();
        invalid?.reportValidity();
      }
      return data;
    },
  };
}

export function bindTemplates(root,panel,changed) {
  const doc=panel.document;
  const service=panel.imageService;
  const post=(path,data={})=>service.post('nai-'+path,data,AbortSignal.timeout(45000));
  root.innerHTML=`
    <div class="bam-line bam-nai-header"><strong class="bam-grow">画风模板</strong>
      <button class="bam-nai-import" type="button">图片导入</button>
      <button class="bam-nai-link" type="button" aria-expanded="false" aria-controls="bam-nai-explore">链接导入</button>
      <input type="file" accept="image/png,image/webp,image/jpeg" hidden>
    </div>
    <div id="bam-nai-explore" class="bam-image-fields" hidden>
      <label>NovelAI Explore 作品链接
        <input class="bam-nai-url" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="https://novelai.net/explore/image/…">
      </label>
      <div class="bam-line">
        <small class="bam-grow">仅在本机读取公开作品，确认后再保存。</small>
        <button type="button" class="bam-nai-read">读取链接</button>
      </div>
    </div>
    <small role="status" class="bam-nai-note"></small>
    <div class="bam-nai-grid" role="group" aria-label="选择画风模板"></div>
    <div class="bam-nai-actions bam-line" hidden>
      <strong class="bam-grow"></strong>
      <button type="button" class="bam-nai-view">看大图</button>
      <button type="button" class="bam-nai-edit">编辑</button>
      <button type="button" class="bam-nai-remove bam-danger">删除</button>
    </div>
    <small>按图库图片数从多到少排列，包含剧情配图和头像。模板决定模型版本，样图仅供预览。</small>
    <div class="bam-nai-editor bam-image-fields" hidden>
      <small role="status" class="bam-nai-note bam-nai-duplicate is-warning"></small>
      <div class="bam-nai-note bam-nai-similar"></div>
      <div class="bam-nai-ident">
        <img alt="模板预览">
        <div>
          <label>模板名称<input class="bam-nai-name" type="text" maxlength="64" autocomplete="off"></label>
          <label>模型版本<select class="bam-nai-version"></select></label>
        </div>
      </div>
      <label>画师串<textarea class="bam-nai-tags" maxlength="4000" rows="3" spellcheck="false" placeholder="例如 1.2::artist:...::"></textarea></label>
      <label>画风标签<textarea class="bam-nai-style" maxlength="4000" rows="3" spellcheck="false" placeholder="例如 anime coloring, watercolor (medium), year 2025"></textarea></label>
      <div class="bam-nai-suggestions" hidden>
        <small>可能的画风标签 · 点击加入上方，未选的不会保存</small>
        <div></div>
      </div>
      <small>两栏至少填一栏。生图时会合并使用，保留各自的权重。</small>
      <label>负面提示词（UC）<textarea class="bam-nai-negative" maxlength="${negativeLimit}" rows="3" spellcheck="false" placeholder="留空则不使用负面提示词"></textarea></label>
      <div class="bam-line"><small class="bam-grow">留空可关闭负面提示词。</small>
        <button type="button" class="bam-nai-reset-negative">恢复默认</button>
      </div>
      <details class="bam-nai-advanced bam-options">
        <summary><span class="bam-grow">高级参数<small class="bam-nai-sampling"></small></span></summary>
        <div class="bam-nai-methods">
          <label>采样器<select name="sampler">${Object.entries(samplers).map(([id,title])=>`<option value="${id}">${title}</option>`).join('')}</select></label>
          <label>噪声调度<select name="noise_schedule"></select></label>
        </div>
        <small class="bam-nai-v5">V5 使用 Karras 调度。</small>
        <div class="bam-nai-values">${Object.entries(samplingRanges).map(([key,[min,max]])=>
          `<label>${fields[key]}<input name="${key}" type="number" inputmode="${key==='steps'?'numeric':'decimal'}" required
            min="${min}" max="${max}" step="${key==='steps'?1:'any'}"></label>`).join('')}
        </div>
        <div class="bam-line"><small class="bam-grow">步数 1–50，CFG 1–10，Rescale 0–1</small>
          <button type="button" class="bam-nai-reset-sampling">重置参数</button>
        </div>
      </details>
      <small class="bam-nai-cost" hidden>步数超过 28，生成图片可能额外消耗 Anlas。</small>
      <div class="bam-line">
        <button type="button" class="bam-nai-delete">删除</button>
        <button type="button" class="bam-nai-cancel">取消</button>
        <button type="button" class="bam-nai-store">保存模板</button>
      </div>
    </div>`;
  const find=s=>root.querySelector(s);
  const grid=find('.bam-nai-grid'),editor=find('.bam-nai-editor'),note=find('.bam-nai-note');
  const link=find('.bam-nai-link'),explore=find('#bam-nai-explore'),url=find('.bam-nai-url');
  const emptyHint='导入 NAI 原图或 Explore 作品链接，建立你的第一个模板。';
  const uploader=find('input[type=file]'),name=find('.bam-nai-name'),version=find('.bam-nai-version');
  const artists=find('.bam-nai-tags'),style=find('.bam-nai-style');
  const suggestions=find('.bam-nai-suggestions');
  const negative=find('.bam-nai-negative');
  const advanced=bindSampling(find('.bam-nai-advanced'),version);
  const duplicate=find('.bam-nai-duplicate'),similar=find('.bam-nai-similar');
  const savedValues=new WeakMap();
  let rows=[],selected,editing,pending=false,seq=0,advancedSettings=false;
  const actions=find('.bam-nai-actions');
  const active=()=>rows.find(item=>item.id===selected);
  const parameters=(sampling=advanced.current())=>({model:version.value,artists:artists.value.trim(),style:style.value.trim(),
    negative:negative.value,sampling});
  function checkTemplates(draft=parameters()){
    const valid=draft.model && (draft.artists || draft.style) && draft.sampling;
    const current=valid && comparisonValues(draft);
    const matches=[];
    let message='';
    // Loaded rows are replaced, never edited in place. Only reparse the draft while typing.
    if (current) for (const row of rows) {
      if (row.id===editing?.id) continue;
      if (!savedValues.has(row)) savedValues.set(row,comparisonValues(row));
      const saved=savedValues.get(row);
      if (saved.artists!==current.artists) continue;
      const changes=differences(saved,current);
      if (!changes.length) message ||= '参数与已有模板「'+row.name+'」完全相同。';
      else if (current.artists) matches.push({row,saved,draft:current,changes});
    }
    showSimilar(similar,matches);
    if (duplicate.textContent!==message) duplicate.textContent=message;
    return message;
  }
  editor.addEventListener('input',()=>checkTemplates());
  editor.addEventListener('change',()=>checkTemplates());
  find('.bam-nai-reset-negative').onclick=()=>{negative.value=defaultNegative;checkTemplates();};
  find('.bam-nai-reset-sampling').onclick=()=>{advanced.reset();checkTemplates();};
  function draw() {
    grid.replaceChildren();
    for (const row of rows) {
      const btn=doc.createElement('button');
      btn.type='button';
      btn.setAttribute('aria-pressed',String(row.id===selected));
      const img=doc.createElement('img');
      img.alt='';
      img.loading='lazy';
      img.src=cover(row);
      const title=doc.createElement('span');
      title.textContent=row.name;
      const detail=doc.createElement('small');
      detail.textContent=label(row.model);
      btn.append(img,title,detail);
      if (Number.isInteger(row.imageCount)) {
        const count=doc.createElement('em');
        count.className='bam-nai-count';
        count.textContent=row.imageCount+' 张';
        btn.append(count);
      }
      btn.onclick=()=>{selected=row.id;note.textContent='';draw();};
      grid.append(btn);
    }
    actions.hidden=!active();
    actions.querySelector('strong').textContent=active() ? label(active().model) : '';
    if (!rows.length && !pending) note.textContent=emptyHint;
    changed();
  }
  function showLink(open) {
    link.setAttribute('aria-expanded',String(open));
    link.textContent=open ? '取消' : '链接导入';
    explore.hidden=!open;
    find('.bam-nai-import').hidden=open;
    if (!open) url.value='';
  }
  function closeEditor(){
    editing=null;
    duplicate.textContent='';
    similar.replaceChildren();
    note.classList.remove('is-warning');
    editor.hidden=true;
    grid.hidden=false;
    link.hidden=false;
    showLink(false);
    actions.hidden=!active();
    editor.querySelector('img').removeAttribute('src');
    suggestions.lastElementChild.replaceChildren();
  }
  function reveal() {
    const scroller=root.closest('#bam-tab-gallery');
    if (!scroller) return;
    const offset=root.getBoundingClientRect().top-scroller.getBoundingClientRect().top;
    if (offset<0 || offset>40) scroller.scrollTop+=offset-10;
  }
  function edit(row){
    editing=row;
    showLink(false);
    link.hidden=true;
    grid.hidden=true;
    actions.hidden=true;
    editor.hidden=false;
    find('.bam-nai-import').hidden=true;
    editor.querySelector('img').src=row.id ? cover(row) : row.previewUrl;
    name.value=row.name;
    version.value=row.model;
    artists.value=row.artists || '';
    style.value=row.style || '';
    suggestions.hidden=!row.suggestions?.length;
    suggestions.lastElementChild.replaceChildren();
    for (const tag of row.suggestions || []) {
      const option=doc.createElement('button');
      option.type='button';
      option.textContent='+ '+tag;
      option.onclick=()=>{
        const next=[style.value.trim(),tag].filter(Boolean).join(', ');
        if (next.length>style.maxLength) {note.textContent='画风标签最多 4000 字，请先精简。';reveal();return;}
        style.value=next;
        option.remove();
        suggestions.hidden=!suggestions.lastElementChild.childElementCount;
        checkTemplates();
      };
      suggestions.lastElementChild.append(option);
    }
    negative.value=row.negative ?? defaultNegative;
    advanced.show(row);
    checkTemplates();
    find('.bam-nai-delete').hidden=!row.id;
    const warning={
      missing:'图片中未找到 NAI 生成信息。可换用原图，或手动选择版本并填写标签。',
      unreadable:'图片中的 NAI 参数无法解码，请手动选择版本并填写标签。',
      version:row.style || row.artists?'无法确认 NAI 版本，请手动选择。':'未识别出完整的 NAI 参数，请手动选择版本并填写标签。',
      tags:'已识别 '+label(row.model)+'，没有找到画师串或画风标签，请手动填写。',
    }[row.issue];
    const extracted=row.artists && row.style?'画师串和画风标签':row.artists?'画师串':'画风标签';
    note.textContent=warning || (row.id?'修改会同步到使用这个模板的设备。':'已提取'+extracted+'。保存时只上传模板信息和缩略图。');
    const missing=Object.keys(fields).filter(key=>row.sampling?.[key]===undefined).map(key=>fields[key]);
    if (row.negative===undefined) missing.unshift('负面提示词');
    if (missing.length) note.textContent+=' 缺失或不支持的参数已使用默认值（'+missing.join('、')+'）。';
    note.classList.toggle('is-warning',!!warning || !!missing.length);
    changed();
    reveal();
  }
  async function run(message,task) {
    if (pending) return;
    const current=++seq;
    pending=true;
    note.classList.remove('is-warning');
    note.textContent=message;
    changed();
    try {
      const apply=await task();
      if (current===seq) {note.textContent='';apply();}
    } catch (error) {
      if (current===seq) {
        note.classList.add('is-warning');
        note.textContent=imageErrorMessage(error);
        reveal();
      }
    }
    finally {
      if (current===seq) {
        pending=false;
        if (!note.textContent && !rows.length && !editing) note.textContent=emptyHint;
        changed();
      }
    }
  }
  link.onclick=()=>{
    const open=explore.hidden;
    showLink(open);
    grid.hidden=open;
    actions.hidden=open || !active();
    note.classList.remove('is-warning');
    note.textContent=open || rows.length ? '' : emptyHint;
    changed();
    if (open) {
      reveal();
      url.focus();
    }
  };
  const read=find('.bam-nai-read');
  read.onclick=()=>run('正在读取 NovelAI Explore 作品…',async()=>{
    const row=await importExplore(doc,url.value);
    return ()=>edit(row);
  });
  url.onkeydown=event=>{
    if (event.key!=='Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    read.click();
  };
  find('.bam-nai-import').onclick=()=>uploader.click();
  uploader.onchange=()=>{
    const file=uploader.files?.[0];
    uploader.value='';
    if (!file) return;
    grid.hidden=actions.hidden=true;
    reveal();
    void run('正在本机读取图片…',async()=>{
      try {
        const row=await importTemplate(doc,file);
        return ()=>edit({...row,name:file.name.replace(/\.[^.]+$/,'').slice(0,64)});
      } catch (error) {
        grid.hidden=false;
        actions.hidden=!active();
        if (error.name==='Error') throw error;
        throw new Error('图片读取失败，请检查文件是否完整，或重新选择 PNG、JPEG、WebP 原图。');
      }
    });
  };
  find('.bam-nai-edit').onclick=()=>edit(active());
  find('.bam-nai-view').onclick=()=>{
    const dialog=doc.createElement('dialog');
    dialog.className='bd-image-zoom';
    const img=doc.createElement('img');
    img.alt=active().name;
    img.src=cover(active());
    dialog.append(img);
    dialog.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>dialog.remove());
    doc.body.append(dialog);
    dialog.showModal();
  };
  find('.bam-nai-cancel').onclick=()=>{closeEditor();note.textContent='';draw();};
  find('.bam-nai-store').onclick=()=>{
    if (!name.value.trim() || !version.value) {note.textContent='请填写模板名称并选择模型版本。';return;}
    if (!artists.value.trim() && !style.value.trim()) {note.textContent='请至少填写画师串或画风标签中的一项。';return;}
    if (!advancedSettings) {note.textContent='请先更新绘境服务端插件并刷新，以便保存负面提示词和采样参数。';reveal();return;}
    const sampling=advanced.read();
    if (!sampling) {note.textContent='请检查高级参数的取值范围。';return;}
    const original=editing,draft=parameters(sampling);
    const {id,revision,preview}=original;
    const title=name.value.trim();
    const hint=note.textContent,warning=note.classList.contains('is-warning');
    void run('正在核对模板参数…',async()=>{
      // Another device may have saved a matching template since this panel opened.
      const response=await post('templates');
      if (editing!==original) return ()=>{};
      rows=response.items;
      const message=checkTemplates(draft);
      if (message && !doc.defaultView.confirm(message+(id?'仍要保存修改吗？':'仍要另存一份吗？'))) {
        return ()=>{
          note.textContent=hint;
          note.classList.toggle('is-warning',warning);
          reveal();
        };
      }
      note.textContent='正在保存模板…';
      const item=await post('save',{id,revision,preview,name:title,...draft});
      return ()=>{
        const i=rows.findIndex(old=>old.id===item.id);
        if (i===-1) rows.push({...item,imageCount:0});
        else rows[i]={...item,imageCount:rows[i].imageCount};
        selected=item.id;
        closeEditor();
        draw();
        note.textContent=service.config.styleId===selected ? '模板已更新。' : '模板已保存。点「保存设置」应用此画风模板。';
      };
    });
  };
  function removeTemplate(row) {
    if (!row?.id || pending) return;
    if (row.id===service.config.styleId || Object.values(service.config.routes || {}).some(route=>route.styleId===row.id)) {
      note.classList.add('is-warning');
      note.textContent='「'+row.name+'」正在使用。请先在默认设置或分类分流中切换模板并点「保存设置」，再删除此模板。';
      reveal();
      return;
    }
    if (!doc.defaultView.confirm('删除模板「'+row.name+'」和预览图？已生成的图片会保留。')) return;
    void run('正在删除…',async()=>{
      await post('delete',{id:row.id,revision:row.revision});
      return ()=>{
        rows=rows.filter(item=>item.id!==row.id);
        selected=rows.find(item=>item.id===service.config.styleId)?.id ?? rows[0]?.id;
        closeEditor();
        draw();
        note.textContent='已删除「'+row.name+'」。'+(rows.length?'':emptyHint);
      };
    });
  }
  find('.bam-nai-remove').onclick=()=>removeTemplate(active());
  find('.bam-nai-delete').onclick=()=>removeTemplate(editing);
  function show(preset,choice){
    seq++;
    pending=false;
    closeEditor();
    root.hidden=preset?.id!=='novelai';
    advancedSettings=false;
    rows=[];
    selected=undefined;
    grid.replaceChildren();
    actions.hidden=true;
    if (root.hidden) return;
    version.replaceChildren();
    for (const model of ['',...preset.models]) {
      const option=doc.createElement('option');
      option.value=model;
      option.textContent=model?label(model):'请选择版本';
      version.append(option);
    }
    void run('正在读取模板…',async()=>{
      const response=await post('templates');
      return ()=>{
        advancedSettings=response.advancedSettings===true;
        rows=response.items;
        selected=rows.find(item=>item.id===choice)?.id ?? rows[0]?.id;
        draw();
      };
    });
  }
  function updateCounts(styles) {
    if (!rows.length || pending) return;
    const counts=new Map(styles.map(s=>[s.id,s.count]));
    if (rows.every(row=>row.imageCount===(counts.get(row.id) ?? 0))) return;
    rows=rows.map(row=>({...row,imageCount:counts.get(row.id) ?? 0}))
      .sort((a,b)=>b.imageCount-a.imageCount || a.created-b.created || a.id.localeCompare(b.id));
    draw();
  }
  return {show,active,updateCounts,get items(){return rows;},get pending(){return pending;},get editing(){return !!editing || !explore.hidden;}};
}
