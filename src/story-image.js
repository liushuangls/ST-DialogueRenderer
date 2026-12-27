import { storyConfig } from "./story-generation.js?v=2.41.2";
import { button, icon, node } from "./story-cards.js?v=2.41.2";
import { imageErrorMessage } from "./image-service.js?v=2.41.2";
import { editImage } from "./image-editor.js?v=2.41.2";
import { favoriteButton, showFavorite } from "./image-favorite.js?v=2.41.2";

export function storyImage(doc,entry,content,options,isAlive) {
  const card = node(doc,'div','bd-story-image');
  const caption = node(doc,'div','bd-image-caption',icon(doc,'photo'));
  caption.append(node(doc,'div','bd-photo-text',content));
  card.append(caption);
  const service = options.imageService;
  // Settings previews, partial output and description-only mode have no generation controls.
  if (!service || service.config.mode === 'off' || options.streaming) return card;
  const picture = service.picture(options.imageScope,entry,options.userName,options.isCurrentChat);
  const status = node(doc,'small','bd-image-status');
  status.setAttribute('role','status');
  const action = button(doc,'bd-image-action','生成图片','生成图片');
  const edit = button(doc,'bd-image-edit','编辑重绘','编辑重绘');
  const lifetime = new AbortController();
  const footer = node(doc,'div','bd-image-footer',status);
  const classification=node(doc,'small','bd-image-rating');
  let rating,version,current;
  const star=favoriteButton(doc);
  function showRating(value) {
    rating=value;
    classification.textContent=rating?.toUpperCase() || '待分类';
    const title=storyConfig(service.config,options.imageScope?.[0]).routes && !rating ? '选择分类' : version?'重新生成':'生成图片';
    action.textContent=title;
    action.setAttribute('aria-label',title);
  }
  if (storyConfig(service.config,options.imageScope?.[0]).routes) {
    footer.prepend(classification);
    showRating(entry.rating);
  }
  footer.append(edit,action);
  card.append(footer);
  let dialog;
  let busy = false;
  let reading;
  const close = () => {
    dialog?.close?.();
    dialog?.remove();
    dialog = null;
  };
  options.imageCleanups.push(()=>{
    close();
    lifetime.abort();
    reading?.abort();
  });
  const text=caption.querySelector('.bd-photo-text');
  const original=text.cloneNode(true);
  const restore=()=>text.replaceChildren(...original.cloneNode(true).childNodes);
  function show(result) {
    if (!result) {
      if (version) {
        close();
        version = undefined;
        current=undefined;
        star.remove();
        restore();
        card.querySelector('.bd-image-preview')?.remove();
        showRating(entry.rating);
      }
      return;
    }
    current=result;
    showFavorite(star,result.favorite);
    if (version === result.version) return;
    close();
    version = result.version;
    const img = node(doc,'img','bd-image-result');
    if (result.caption) text.textContent=result.caption;
    else restore();
    img.alt = result.caption || entry.text;
    img.addEventListener('error',()=>{
      if (isAlive() && img.isConnected) status.textContent = '图片无法显示，请重新生成';
    });
    img.src = result.url;
    const preview = button(doc,'bd-image-preview','查看大图',img);
    preview.addEventListener('click',e=>{
      e.stopPropagation();
      dialog = node(doc,'dialog','bd-image-zoom',img.cloneNode());
      dialog.setAttribute('aria-label','图片预览，点击关闭');
      dialog.addEventListener('click',close);
      dialog.addEventListener('cancel',close);
      doc.body.append(dialog);
      dialog.showModal();
    });
    card.querySelector('.bd-image-preview')?.remove();
    card.prepend(preview);
    if (service.config.api?.imageFavorites) card.append(star);
    showRating(result.rating);
  }
  star.onclick=async event=>{
    event.stopPropagation();
    if (!current || busy || !isAlive()) return;
    reading?.abort();
    star.disabled=edit.disabled=action.disabled=busy=true;
    try {
      await service.toggleFavorite(current);
      if (isAlive()) {
        showFavorite(star,current.favorite);
        status.textContent=current.error?'上次重绘失败，'+current.error:'';
      }
    } catch (error) {
      if (isAlive()) status.textContent='收藏更新失败，'+imageErrorMessage(error);
    } finally { star.disabled=edit.disabled=action.disabled=busy=false; }
  };
  function fail(error) {
    status.textContent = imageErrorMessage(error);
    if (!version) {
      action.textContent = '重试';
      action.setAttribute('aria-label','重试');
    }
  }
  function progress(message) {
    if (!isAlive()) return;
    status.textContent=message;
    star.disabled=edit.disabled=action.disabled=true;
    card.setAttribute('aria-busy','true');
  }
  async function generate(automatic,editing=false) {
    if (!isAlive() || busy || (automatic && version)) return;
    if (storyConfig(service.config,options.imageScope?.[0]).routes && !rating) {
      if (automatic) return;
      editing=true;
    }
    reading?.abort();
    star.disabled=edit.disabled=action.disabled = busy = true;
    status.textContent = editing?'读取设置…':'生成中…';
    card.setAttribute('aria-busy','true');
    try {
      let changes;
      if (editing) {
        const draft=await picture.details(version,lifetime.signal);
        if (!isAlive()) return;
        status.textContent='';
        changes=await editImage(doc,service,draft,lifetime.signal);
        if (!changes || !isAlive()) return;
        status.textContent='生成中…';
      }
      const result = await picture.generate(version,automatic,changes,progress);
      if (!isAlive()) return;
      show(result);
      status.textContent = '';
    } catch (error) {
      if (isAlive()) fail(error);
    } finally {
      busy = false;
      if (isAlive()) {
        star.disabled=edit.disabled=action.disabled = false;
        card.removeAttribute('aria-busy');
      }
    }
  }
  action.addEventListener('click',event=>{ event.stopPropagation(); void generate(false); });
  edit.addEventListener('click',event=>{event.stopPropagation(); void generate(false,true);});
  options.autoImages.push(()=>generate(true));
  function refresh() {
    if (!isAlive() || busy || reading) return;
    reading = new AbortController();
    const {signal} = reading;
    let pending=false;
    picture.load(signal,message=>{
      if (signal.aborted || busy) return;
      pending=true;
      progress(message);
    }).then(result=>{
      if (isAlive() && !signal.aborted) {
        show(result);
        if (result || pending) status.textContent = result?.error ? '上次重绘失败，'+result.error : '';
      }
    }).catch(error=>{
      if (isAlive() && !signal.aborted) fail(error);
    }).finally(()=>{
      if (pending && isAlive() && !busy && !signal.aborted) {
        star.disabled=edit.disabled=action.disabled=false;
        card.removeAttribute('aria-busy');
      }
      reading = null;
    });
  }
  options.refreshImages.push(refresh);
  refresh();
  return card;
}
