import { openImageTasks } from "./image-tasks.js?v=2.45.0";
import { bindAvatarRedraw, showParameters } from "./image-details.js?v=2.45.0";
import { portraitCopy } from "./image-utils.js?v=2.45.0";
import { imageErrorMessage, pictureUrl, thumbnailUrl } from "./image-service.js?v=2.45.0";
import { editImage } from "./image-editor.js?v=2.45.0";
import { naiModelLabel } from "./nai-templates.js?v=2.45.0";
import { getCurrentContext, getCurrentCharId, GLOBAL_CHAR_ID, storyCardScope } from "./context.js?v=2.45.0";
import { canonicalName } from "./role-rules.js?v=2.45.0";
import { CHARACTER_SHEET, IMAGE_REFERENCE } from "./portrait-reference.js?v=2.45.0";
import { bindPortraitTags, editableProfile, galleryAppearance } from "./portrait-tags.js?v=2.45.0";
import { icon } from "./panel-view.js?v=2.45.0";
import { favoriteButton, showFavorite } from "./image-favorite.js?v=2.45.0";
import { icon as storyIcon } from "./story-cards.js?v=2.45.0";

const formatTime = time=>new Date(time).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const people = item=>item.participants.join('、');
const trialName = item=>item.trial==='original' ? '原档案' : item.trial==='proposal' ? '新方案' : '';
const sheetName = item=>item.sheetLayout==='six'?'六格设定图':item.sheetLayout==='four'?'四格设定图':'角色设定图';
const typeName = item=>trialName(item) ? '生成头像 · 试画'+trialName(item) : item.type==='sheet' ? sheetName(item) : item.type==='avatar' ? '生成头像' : '剧情配图';
function modelName(id) {
  if (id==='-') return '未记录模型';
  if (id.startsWith('nai-diffusion-')) return 'NAI '+naiModelLabel(id);
  if (id==='gemini-nano-banana-3') return 'Nano Banana 3';
  if (id==='gpt-image-2.6-sunburst') return 'GPT Image 2.6 Sunburst';
  return id;
}
function styleName({id,name,deleted}) {
  if (id==='-') return '无画风模板';
  return (name || id.slice(0,8))+(deleted ? '（已删除）' : id.startsWith('name:') ? '（旧记录）' : '');
}
function formatSize(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return '';
  if (bytes < 1024) return bytes+' B';
  if (bytes < 1048576) return (bytes/1024).toFixed(1)+' KB';
  return (bytes/1048576).toFixed(2)+' MB';
}
function cardName(key) {
  if (!key) return '未归类';
  if (key==='global') return '全局共享';
  const ctx = getCurrentContext();
  if (key.startsWith('group:')) return ctx.groups?.find(g=>'group:'+g.id===key)?.name || '群组 '+key.slice(6);
  return ctx.characters?.find(c=>'card:'+c?.avatar===key)?.name || key.slice(5).replace(/\.png$/i,'');
}

function selectOptions(select,items,selected) {
  const makeOption = select.ownerDocument.defaultView.Option;
  select.replaceChildren(...items.map(([key,label])=>new makeOption(label,key)));
  if (items.some(([key])=>key===selected)) select.value = selected;
}

async function readPicture(item,sheet=false) {
  const response = await fetch(pictureUrl(item),{cache:'no-store',credentials:'same-origin',redirect:'error'});
  if (!response.ok) throw new Error('无法读取图片，请刷新图库');
  const blob = await response.blob();
  if (blob.type !== 'image/webp' || !blob.size) throw new Error('图片格式无效');
  return portraitCopy(blob,sheet?1536:1024);
}

