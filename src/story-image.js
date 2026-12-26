import { button, icon, node } from "./story-cards.js?v=2.31.0";
import { imageErrorMessage } from "./image-service.js?v=2.31.0";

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
  let version;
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
    reading?.abort();
  });
  function show(result) {
    if (!result) {
      if (version) {
        close();
        version = undefined;
        card.querySelector('.bd-image-preview')?.remove();
        action.textContent = '生成图片';
        action.setAttribute('aria-label','生成图片');
      }
      return;
    }
    if (version === result.version) return;
    close();
    version = result.version;
    const img = node(doc,'img','bd-image-result');
    img.alt = entry.text;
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
    action.textContent = '重新生成';
    action.setAttribute('aria-label','重新生成');
  }
  function fail(error) {
    status.textContent = imageErrorMessage(error);
    if (!version) {
      action.textContent = '重试';
      action.setAttribute('aria-label','重试');
    }
  }
  async function generate(automatic) {
    if (!isAlive() || busy || (automatic && version)) return;
    reading?.abort();
    action.disabled = busy = true;
    status.textContent = '生成中…';
    card.setAttribute('aria-busy','true');
    try {
      const result = await picture.generate(version,automatic);
      if (!isAlive()) return;
      show(result);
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
  function refresh() {
    if (!isAlive() || busy || reading) return;
    reading = new AbortController();
    const {signal} = reading;
    picture.load(signal).then(result=>{
      if (isAlive() && !signal.aborted) {
        show(result);
        if (result) status.textContent = result.error ? '上次重绘失败，'+result.error : '';
      }
    }).catch(error=>{
      if (isAlive() && !signal.aborted) fail(error);
    }).finally(()=>{reading = null;});
  }
  options.refreshImages.push(refresh);
  refresh();
  return card;
}
