import { decorateMessage } from "./dom-renderer.js?v=2.42.1";
import { readingPaletteId } from "./config.js?v=2.42.1";

// Use the live dialogue renderer and the unsaved candidate, without touching avatar storage.
export function bindChatSample(panel,root,name,signal) {
  const stage=root.querySelector('.bam-chat-sample');
  const toggle=root.querySelector('.bam-chat-mode');
  let mode=readingPaletteId(panel.getReadingSettings()),url,view;
  function show(next) {
    view?.dispose();
    url=next;
    toggle.textContent=mode==='light'?'切换夜间':'切换白天';
    if (!url) return;
    const p=panel.document.createElement('p');
    p.textContent='@say:示例|平静|雨停了，我们再走一段吧。';
    stage.replaceChildren(p);
    view=decorateMessage(stage,{
      settings:{...panel.getReadingSettings(),style_textColorMode:mode},
      getMood:()=>null,resolve:async()=>({avatar:next}),onError:panel.onError,
    });
    stage.querySelector('.dc-msg-name').textContent=name;
  }
  toggle.onclick=()=>{mode=mode==='light'?'dark':'light';show(url);};
  signal.addEventListener('abort',()=>view?.dispose(),{once:true});
  return show;
}

export function openPortraitCrop(panel,blob,select) {
  const view=panel.gallery.overlay('调整构图');
  const {root,signal}=view;
  root.insertAdjacentHTML('beforeend',`
    <div class="bam-scroll"><div class="bam-portrait-form bam-crop">
      <canvas width="1024" height="1024" aria-label="正方形裁剪预览"></canvas>
      <small role="status">拖动图片调整位置。裁剪将新增候选，原图保留。</small>
      <label>缩放<input type="range" min="50" max="300" value="100" step="1"></label>
      <label>左右<input type="range" min="-100" max="100" value="0"></label>
      <label>上下<input type="range" min="-100" max="100" value="0"></label>
    </div></div>
    <div class="bam-tool-footer bam-line">
      <button type="button" class="bam-crop-reset">重置</button>
      <button type="button" class="bam-primary" disabled>加入候选</button>
    </div>`);
  const canvas=root.querySelector('canvas'),ctx=canvas.getContext('2d');
  const save=root.querySelector('.bam-primary'),note=root.querySelector('[role=status]');
  const [zoom,x,y]=root.querySelectorAll('input');
  let bitmap,drag;
  function draw(){
    if (!bitmap) return;
    const size=canvas.width;
    const scale=size/Math.min(bitmap.width,bitmap.height)*zoom.valueAsNumber/100;
    const w=bitmap.width*scale,h=bitmap.height*scale;
    const dx=Math.max(size*.45,Math.abs(w-size)/2),dy=Math.max(size*.45,Math.abs(h-size)/2);
    ctx.clearRect(0,0,size,size);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,(size-w)/2+x.valueAsNumber*dx/100,(size-h)/2+y.valueAsNumber*dy/100,w,h);
    return {dx,dy};
  }
  for (const control of [zoom,x,y]) control.oninput=draw;
  root.querySelector('.bam-crop-reset').onclick=()=>{zoom.value=100;x.value=y.value=0;draw();};
  canvas.onpointerdown=e=>{
    if (!bitmap || !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    drag={left:e.clientX,top:e.clientY,x:x.valueAsNumber,y:y.valueAsNumber,...draw()};
  };
  canvas.onpointermove=e=>{
    if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
    const scale=canvas.width/canvas.getBoundingClientRect().width*100;
    x.value=drag.x+(e.clientX-drag.left)*scale/drag.dx;
    y.value=drag.y+(e.clientY-drag.top)*scale/drag.dy;
    draw();
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  signal.addEventListener('abort',()=>bitmap?.close(),{once:true});
  Promise.resolve().then(()=>panel.document.defaultView.createImageBitmap(blob)).then(image=>{
    if (signal.aborted) {image.close();return;}
    bitmap=image;
    draw();
    save.disabled=false;
  }).catch(()=>{note.textContent='图片解码失败，无法裁剪。';});
  save.onclick=async()=>{
    save.disabled=true;
    try {
      const result=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.98));
      if (signal.aborted) return;
      if (!result || !result.size || result.size>2097152) throw new Error('裁剪失败，请缩小图片后重试。');
      view.close();
      select(result);
    } catch (e) {note.textContent=e.message;save.disabled=false;}
  };
}