export function bindGallery(panel) {
  const doc = panel.document;
  const host = doc.getElementById('bam-panel');
  const service = panel.imageService;
  const stack = [];
  const Resize = doc.defaultView.ResizeObserver;
  const layout = Resize && new Resize(entries=>{
    // The grid packs photos in timestamp order across the shortest columns.
    for (const {target,contentRect} of entries) {
      if (contentRect.height) target.style.gridRowEnd = 'span '+Math.ceil(contentRect.height+12);
    }
  });
  function releaseTiles(root) {
    if (layout) for (const cell of root.querySelectorAll('.bam-gallery-cell')) layout.unobserve(cell);
  }
  const api = (route,body={})=>service.post(route,body,AbortSignal.timeout(15000));
  function overlay(title,canLeave=()=>true) {
    const root = doc.createElement('section');
    root.className = 'bam-gallery-overlay';
    root.setAttribute('role','dialog');
    root.setAttribute('aria-label',title);
    root.innerHTML = `<div class="bam-tool-head bam-line"><button class="bam-back" aria-label="返回">${icon('back')}</button>
      <strong class="bam-grow"></strong><small class="bam-gallery-position"></small></div>`;
    root.querySelector('strong').textContent = title;
    const previous = doc.activeElement;
    const siblings = [...host.children].filter(el=>!el.inert);
    for (const el of siblings) el.inert = true;
    host.append(root);
    const lifetime=new AbortController();
    const view = {root,signal:lifetime.signal,back(){if (canLeave()) view.close();},close(){
      if (stack.at(-1)!==view) return;
      lifetime.abort();
      stack.pop();
      releaseTiles(root);
      root.remove();
      for (const el of siblings) el.inert = false;
      if (previous?.isConnected) previous.focus({preventScroll:true});
    }};
    stack.push(view);
    const back = root.querySelector('button');
    back.onclick = view.back;
    back.focus({preventScroll:true});
    return view;
  }

  function browser(root,picker=null,onlyStyle=null) {
    root.innerHTML = `<div class="bam-list-head">
      <strong>生成记录</strong><small class="bam-gallery-count bam-grow"></small>
      ${picker?'':'<button type="button" class="bam-gallery-select" disabled>多选</button>'}
      ${picker || onlyStyle?'':'<button type="button" class="bam-task-open" hidden>任务</button>'}
      <button type="button" class="bam-gallery-reload"  aria-label="刷新图库">${icon('sync')}刷新</button>
      </div>
      <button type="button" class="bam-gallery-changes" hidden></button>
      <div class="bam-gallery-switches">
        <div class="bam-gallery-types" role="group" aria-label="按类型筛选">
          <button type="button" value="all" aria-pressed="true">全部</button>
          <button type="button" value="story" aria-pressed="false">剧情配图</button>
          <button type="button" value="avatar" aria-pressed="false">生成头像</button>
          <button type="button" value="sheet" aria-pressed="false">设定图</button>
        </div>
        <button type="button" class="bam-gallery-favorites" aria-label="只看收藏" aria-pressed="false" hidden>收藏</button>
      </div>
      <div class="bam-gallery-filters">
        <select aria-label="按角色卡筛选"></select><select aria-label="按出镜人物筛选"></select>
        <select aria-label="按生图模型筛选" hidden></select><select aria-label="按画风模板筛选" hidden></select>
      </div>
      ${picker?'':`<div class="bam-gallery-batch" hidden>
        <strong class="bam-grow" aria-live="polite"></strong>
        <button type="button" class="bam-batch-all">全选已加载</button>
        <button type="button" class="bam-batch-delete bam-danger">删除</button>
        <button type="button" class="bam-batch-cancel">取消</button>
      </div>`}
      <div class="bam-gallery-message" role="status"></div>
      <div class="bam-gallery-grid"></div><button class="bam-gallery-more" hidden>显示更多</button>`;
    const [cards,actors,models,styles] = root.querySelectorAll('.bam-gallery-filters select');
    let styleList=[];
    if (onlyStyle) {
      styles.hidden=true;
      root.querySelector('.bam-list-head strong').textContent='画风成图';
    }
    function showStyles() {
      const options=styleList.filter(s=>!models.value || s.models.includes(models.value));
      const names=options.map(styleName);
      const choices=options.map(({id},i)=>{
        const name=names[i];
        return [id,names.indexOf(name)===names.lastIndexOf(name) ? name : name+' · '+id.slice(0,6)];
      });
      selectOptions(styles,[['','全部画风模板'],...choices],styles.value);
    }
    const status = root.querySelector('[role=status]');
    const grid = root.querySelector('.bam-gallery-grid');
    grid.classList.toggle('bam-masonry',!!layout);
    const more = root.querySelector('.bam-gallery-more');
    const reload = root.querySelector('.bam-gallery-reload');
    const tasks=root.querySelector('.bam-task-open');
    if (tasks) tasks.onclick=()=>openImageTasks(panel,cardName,modelName);
    const changes=root.querySelector('.bam-gallery-changes');
    changes.onclick=()=>load();
    const caption = root.querySelector('.bam-gallery-count');
    const types = root.querySelectorAll('.bam-gallery-types button');
    const favorites=root.querySelector('.bam-gallery-favorites');
    favorites.prepend(storyIcon(doc,'star'));
    const favoritesOnly=()=>favorites.getAttribute('aria-pressed')==='true';
    let type = picker?.sheet && service.config.api?.characterSheets ? 'sheet' : 'all';
    for (const button of types) button.setAttribute('aria-pressed',String(button.value===type));
    let revision = 0;
    const choose=root.querySelector('.bam-gallery-select');
    const toolbar=root.querySelector('.bam-gallery-batch');
    const all=toolbar?.querySelector('.bam-batch-all');
    const removeSelected=toolbar?.querySelector('.bam-batch-delete');
    const selected=new Map();
    let selecting=false,deleting=false;
    const album = {items:[],total:0,nextCursor:null,load,toggleFavorite,
      onlyStyle,
      revealNewImage(){ favorites.setAttribute('aria-pressed','false'); },
    };
    function mark(tile,item) {
      if (selecting) tile.setAttribute('aria-pressed',String(selected.has(item.id)));
      else tile.removeAttribute('aria-pressed');
      tile.setAttribute('aria-label',(selecting?'选择':'查看')+typeName(item)+' · '+tile.querySelector('span').textContent+' · '+formatTime(item.time));
    }
    function selectionStatus() {
      toolbar.querySelector('strong').textContent='已选 '+selected.size+' 张';
      removeSelected.disabled=!selected.size || deleting;
      all.textContent=selected.size===album.items.length?'清空选择':'全选已加载';
    }
    function setSelecting(enabled) {
      selecting=enabled;
      selected.clear();
      toolbar.hidden=!enabled;
      choose.hidden=enabled;
      grid.querySelectorAll('.bam-gallery-tile').forEach((tile,i)=>mark(tile,album.items[i]));
      selectionStatus();
    }
    if (choose) {
      choose.onclick=()=>setSelecting(true);
      toolbar.querySelector('.bam-batch-cancel').onclick=()=>setSelecting(false);
      all.onclick=()=>{
        if (selected.size===album.items.length) selected.clear();
        else for (const item of album.items) selected.set(item.id,item);
        grid.querySelectorAll('.bam-gallery-tile').forEach((tile,i)=>mark(tile,album.items[i]));
        selectionStatus();
      };
      removeSelected.onclick=async()=>{
        if (!selected.size || deleting || grid.inert) return;
        const items=Array.from(selected.values(),({id,version})=>({id,version}));
        if (!doc.defaultView.confirm('从所有设备的图库删除选中的 '+items.length+' 张图片？此操作无法撤销。剧情图片将只显示描述，已设置的头像、设定图和专属参考图会保留。')) return;
        deleting=true;
        root.inert=true;
        const counts={deleted:0,busy:0,changed:0,failed:0};
        let failure='';
        try {
          for (let start=0;start<items.length;start+=100) {
            toolbar.querySelector('strong').textContent='删除中…';
            const batch=items.slice(start,start+100);
            const data=await api('delete-many',{items:batch});
            const keys=Object.keys(counts);
            if (!keys.every(k=>Number.isInteger(data[k]) && data[k]>=0) || keys.reduce((sum,k)=>sum+data[k],0)!==batch.length) {
              throw new Error('服务器返回的删除结果无效');
            }
            for (const k of keys) counts[k]+=data[k];
          }
        } catch (error) {
          failure='有图片的删除结果未确认，'+imageErrorMessage(error);
        } finally {
          deleting=false;
          root.inert=false;
        }
        panel.onImagesChanged(false);
        if (!root.isConnected) return;
        const parts=['已删除 '+counts.deleted+' 张'];
        if (counts.busy) parts.push('生成中跳过 '+counts.busy+' 张');
        if (counts.changed) parts.push('已更新或已移除，跳过 '+counts.changed+' 张');
        if (counts.failed) parts.push('处理失败 '+counts.failed+' 张');
        if (failure) parts.push(failure);
        setSelecting(false);
        const done=await load();
        if (root.isConnected && !selecting) {
          if (!done) parts.push('请刷新图库核对');
          status.textContent=parts.join(' · ');
          status.scrollIntoView?.({block:'nearest'});
        }
      };
    }
    function updateCount() {
      caption.textContent=album.total+' 张';
      if (choose) choose.disabled=!album.items.length;
      status.textContent=album.items.length ? '' : favoritesOnly() ? '当前筛选下没有收藏的图片。'
        : type==='sheet' ? '没有符合条件的设定图。可在「角色设置 → 形象设计」中生成。'
        : cards.options.length>1 ? '没有符合条件的图片' : '生成的剧情配图、头像和设定图会自动保存在这里。';
    }
    async function toggleFavorite(item) {
      const current=revision;
      await service.toggleFavorite(item);
      if (item.type==='story') panel.onImagesChanged(false);
      if (!root.isConnected || current!==revision) return;
      const index=album.items.indexOf(item);
      const cell=grid.children[index];
      if (!cell) return;
      if (favoritesOnly() && !item.favorite) {
        // The cursor remains valid even when its row is removed.
        layout?.unobserve(cell);
        cell.remove();
        album.items.splice(index,1);
        album.total--;
        updateCount();
        if (!album.items.length && album.nextCursor) await load(true);
      } else {
        showFavorite(cell.querySelector('.bd-image-favorite'),item.favorite);
      }
    }
    function appendTiles(rows) {
      for (const item of rows) {
        const cell=doc.createElement('div');
        cell.className='bam-gallery-cell';
        const tile = doc.createElement('button');
        tile.type = 'button';
        tile.className = 'bam-gallery-tile';
        const image = doc.createElement('img');
        image.alt = item.description || people(item) || typeName(item);
        image.loading = 'lazy';
        image.decoding = 'async';
        if (item.width && item.height) image.style.aspectRatio=item.width+' / '+item.height;
        image.src = service.config.api?.thumbnails && item.width && Math.max(item.width,item.height)>416
          ? thumbnailUrl(item) : pictureUrl(item);
        image.onerror=()=>{
          image.alt='预览加载失败，点开查看原图';
          image.classList.add('bam-tile-error');
        };
        const label = doc.createElement('span');
        label.textContent = people(item) || cardName(item.card);
        if (type==='all' && item.type==='avatar') label.className = 'bam-gallery-avatar';
        const date = doc.createElement('small');
        date.textContent = (item.type==='sheet' ? sheetName(item)+' · ' : trialName(item) ? trialName(item)+' · ' : '')+formatTime(item.time);
        tile.append(image,label,date);
        mark(tile,item);
        tile.onclick = ()=>{
          if (deleting || grid.inert) return;
          if (!selecting) return viewer(item.id,album,picker);
          if (selected.has(item.id)) selected.delete(item.id);
          else selected.set(item.id,item);
          mark(tile,item);
          selectionStatus();
        };
        cell.append(tile);
        if (!picker && service.config.api?.imageFavorites) {
          const star=favoriteButton(doc,item.favorite);
          star.onclick=async()=>{
            if (selecting || deleting || grid.inert || root.inert) return;
            root.inert=star.disabled=true;
            status.textContent='';
            try { await toggleFavorite(item); }
            catch (error) {
              status.textContent='收藏更新失败，'+imageErrorMessage(error);
              status.scrollIntoView?.({block:'nearest'});
            } finally { root.inert=star.disabled=false; }
          };
          cell.append(star);
        }
        grid.append(cell);
        layout?.observe(cell);
      }
    }
    async function load(append=false,revealId,background=false) {
      if (deleting || !root.isConnected || (append && (!album.nextCursor || more.disabled))) return false;
      if (background && (selecting || reload.disabled)) return false;
      root.querySelector('.bam-gallery-types [value=sheet]').hidden=!service.config.api?.characterSheets;
      if (selecting && !append) setSelecting(false);
      const current = background ? revision : ++revision;
      const query = {type,card:cards.value,actor:actors.value,limit:24,cursor:append ? album.nextCursor : null};
      if (models.value) query.model=models.value;
      if (onlyStyle || styles.value) query.styleId=onlyStyle?.id || styles.value;
      if (tasks) tasks.hidden=!service.config.api?.imageTasks;
      favorites.hidden=!service.config.api?.imageFavorites;
      if (favorites.hidden) favorites.setAttribute('aria-pressed','false');
      if (favoritesOnly()) query.favorite=true;
      // Keep the loaded pages and reading position until the reader asks for new results.
      if (background) {
        try {
          const data=await api('gallery',query);
          if (current!==revision || !root.isConnected || selecting) return false;
          if (data.styles) panel.modules.updateTemplateCounts(data.styles);
          changes.hidden=data.total===album.total && data.items.every(({id,version,favorite},i)=>
            id===album.items[i]?.id && version===album.items[i].version && !!favorite===!!album.items[i].favorite);
          changes.textContent='图库有更新，点此刷新';
        } catch (error) {
          if (current===revision) status.textContent='检查图库更新失败，'+error.message;
        }
        return true;
      }
      if (choose) choose.disabled=toolbar.inert=true;
      if (!append) changes.hidden=true;
      reload.disabled = more.disabled = grid.inert = true;
      status.textContent = append ? '' : '正在加载图库…';
      if (append) more.textContent = '加载中…';
      else {
        releaseTiles(grid);
        grid.replaceChildren();
        more.hidden = true;
        caption.textContent = '';
      }
      try {
        const data = await api('gallery',query);
        if (!root.isConnected || current !== revision) return false;
        if (!Array.isArray(data.items) || !Number.isInteger(data.total) || data.items.length>query.limit
            || (!append && (!Array.isArray(data.cards) || !Array.isArray(data.actors)))) {
          throw new Error('图库分页需要新版绘境服务端，请更新后刷新');
        }
        if (!append) {
          selectOptions(cards,[['','全部角色卡'],...data.cards.map(key=>[key,cardName(key==='-'?'':key)])],query.card);
          selectOptions(actors,[['','全部人物'],...data.actors.sort((a,b)=>a.localeCompare(b,'zh')).map(n=>[n,n])],query.actor);
          models.hidden=styles.hidden=!Array.isArray(data.models) || !Array.isArray(data.styles);
          selectOptions(models,[['','全部生图模型'],...(data.models || []).map(id=>[id,modelName(id)])],query.model);
          if (onlyStyle) styles.hidden=true;
          styleList=data.styles || [];
          showStyles();
          if (!styles.hidden) panel.modules.updateTemplateCounts(styleList);
          // A redraw can switch both model and style. Keep compatible filters in place.
          if (!onlyStyle && revealId && (query.model || query.styleId) && !data.items.some(item=>item.id===revealId)) {
            models.value=styles.value='';
          }
          if (cards.value!==query.card || actors.value!==query.actor ||
              models.value!==(query.model || '') || (!onlyStyle && styles.value!==(query.styleId || ''))) return load();
          album.items = [];
        }
        album.items.push(...data.items);
        album.total = data.total;
        album.nextCursor = data.nextCursor;
        appendTiles(data.items);
        if (selecting) selectionStatus();
        updateCount();
        more.hidden = !album.nextCursor;
        return true;
      } catch (error) {
        if (root.isConnected && current===revision) status.textContent = error.message;
        return false;
      } finally {
        if (current===revision) {
          reload.disabled = more.disabled = grid.inert = false;
          if (choose) {
            toolbar.inert=false;
            choose.disabled=!grid.childElementCount;
          }
          more.textContent = '显示更多';
        }
      }
    }
    for (const button of types) button.onclick = ()=>{
      if (type===button.value) return;
      type = button.value;
      for (const option of types) option.setAttribute('aria-pressed',String(option===button));
      void load();
    };
    cards.onchange = actors.onchange = styles.onchange = reload.onclick = ()=>load();
    models.onchange=()=>{showStyles();return load();};
    favorites.onclick=()=>{
      favorites.setAttribute('aria-pressed',String(!favoritesOnly()));
      void load();
    };
    more.onclick = ()=>load(true);
    // A foreground refresh must not discard selections or change their versions.
    return (background=false)=>selecting ? true : load(false,undefined,background && album.items.length>0);
  }

  function viewer(id,album,picker) {
    const view = overlay(picker?.title || '图片详情');
    const root = view.root;
    const find = selector=>root.querySelector(selector);
    root.insertAdjacentHTML('beforeend',`
      <div class="bam-scroll">
        <div class="bam-gallery-stage">
          <button aria-label="上一张">${icon('back')}</button>
          <img alt="查看大图" tabindex="0" role="button">
          <button aria-label="下一张">${icon('back')}</button>
        </div>
        <div class="bam-gallery-info">
          <strong></strong><small class="bam-gallery-size"></small><small class="bam-gallery-source"></small>
          <details class="bam-options" open><summary>生成提示词</summary><div class="bam-gallery-prompt"></div></details>
          <details class="bam-options bam-gen-details"><summary>生成参数</summary><dl></dl></details>
        </div>
        <label class="bam-redraw-model" hidden>再次生成头像<select></select></label>
        <div class="bam-gallery-actions">
          ${picker ? '<button class="bam-primary" data-action="pick">选用此图</button>' : `
          <button data-action="avatar">设为头像</button><button data-action="reference">设为参考图</button><button data-action="sheet" hidden>设为角色设定图</button>
          <button data-action="download">下载</button><button data-action="parameters" title="下载包含提示词和生成参数的 WebP" hidden>带参数下载</button><button data-action="edit">编辑重绘</button><button data-action="redraw">重新生成</button>
          <button class="bam-danger" data-action="delete">删除</button>`}
        </div>
        <div class="bam-gallery-target" hidden>
          <select aria-label="指定范围"></select>
          <input type="text" list="bam-gallery-names" placeholder="填写角色名" aria-label="指定角色名">
          <datalist id="bam-gallery-names"></datalist>
          <div class="bam-portrait-tags" hidden></div>
          <button class="bam-primary" type="button">确认</button>
        </div>
        <small class="bam-gallery-note" role="status"></small>
      </div>`);
    const note = find('[role=status]');
    const stage = find('.bam-gallery-stage');
    const image = stage.querySelector('img');
    const size = find('.bam-gallery-size');
    const [prev,next] = stage.querySelectorAll('button');
    const target = find('.bam-gallery-target');
    const input = target.querySelector('input');
    const scope = target.querySelector('select');
    const accept = target.querySelector('button');
    const review = bindPortraitTags(target.querySelector('.bam-portrait-tags'));
    const actions = find('.bam-gallery-actions');
    const redraw = find('[data-action=redraw]');
    const star=favoriteButton(doc);
    if (!picker && service.config.api?.imageFavorites) find('.bam-tool-head').append(star);
    const avatarChoice=find('.bam-redraw-model select');
    const {avatarOptions,avatarRedraw}=bindAvatarRedraw(avatarChoice,service,note,modelName);
    let items = album.items;
    let index = items.findIndex(i=>i.id===id);
    let busy = false;
    let intent;
    let nameRevision = 0;
    function show(i) {
      index = i;
      const item = items[index];
      if (!item) { view.close(); return; }
      showFavorite(star,item.favorite);
      find('.bam-gallery-position').textContent = (index+1)+' / '+album.total;
      const info = [typeName(item),formatSize(item.fileSize)].filter(Boolean).join(' · ');
      size.textContent = info;
      image.onload = ()=>{
        if (image.naturalWidth && image.naturalHeight) {
          size.textContent = info+' · '+image.naturalWidth+' × '+image.naturalHeight+' px';
        }
      };
      image.src = pictureUrl(item);
      find('.bam-gallery-info strong').textContent = [cardName(item.card),people(item)].filter(Boolean).join(' · ');
      find('.bam-gallery-source').textContent = new Date(item.time).toLocaleString('zh-CN')+' · '+(item.model || '模型未记录')+(item.styleName?' · '+item.styleName:'')+(item.rating?' · '+item.rating.toUpperCase():'');
      showParameters(find('.bam-gen-details dl'),item,ref=>perform(async()=>{
        const blob=await service.readReference(ref,view.signal);
        if (!root.isConnected) return;
        const url=URL.createObjectURL(blob);
        panel._openImagePreview(url,ref.name+' · 生成参考图',()=>URL.revokeObjectURL(url));
      },imageErrorMessage));
      find('.bam-gallery-info summary').textContent = item.prompt ? '生成提示词' : '画面描述';
      find('.bam-gallery-prompt').textContent = item.prompt || item.description || '未记录';
      target.hidden = true;
      note.textContent = '';
      prev.disabled = index===0;
      next.disabled = index===items.length-1 && !album.nextCursor;
      if (redraw) {
        find('[data-action=parameters]').hidden=item.type!=='avatar' || !service.config.api?.trialGallery;
        avatarOptions(item);
        const sheet=item.type==='sheet';
        find('[data-action=sheet]').hidden=!sheet;
        find('[data-action=avatar]').hidden=sheet;
        find('[data-action=reference]').hidden=sheet;
        redraw.hidden=!!album.onlyStyle || sheet;
        redraw.textContent = item.type==='avatar' ? '再生成一张' : '重新生成';
        redraw.disabled = !service.avatarEnabled || !item.description;
        find('[data-action=edit]').hidden=!!album.onlyStyle || sheet || item.type==='avatar';
        find('[data-action=edit]').disabled=redraw.disabled;
        if (sheet) note.textContent='设定图用于剧情配图，不改变聊天头像。';
        else if (!item.description) note.textContent = '缺少画面描述，无法重新生成。';
        else if (!service.avatarEnabled) note.textContent = '开启 AI 生图后可重新生成。';
      }
      find('.bam-scroll').scrollTop = 0;
    }
    async function perform(fn,formatError=error=>error.message) {
      if (busy) return;
      busy = true;
      avatarChoice.disabled=star.disabled=actions.inert = target.inert = true;
      note.textContent = '';
      try { await fn(items[index]); }
      catch (error) {
        note.textContent = formatError(error);
        note.scrollIntoView?.({block:'nearest'});
      }
      finally { busy = avatarChoice.disabled=star.disabled=actions.inert = target.inert = false; }
    }
    star.onclick=()=>perform(async item=>{
      await album.toggleFavorite(item);
      if (!root.isConnected) return;
      if (items[index]===item) showFavorite(star,item.favorite);
      else show(Math.min(index,items.length-1));
    },error=>'收藏更新失败，'+imageErrorMessage(error));
    function step(delta) {
      if (busy) return;
      if (items[index+delta]) return show(index+delta);
      if (delta<0 || !album.nextCursor) return;
      void perform(async()=>{
        note.textContent='正在加载下一页…';
        const loaded=await album.load(true);
        if (!root.isConnected) return;
        if (!loaded) throw new Error('下一页加载失败，请重试或返回刷新图库');
        if (items[index+1]) show(index+1);
        else show(index);
      });
    }
    prev.onclick = ()=>step(-1);
    next.onclick = ()=>step(1);
    image.onclick = ()=>panel._openImagePreview(image.src,people(items[index]));
    root.addEventListener('keydown',e=>{
      if (e.target.matches('input,select')) return;
      if (e.key==='ArrowLeft') step(-1);
      if (e.key==='ArrowRight') step(1);
      if (e.target===image && e.key==='Enter') image.click();
    });
    let start;
    stage.ontouchstart = e=>{ start=e.touches.length===1 ? e.touches[0] : null; };
    stage.ontouchend = e=>{
      if (!start) return;
      const dx=e.changedTouches[0].clientX-start.clientX;
      const dy=e.changedTouches[0].clientY-start.clientY;
      if (Math.abs(dx)>45 && Math.abs(dx)>1.5*Math.abs(dy)) step(dx<0?1:-1);
      start=null;
    };

    async function names() {
      const current = ++nameRevision;
      const rows = await panel.db.list(scope.value);
      if (current !== nameRevision) return;
      selectOptions(find('datalist'),rows.map(r=>[r.displayName,r.displayName]));
    }
    let tagTarget;
    const targetName=()=>canonicalName(panel.getSettings().portraitRules?.[scope.value],input.value.trim());
    function compareTags() {
      const name=targetName();
      const item=items[index];
      const candidate=intent==='avatar' && name ? galleryAppearance(item) : undefined;
      const profile=editableProfile(panel,scope.value,name);
      tagTarget={name,area:scope.value,profile,item};
      review.update(candidate,profile);
    }
    function assign(kind,item) {
      intent = kind;
      const local = getCurrentCharId();
      const choices = local ? [[local,'当前卡 · '+getCurrentContext().name2]] : [];
      choices.push([GLOBAL_CHAR_ID,'全局共享']);
      selectOptions(scope,choices,picker?.scope || panel._getActiveCharId());
      scope.disabled = !!picker?.scope;
      input.value = picker?.name || item.participants[0] || '';
      input.readOnly = !!picker?.name;
      target.hidden = false;
      accept.textContent = kind==='avatar' ? '确认设为头像' : kind==='sheet' ? '确认设为角色设定图' : '确认设为参考图';
      input.placeholder = kind==='avatar' ? '输入或选择角色名' : '请选择已指定头像的角色';
      compareTags();
      void names().catch(error=>{note.textContent=error.message;});
      target.scrollIntoView?.({block:'nearest'});
    }
    input.oninput=compareTags;
    scope.onchange = ()=>{
      compareTags();
      void names().catch(error=>{note.textContent=error.message;});
    };
    accept.onclick = ()=>perform(async item=>{
      const area = scope.value;
      const name = targetName();
      if (!name) throw new Error('请填写角色名');
      const tags=intent==='avatar' && review.selected();
      if (tags && (tagTarget.name!==name || tagTarget.area!==area || tagTarget.item!==item)) {
        compareTags();
        throw new Error('头像或角色已变化，请重新核对外貌标签。');
      }
      const profile=tagTarget.profile;
      const existing = await panel.db.get(area,name);
      if (!existing && intent!=='avatar') throw new Error('请先为该角色指定头像');
      if (existing && intent==='avatar' && !doc.defaultView.confirm('替换「'+name+'」的头像？')) return;
      const variant=intent==='sheet'?CHARACTER_SHEET:intent==='reference'?IMAGE_REFERENCE:null;
      const targetLabel=intent==='sheet'?'角色设定图':intent==='avatar'?'头像':'专属参考图';
      if (variant && await panel.db.getMoodAvatar(area,name,variant)
          && !doc.defaultView.confirm('替换「'+name+'」的'+targetLabel+'？')) return;
      const blob = await readPicture(item,intent==='sheet');
      const meta = await panel._getImageMeta(blob);
      if (!meta.width) throw new Error('图片无法解码');
      if (!root.isConnected) return;
      if ((picker?.scope && area!==picker.scope) || (area!==GLOBAL_CHAR_ID && area!==getCurrentCharId())) {
        throw new Error('已切换角色卡，请重新打开');
      }
      meta.fileName=name+'.webp';
      if (tags) profile.check();
      if (variant) await panel.db.addMoodAvatar(area,name,variant,blob,meta);
      else if (existing) await panel.db.update(area,name,blob,meta);
      else await panel.db.add(area,name,blob,meta);
      panel._requestAvatarAssetPreviewRefresh();
      target.hidden=true;
      if (tags) {
        try { await profile.save(tags,false); }
        catch (error) { throw new Error('头像已更新，标签保存未确认。'+error.message); }
      }
      note.textContent='已为「'+name+'」设置'+(tags?'头像和 NAI 外貌标签':targetLabel);
      if (picker) {
        view.close(); picker.view.close();
        panel.roles.close();
        await panel._refreshList();
        panel._row(name)?.scrollIntoView?.({block:'nearest'});
      }
    });
    actions.onclick = event=>{
      const action = event.target.closest('button')?.dataset.action;
      if (!action || busy) return;
      if (action==='pick' && picker.assign) return assign('avatar',items[index]);
      if (action==='avatar' || action==='reference' || action==='sheet') return assign(action,items[index]);
      void perform(async item=>{
        if (action==='pick') {
          const blob = await readPicture(item,picker.sheet);
          if (!root.isConnected) return;
          view.close(); picker.view.close();
          await picker.selected(blob,item);
        } else if (action==='download' || action==='parameters') {
          const link = doc.createElement('a');
          link.href = pictureUrl(item)+(action==='parameters'?'&parameters=1':'');
          link.download = '绘境-'+item.time+(action==='parameters'?'-含参数':'')+'.webp';
          link.click();
        } else if (action==='delete' || action==='redraw' || action==='edit') {
          const avatar = item.type==='avatar';
          const progress=text=>{note.textContent=text;};
          let nextId;
          if (action==='delete') {
            const warning = item.type==='sheet' ? '从所有设备的图库删除这张设定图？' : avatar ? '从所有设备的图库删除这张头像？' : '从所有设备删除这张图？原消息将只显示描述。';
            if (!doc.defaultView.confirm(warning+'已设置的头像、设定图和专属参考图会保留。')) return;
            await api('delete',{id:item.id,version:item.version});
          } else if (action==='edit' || (!avatar && service.storyConfig(item.card).routes && !item.rating)) {
            const edits=await editImage(doc,service,item,view.signal);
            if (!edits || !root.isConnected) return;
            note.textContent='生成中…';
            nextId=await service.redraw(item,view.signal,edits,progress);
          } else {
            const noRef = item.participants.length && service.config.references && (!item.card || item.card!==storyCardScope());
            const choice=avatar ? await avatarRedraw(item) : undefined;
            const warning = avatar
              ? avatarChoice.selectedOptions[0].textContent+'。'+(service.config.references ? '以这张头像为参考，' : '仅使用原提示词，')+'再生成一张头像？原图会保留，角色头像不变。'
              : (noRef ? '当前角色卡与原图不匹配，仅使用文字描述。' : '')+'使用当前生图设置重新生成？原图会保留在图库。';
            if (!doc.defaultView.confirm(warning+'这会消耗额度。')) return;
            note.textContent='生成中…';
            nextId = await service.redraw(item,view.signal,choice,progress);
          }
          if (item.type==='story') panel.onImagesChanged(false);
          if (action==='delete') view.close();
          // A redraw starts unstarred. Reveal the result while keeping the other filters.
          else if (root.isConnected) album.revealNewImage();
          const refreshed = await album.load(false,nextId);
          if (!root.isConnected) return;
          if (!refreshed) throw new Error('图片已生成，请返回刷新图库');
          items=album.items;
          show(items.findIndex(i=>i.id===nextId));
        }
      },action==='redraw' || action==='edit' ? imageErrorMessage : undefined);
    };
    show(index);
  }

  const refresh = browser(host.querySelector('#bam-tab-gallery .bam-gallery-browser'));
  return {refresh,overlay,viewing:()=>!!stack.length,close(){
    if (!stack.length) return false;
    stack.at(-1).back();
    return true;
  },dispose(){layout?.disconnect();while (stack.length) stack.at(-1).close();},
  byStyle(row){
    const view=overlay(row.name+' · 成图');
    const section=doc.createElement('div');
    section.className='bam-scroll bam-gallery-browser';
    view.root.append(section);
    void browser(section,null,row)();
    view.signal.addEventListener('abort',()=>{void refresh(true);},{once:true});
  },
  pick(title,options){
    const view = overlay(title);
    const section = doc.createElement('div');
    section.className='bam-scroll bam-gallery-browser';
    view.root.append(section);
    void browser(section,{...options,title,view})();
  }};
}
