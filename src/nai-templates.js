import { importExplore, importTemplate } from "./nai-import.js?v=2.35.0";
import { imageErrorMessage } from "./image-service.js?v=2.35.0";

const label=model=>model.replace('nai-diffusion-','V').replace('4-5','4.5').replace('-curated',' Curated').replace('-full',' Full');
const cover=row=>'/api/plugins/huijing-images/nai-preview/'+encodeURIComponent(row.id)+'?v='+encodeURIComponent(row.revision);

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
    </div>
    <small>模板决定模型版本。样图仅供预览，不会随请求发送。</small>
    <div class="bam-nai-editor bam-image-fields" hidden>
      <div class="bam-nai-ident">
        <img alt="模板预览">
        <div>
          <label>模板名称<input class="bam-nai-name" type="text" maxlength="64" autocomplete="off"></label>
          <label>模型版本<select class="bam-nai-version"></select></label>
        </div>
      </div>
      <small class="bam-nai-sampling"></small>
      <label>画师串<textarea class="bam-nai-tags" maxlength="4000" rows="3" spellcheck="false" placeholder="例如 1.2::artist:...::"></textarea></label>
      <label>画风标签<textarea class="bam-nai-style" maxlength="4000" rows="3" spellcheck="false" placeholder="例如 anime coloring, watercolor (medium), year 2025"></textarea></label>
      <small>两栏至少填一栏。生图时会合并使用，保留各自的权重。</small>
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
  let rows=[],selected,editing,pending=false,seq=0,separateStyle=false;
  const actions=find('.bam-nai-actions');
  const active=()=>rows.find(item=>item.id===selected);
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
    note.classList.remove('is-warning');
    editor.hidden=true;
    grid.hidden=false;
    link.hidden=false;
    showLink(false);
    actions.hidden=!active();
    editor.querySelector('img').removeAttribute('src');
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
    const sampling=row.sampling ?? {steps:28,scale:5,cfg_rescale:0};
    find('.bam-nai-sampling').textContent=(row.sampling?'沿用原图':'默认')+' · '+sampling.steps+' 步 · CFG '+sampling.scale+' · Rescale '+sampling.cfg_rescale;
    find('.bam-nai-delete').hidden=!row.id;
    const warning={
      missing:'图片中未找到 NAI 生成信息。可换用原图，或手动选择版本并填写标签。',
      unreadable:'图片中的 NAI 参数无法解码，请手动选择版本并填写标签。',
      version:row.style || row.artists?'无法确认 NAI 版本，请手动选择。':'未识别出完整的 NAI 参数，请手动选择版本并填写标签。',
      tags:'已识别 '+label(row.model)+'，没有找到画师串或画风标签，请手动填写。',
    }[row.issue];
    const extracted=row.artists && row.style?'画师串和画风标签':row.artists?'画师串':'画风标签';
    note.textContent=warning || (row.id?'修改会同步到使用这个模板的设备。':'已提取'+extracted+'。保存时只上传模板信息和缩略图。');
    note.classList.toggle('is-warning',!!warning);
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
    if (!separateStyle && style.value.trim()) {note.textContent='请先更新绘境服务端插件并刷新，以便保存画风标签。';return;}
    void run('正在保存模板…',async()=>{
      const {id,revision,preview,sampling}=editing;
      const item=await post('save',{id,revision,preview,sampling,name:name.value.trim(),
        artists:artists.value.trim(),style:style.value.trim(),model:version.value});
      return ()=>{
        const i=rows.findIndex(old=>old.id===item.id);
        if (i===-1) rows.push(item); else rows[i]=item;
        selected=item.id;
        closeEditor();
        draw();
        note.textContent=service.config.styleId===selected ? '模板已更新。' : '模板已保存。点「保存设置」应用此画风模板。';
      };
    });
  };
  find('.bam-nai-delete').onclick=()=>{
    if (!doc.defaultView.confirm('删除模板「'+editing.name+'」和预览图？已生成的图片会保留。')) return;
    void run('正在删除…',async()=>{
      await post('delete',{id:editing.id,revision:editing.revision});
      return ()=>{
        rows=rows.filter(item=>item.id!==editing.id);
        selected=rows.find(item=>item.id===service.config.styleId)?.id ?? rows[0]?.id;
        closeEditor();
        draw();
      };
    });
  };
  function show(preset,choice){
    seq++;
    pending=false;
    closeEditor();
    root.hidden=preset?.id!=='novelai';
    separateStyle=false;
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
        separateStyle=response.separateStyle===true;
        rows=response.items;
        selected=rows.find(item=>item.id===choice)?.id ?? rows[0]?.id;
        draw();
      };
    });
  }
  return {show,active,get pending(){return pending;},get editing(){return !!editing || !explore.hidden;}};
}
