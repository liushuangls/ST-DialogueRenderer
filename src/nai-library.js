import { icon } from "./panel-view.js?v=2.42.2";
import { naiStyleGroup, styleChoiceState } from "../server/nai-metadata.mjs?v=2.42.2";

export const label=model=>model.replace('nai-diffusion-','V').replace('4-5','4.5').replace('-curated',' Curated').replace('-full',' Full');
export const cover=row=>'/api/plugins/huijing-images/nai-preview/'+encodeURIComponent(row.id)+'?v='+encodeURIComponent(row.revision);

// Looking at a card must never change the generation settings.
export function bindStyleBrowser(root,panel,{edit,toggle,togglePool,use,clearNote}) {
  const doc=root.ownerDocument;
  root.innerHTML=`
    <div class="bam-nai-tools">
      <label class="bam-search">${icon('search')}<input type="search" aria-label="搜索画风" placeholder="名称、画师或标签"></label>
      <select class="bam-nai-sort" aria-label="排序">
        <option value="count">按图片数</option><option value="new">最新导入</option><option value="name">名称排序</option>
      </select>
      <div class="bam-nai-tabs" role="group" aria-label="画风状态">
        <button type="button" value="active">已启用<span></span></button>
        <button type="button" value="unused">未使用<span></span></button>
        <button type="button" value="pool">随机池<span></span></button>
        <button type="button" value="disabled">已停用<span></span></button>
      </div>
      <select class="bam-nai-filter" aria-label="筛选版本">
        <option value="">全部版本</option><option value="v5">V5</option><option value="v4.5">V4.5</option>
      </select>
    </div>
    <div class="bam-scroll">
      <div class="bam-nai-grid" role="group" aria-label="浏览画风模板"></div>
      <div class="bam-no-results" hidden></div>
    </div>
    <div class="bam-nai-extras" hidden>
      <button type="button" class="bam-nai-results">查看成图</button>
      <label class="bam-toggle">参与随机<input type="checkbox" role="switch"></label>
    </div>
    <div class="bam-nai-actions" hidden>
      <div class="bam-grow" role="status"><strong></strong><small></small></div>
      <button type="button" class="bam-nai-view">看大图</button>
      <button type="button" class="bam-nai-edit">编辑</button>
      <button type="button" class="bam-nai-toggle"></button>
      <button type="button" class="bam-nai-use bam-primary">选用</button>
      <button type="button" class="bam-nai-undo">撤销</button>
    </div>`;
  const find=s=>root.querySelector(s);
  const search=find('input'),sort=find('.bam-nai-sort'),version=find('.bam-nai-filter');
  const tabs=[...root.querySelectorAll('.bam-nai-tabs button')];
  const grid=find('.bam-nai-grid'),scroller=find('.bam-scroll'),empty=find('.bam-no-results');
  const actions=find('.bam-nai-actions'),status=find('.bam-nai-toggle'),apply=find('.bam-nai-use');
  const extras=find('.bam-nai-extras'),photos=find('.bam-nai-results'),pool=extras.querySelector('input');
  let rows=[],selected,focused,mode='active',canDisable,canPool;
  photos.onclick=()=>panel.gallery.byStyle(focused);
  pool.onclick=event=>{event.preventDefault();togglePool(focused);};
  const matches=(item,value)=>value==='disabled' ? item.disabled : !item.disabled && (value!=='pool' || item.randomEligible!==false) && (value!=='unused' || item.imageCount===0);
  const undo=find('.bam-nai-undo');
  function focus(row,justMoved=false) {
    focused=row;
    actions.hidden=!row;
    extras.hidden=!row || justMoved;
    if (!row) return;
    pool.parentElement.hidden=!!row.disabled || !canPool;
    pool.checked=row.randomEligible!==false;
    photos.textContent='查看成图 · '+(row.imageCount || 0)+' 张';
    photos.disabled=!row.imageCount;
    for (const button of grid.children) button.setAttribute('aria-pressed',String(button.value===row.id));
    actions.querySelector('strong').textContent=row.name;
    actions.querySelector('small').textContent=justMoved ? (row.disabled?'已停用，可在「已停用」中恢复':'已恢复，可重新选用')
      : label(row.model)+(row.disabled?' · 已停用':row.id===selected?' · 当前选择':'');
    undo.hidden=!justMoved;
    find('.bam-nai-view').hidden=find('.bam-nai-edit').hidden=justMoved;
    status.hidden=justMoved || !canDisable;
    status.textContent=row.disabled?'恢复':'停用';
    status.classList.toggle('bam-primary',!!row.disabled);
    apply.hidden=justMoved || !!row.disabled;
    apply.textContent=row.id===selected?'完成':'选用';
  }
  function matchesSearch(item) {
    const term=search.value.trim().toLowerCase(),group=naiStyleGroup(version.value);
    return (!group || group.models.includes(item.model)) &&
      (!term || [item.name,item.artists,item.style].some(text=>text?.toLowerCase().includes(term)));
  }
  function draw(target=focused?.id) {
    const results=rows.filter(matchesSearch);
    for (const tab of tabs) {
      tab.setAttribute('aria-pressed',String(tab.value===mode));
      tab.querySelector('span').textContent=results.filter(item=>matches(item,tab.value)).length;
    }
    const items=results.filter(item=>matches(item,mode));
    if (sort.value==='new') items.sort((a,b)=>b.created-a.created);
    else if (sort.value==='name') items.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
    else items.sort((a,b)=>b.imageCount-a.imageCount || a.created-b.created || a.id.localeCompare(b.id));
    const cards=doc.createDocumentFragment();
    for (const row of items) {
      const btn=doc.createElement('button');
      btn.type='button';
      btn.value=row.id;
      const img=doc.createElement('img');
      img.alt='';
      img.loading='lazy';
      img.src=cover(row);
      const title=doc.createElement('span');
      title.textContent=row.name;
      const detail=doc.createElement('small');
      const available=row.styleOptions ? styleChoiceState(row.style,row.styleOptions.words).filter(t=>!t.selected).length : 0;
      detail.textContent=label(row.model)+(available?' · 备选 '+available:'');
      btn.append(img,title,detail);
      if (Number.isInteger(row.imageCount)) {
        const count=doc.createElement('em');
        count.className='bam-nai-count';
        count.textContent=row.imageCount+' 张';
        btn.append(count);
      }
      if (row.id===selected) {
        const badge=doc.createElement('b');
        badge.textContent='当前';
        btn.append(badge);
      }
      btn.onclick=()=>{clearNote();focus(row);};
      cards.append(btn);
    }
    grid.replaceChildren(cards);
    empty.hidden=!!items.length;
    empty.textContent=mode==='pool'?'暂无符合条件的画风。可在「已启用」中打开「参与随机」。':search.value.trim() || version.value?'没有匹配的画风，试试调整搜索或版本。':mode==='disabled'?'停用的画风会保留在这里，可随时恢复。':
      mode==='unused'?'没有图片数为零的画风。':rows.length?'暂无启用的画风，可在「已停用」中恢复。':'从图片或 Explore 链接导入第一个画风。';
    focus(items.find(item=>item.id===target) ?? items[0]);
  }
  function filter() {
    clearNote();
    scroller.scrollTop=0;
    draw();
  }
  search.oninput=version.onchange=sort.onchange=filter;
  for (const tab of tabs) tab.onclick=()=>{mode=tab.value;filter();};
  find('.bam-nai-view').onclick=()=>panel._openImagePreview(cover(focused),focused.name);
  find('.bam-nai-edit').onclick=()=>edit(focused);
  status.onclick=undo.onclick=()=>toggle(focused);
  apply.onclick=()=>use(focused);
  return {
    show(items,choice,allowed,reveal,poolAvailable) {
      const trackCurrent=focused && focused.id===selected && choice!==selected;
      rows=items;
      selected=choice;
      canDisable=allowed;
      canPool=poolAvailable;
      find('.bam-nai-tabs [value=pool]').hidden=!canPool;
      if (reveal && (!matches(reveal,mode) || !matchesSearch(reveal))) {
        mode=reveal.disabled?'disabled':'active';
        search.value=version.value='';
        scroller.scrollTop=0;
      }
      draw(reveal?.id ?? (trackCurrent ? choice : focused?.id));
      if (reveal) grid.querySelector('[aria-pressed=true]')?.scrollIntoView?.({block:'nearest'});
    },
    moved(row) {
      // Do not leave an unrelated style under a second tap on the same button.
      focus(row,!matches(row,mode));
    },
    clear() {
      rows=[];
      focused=null;
      mode='active';
      search.value=version.value='';
      grid.replaceChildren();
    },
  };
}
