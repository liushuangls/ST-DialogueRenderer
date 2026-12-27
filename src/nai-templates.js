import { bindStyleReview } from "./nai-review.js?v=2.41.9";
import { exploreURL, importExplore, importTemplate } from "./nai-import.js?v=2.41.9";
import { imageErrorMessage } from "./image-service.js?v=2.41.9";
import { defaultNegative, defaultSampling, negativeLimit, newStyleChoices, samplers, samplingOf, samplingRanges, schedulesFor, separateWeightEnds } from "../server/nai-metadata.mjs?v=2.41.9";

import { bindStyleBrowser, cover, label } from "./nai-library.js?v=2.41.9";
export {label as naiModelLabel};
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
    <button class="bam-nai-open" type="button" aria-haspopup="dialog">
      <img alt="" hidden><span class="bam-grow"><strong>画风模板</strong><small></small></span><b>画风库 ›</b>
    </button>
    <small role="status" class="bam-nai-note"></small>`;
  const launcher=root.querySelector('button'),summary=root.querySelector('.bam-nai-note');
  const workspace=doc.createElement('div');
  workspace.className='bam-nai-library';
  workspace.innerHTML=`
    <div class="bam-line bam-nai-header">
      <button class="bam-nai-import" type="button">图片导入</button>
      <button class="bam-nai-link" type="button" aria-expanded="false" aria-controls="bam-nai-explore">链接导入</button>
      <input type="file" accept="image/png,image/webp,image/jpeg" hidden>
    </div>
    <small role="status" class="bam-nai-note"></small>
    <div class="bam-nai-browse"></div>
    <div class="bam-scroll bam-nai-sheet" hidden>
    <div id="bam-nai-explore" class="bam-image-fields" hidden>
      <label>NovelAI Explore 作品链接
        <input class="bam-nai-url" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="https://novelai.net/explore/image/…">
      </label>
      <div class="bam-line">
        <small class="bam-grow">保存时记录作品编号，方便以后打开原作和补词。</small>
        <button type="button" class="bam-nai-read">读取链接</button>
      </div>
    </div>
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
      <div class="bam-line bam-nai-source" hidden>
        <div class="bam-grow"><small></small><span></span><a target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">打开原作 ↗</a></div>
        <button type="button" class="bam-nai-copy">复制链接</button>
        <button type="button" class="bam-nai-recheck">检查新词</button>
      </div>
      <div class="bam-nai-review" hidden></div>
      <label>画师串<textarea class="bam-nai-tags" maxlength="4000" rows="3" spellcheck="false" placeholder="例如 1.2::artist:...::"></textarea></label>
      <label>画风标签<textarea class="bam-nai-style" maxlength="4000" rows="3" spellcheck="false" placeholder="例如 anime coloring, watercolor (medium), year 2025"></textarea></label>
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
        <button type="button" class="bam-nai-delete">永久删除</button>
        <button type="button" class="bam-nai-cancel">取消</button>
        <button type="button" class="bam-nai-store">保存模板</button>
      </div>
    </div></div>`;
  const find=s=>workspace.querySelector(s);
  const header=find('.bam-nai-header'),importer=find('.bam-nai-import'),browse=find('.bam-nai-browse');
  const sheet=find('.bam-nai-sheet'),editor=find('.bam-nai-editor'),note=find('.bam-nai-note');
  const link=find('.bam-nai-link'),explore=find('#bam-nai-explore'),url=find('.bam-nai-url');
  const uploader=find('input[type=file]'),name=find('.bam-nai-name'),version=find('.bam-nai-version');
  const artists=find('.bam-nai-tags'),style=find('.bam-nai-style');
  const negative=find('.bam-nai-negative');
  const advanced=bindSampling(find('.bam-nai-advanced'),version);
  const duplicate=find('.bam-nai-duplicate'),similar=find('.bam-nai-similar');
  const savedValues=new WeakMap();
  let rows=[],selected,editing,pending=false,seq=0,advancedSettings=false,canDisable=false,canPool=false,view;
  const enabled=()=>rows.filter(item=>!item.disabled);
  const active=()=>rows.find(item=>!item.disabled && item.id===selected);
  const clearNote=()=>{note.textContent='';note.classList.remove('is-warning');};
  const browser=bindStyleBrowser(browse,panel,{edit,toggle,togglePool,clearNote,use(row){
    if (row.disabled || pending) return;
    selected=row.id;
    view.close();
    draw();
    summary.textContent=selected===service.config.styleId?'':'已选择「'+row.name+'」，点「保存设置」生效。';
  }});
  const review=bindStyleReview(panel,browse,editor,checkTemplates);
  const sourceBox=find('.bam-nai-source'),sourceLink=sourceBox.querySelector('a');
  const copy=find('.bam-nai-copy'),recheck=find('.bam-nai-recheck');
  function showSource({importSource,id}) {
    const linked=importSource?.kind==='explore';
    sourceBox.hidden=!importSource;
    sourceLink.hidden=copy.hidden=!linked;
    recheck.hidden=!linked || !id;
    sourceLink.removeAttribute('href');
    if (linked) sourceLink.href=exploreURL(importSource);
    sourceBox.querySelector('small').textContent=linked?'来源 · NovelAI Explore':'来源 · 原图文件';
    sourceBox.querySelector('span').textContent=importSource?.name || '';
  }
  copy.onclick=async()=>{
    const row=editing;
    clearNote();
    try {
      await doc.defaultView.navigator.clipboard.writeText(exploreURL(row.importSource));
      if (row===editing) note.textContent='原作链接已复制。';
    } catch {
      if (row===editing) note.textContent='浏览器未允许复制，请长按「打开原作」复制链接。';
    }
  };
  recheck.onclick=()=>run('正在从原作品检查可补充的标签…',async()=>{
    const row=editing;
    if (!row?.id || review.busy) throw new Error('请先等待当前补选完成。');
    const fresh=await importExplore(doc,exploreURL(row.importSource),{checkOnly:true});
    if (row!==editing || !view || view.signal.aborted) return ()=>{};
    if (fresh.issue==='missing' || fresh.issue==='unreadable') throw new Error('原作的生成信息不可用，已保留当前模板。');
    const result=newStyleChoices(style.value,review.options,fresh);
    return ()=>{
      if (result) review.show({...row,styleOptions:result.options});
      note.textContent=result?'发现 '+result.count+' 个新词，已加入备选。点「保存模板」后保留。':'已核对原作，没有新的画风词。';
      reveal();
    };
  });
  const draftKey=()=>JSON.stringify([review.options,...[...editor.querySelectorAll('input,textarea,select')].map(field=>field.value)]);
  let originalDraft;
  launcher.onclick=()=>{
    if (view || pending) return;
    view=panel.gallery.overlay('画风库',()=>{
      if (pending) return false;
      if (editing) {
        if (draftKey()===originalDraft || doc.defaultView.confirm('画风修改尚未保存，确定放弃？')) find('.bam-nai-cancel').click();
        return false;
      }
      if (!explore.hidden) {link.click();return false;}
      return true;
    });
    view.root.querySelector('.bam-tool-head').append(header);
    view.root.append(workspace);
    view.signal.addEventListener('abort',()=>{
      review.close();
      workspace.remove();
      workspace.prepend(header);
      browser.clear();
      view=null;
    },{once:true});
    clearNote();
    review.refresh();
    browser.show(rows,selected,canDisable,active(),canPool);
  };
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
  function draw(revealRow) {
    const row=active(),img=launcher.querySelector('img');
    img.hidden=!row;
    if (row) img.src=cover(row);
    else img.removeAttribute('src');
    launcher.querySelector('strong').textContent=row?.name || '未选择画风';
    const count=enabled().length;
    launcher.querySelector('small').textContent=(row?label(row.model)+' · ':'')+count+' 个已启用'+
      (count<rows.length?' · '+(rows.length-count)+' 个已停用':'');
    if (view && !browse.hidden) browser.show(rows,selected,canDisable,revealRow,canPool);
    changed();
  }
  function showLink(open) {
    link.setAttribute('aria-expanded',String(open));
    link.textContent=open ? '取消' : '链接导入';
    explore.hidden=!open;
    importer.hidden=open;
    browse.hidden=open;
    sheet.hidden=!open;
    if (!open) url.value='';
  }
  function closeEditor(){
    editing=null;
    duplicate.textContent='';
    similar.replaceChildren();
    note.classList.remove('is-warning');
    editor.hidden=true;
    link.hidden=false;
    showLink(false);
    editor.querySelector('img').removeAttribute('src');
    review.close();
  }
  function reveal() {
    sheet.scrollTop=0;
  }
  function edit(row){
    editing=row;
    showLink(false);
    link.hidden=importer.hidden=browse.hidden=true;
    sheet.hidden=editor.hidden=false;
    editor.querySelector('img').src=row.id ? cover(row) : row.previewUrl;
    name.value=row.name;
    version.value=row.model;
    artists.value=row.artists || '';
    style.value=row.style || '';
    negative.value=row.negative ?? defaultNegative;
    advanced.show(row);
    showSource(row);
    review.show(row);
    originalDraft=draftKey();
    checkTemplates();
    find('.bam-nai-delete').hidden=!row.id || !row.disabled;
    const warning={
      missing:'图片中未找到 NAI 生成信息。可换用原图，或手动选择版本并填写标签。',
      unreadable:'图片中的 NAI 参数无法解码，请手动选择版本并填写标签。',
      version:row.style || row.artists?'无法确认 NAI 版本，请手动选择。':'未识别出完整的 NAI 参数，请手动选择版本并填写标签。',
      tags:'已识别 '+label(row.model)+(row.suggestions?.length?'，仅找到待判断的画风词。':'，没有找到画师串或画风标签，请手动填写。'),
    }[row.issue];
    const extracted=row.artists && row.style?'画师串和画风标签':row.artists?'画师串':'画风标签';
    note.textContent=warning || (row.id?'修改会同步到使用这个模板的设备。':'已提取'+extracted+'。保存时上传模板信息、备选标签和缩略图。');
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
    const output=view?note:summary;
    workspace.inert=header.inert=true;
    output.classList.remove('is-warning');
    output.textContent=message;
    changed();
    try {
      const apply=await task();
      if (current===seq) {output.textContent='';apply();}
    } catch (error) {
      if (current===seq) {
        output.classList.add('is-warning');
        output.textContent=imageErrorMessage(error);
        reveal();
      }
    } finally {
      if (current===seq) {
        pending=workspace.inert=header.inert=false;
        changed();
      }
    }
  }
  link.onclick=()=>{
    const open=explore.hidden;
    showLink(open);
    clearNote();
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
  importer.onclick=()=>uploader.click();
  uploader.onchange=()=>{
    const file=uploader.files?.[0];
    uploader.value='';
    if (!file) return;
    reveal();
    void run('正在本机读取图片…',async()=>{
      try {
        const row=await importTemplate(doc,file);
        return ()=>edit({...row,name:row.importSource.name.replace(/\.[^.]+$/,'').slice(0,64)});
      } catch (error) {
        if (error.name==='Error') throw error;
        throw new Error('图片读取失败，请检查文件是否完整，或重新选择 PNG、JPEG、WebP 原图。');
      }
    });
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
      const response=await post('templates',{includeDisabled:true});
      if (editing!==original) return ()=>{};
      rows=response.items;
      if (!id && original.importSource) {
        if (!response.canKeepSource) throw new Error('请先更新绘境服务端，避免丢失模板来源。');
        draft.importSource=original.importSource;
      }
      if (review.options && review.options!==original.styleOptions) {
        if (!response.canKeepOptions) throw new Error('请先更新绘境服务端，避免丢失备选标签。');
        draft.styleOptions=review.options;
      }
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
        const first=!active() && !item.disabled;
        if (first) selected=item.id;
        closeEditor();
        draw(item);
        note.textContent=id?'模板已更新。':'已保存「'+item.name+'」。';
        if (first) summary.textContent='点「保存设置」应用此画风。';
      };
    });
  };
  function togglePool(row) {
    if (!row || row.disabled || !canPool || pending) return;
    const randomEligible=row.randomEligible===false;
    void run('',async()=>{
      const item=await post('status',{id:row.id,revision:row.revision,inPool:randomEligible});
      return ()=>{
        rows=rows.map(old=>old.id===item.id?{...item,imageCount:old.imageCount}:old);
        draw();
        note.textContent='「'+item.name+'」'+(randomEligible?'已加入对应版本的随机池。':'已移出随机池，仍可手动选用。');
      };
    });
  }
  function toggle(row) {
    if (!row || !canDisable || pending) return;
    const disabled=!row.disabled;
    if (disabled && (row.id===service.config.styleId || [...Object.values(service.config.routes || {}),...Object.values(service.config.api.cardRoutes || {}).flatMap(r=>Object.values(r))].some(route=>route.styleId===row.id))) {
      note.classList.add('is-warning');
      note.textContent='「'+row.name+'」正在使用。请先切换默认画风或相关角色卡的分流，点「保存设置」后再停用。';
      return;
    }
    void run('',async()=>{
      const item=await post('status',{id:row.id,revision:row.revision,disabled});
      return ()=>{
        const updated={...item,imageCount:row.imageCount};
        rows=rows.map(old=>old.id===item.id?updated:old);
        if (selected===row.id && disabled) {
          selected=enabled().find(old=>old.id===service.config.styleId)?.id;
          summary.textContent='待选画风已停用，请重新选择。';
        }
        draw();
        browser.moved(updated);
      };
    });
  }
  find('.bam-nai-delete').onclick=()=>{
    const row=editing;
    if (!row?.disabled || pending) return;
    if (!doc.defaultView.confirm('永久删除模板「'+row.name+'」和预览图？此操作无法撤销。已生成的图片会保留。')) return;
    void run('正在删除…',async()=>{
      await post('delete',{id:row.id,revision:row.revision});
      return ()=>{
        rows=rows.filter(item=>item.id!==row.id);
        closeEditor();
        draw();
        note.textContent='已删除「'+row.name+'」。';
      };
    });
  };
  function show(preset,choice,background=false){
    seq++;
    pending=workspace.inert=header.inert=false;
    if (!background || preset?.id!=='novelai') view?.close();
    closeEditor();
    root.hidden=preset?.id!=='novelai';
    if (!background || root.hidden) {
      advancedSettings=false;
      rows=[];
      selected=undefined;
    }
    summary.textContent='';
    if (root.hidden) return;
    version.replaceChildren();
    for (const model of ['',...preset.models]) {
      const option=doc.createElement('option');
      option.value=model;
      option.textContent=model?label(model):'请选择版本';
      version.append(option);
    }
    void run(background?'':'正在读取模板…',async()=>{
      const response=await post('templates',{includeDisabled:true});
      return ()=>{
        advancedSettings=response.advancedSettings===true;
        rows=response.items;
        canDisable=response.canDisable===true;
        canPool=response.canPool===true;
        selected=enabled().find(item=>item.id===choice)?.id ?? (service.config.api.format==='novelai'?undefined:enabled()[0]?.id);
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
  return {show,active,updateCounts,get items(){return enabled();},get pending(){return pending;},get editing(){return !!editing || !explore.hidden;}};
}
