import { button, icon, node } from "./story-cards.js?v=2.21.0";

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
  const footer = node(doc,'div','bd-image-footer',status);
  footer.append(action);
  card.append(footer);
  let url;
  let dialog;
  let busy = false;
  let requested = false;
  const close = () => {
    dialog?.close?.();
    dialog?.remove();
    dialog = null;
  };
  options.imageCleanups.push(()=>{
    close();
    if (url) URL.revokeObjectURL(url);
  });
  function show(blob) {
    if (!blob) return;
    close();
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    const img = node(doc,'img','bd-image-result');
    img.alt = entry.text;
    img.addEventListener('error',()=>{
      if (isAlive() && img.isConnected) status.textContent = '图片无法显示，请重新生成';
    });
    img.src = url;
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
    action.textContent = '重新生成';
    action.setAttribute('aria-label','重新生成');
  }
  function fail(error) {
    status.textContent = error.name === 'AbortError' ? '请求已取消或超时' :
      error instanceof TypeError ? '连接失败，请检查接口地址及跨域设置' : error.message;
    if (!url) {
      action.textContent = '重试';
      action.setAttribute('aria-label','重试');
    }
  }
  async function generate(automatic) {
    if (!isAlive() || busy || (automatic && url)) return;
    requested = true;
    action.disabled = busy = true;
    status.textContent = '生成中…';
    card.setAttribute('aria-busy','true');
    try {
      const blob = await picture.generate(!!url);
      if (!isAlive()) return;
      show(blob);
      status.textContent = '';
    } catch (error) {
      if (isAlive()) fail(error);
    } finally {
      busy = false;
      if (isAlive()) {
        action.disabled = false;
        card.removeAttribute('aria-busy');
      }
    }
  }
  action.addEventListener('click',event=>{ event.stopPropagation(); void generate(false); });
  options.autoImages.push(()=>generate(true));
  picture.load().then(blob=>{
    if (isAlive() && !requested) show(blob);
  }).catch(error=>{ if (isAlive() && !requested) fail(error); });
  return card;
}
