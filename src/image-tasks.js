import { imageErrorMessage } from "./image-service.js?v=2.45.0";

const labels={queued:'排队中',running:'生成中',failed:'失败',done:'已完成',cancelled:'已取消'};
const types={sheet:'角色设定图',avatar:'头像',story:'剧情配图',trial:'外貌试画'};

export function openImageTasks(panel,cardName,modelName) {
  const view=panel.gallery.overlay('生成任务');
  const {root,signal}=view,doc=panel.document;
  root.insertAdjacentHTML('beforeend',`
    <div class="bam-scroll bam-task-center">
      <small>同账号的任务 · 保留最近 30 分钟内的 30 条结果。只有排队中的任务可以取消。</small>
      <div role="status"></div>
      <div class="bam-task-list"></div>
    </div>`);
  const caption=root.querySelector('.bam-gallery-position');
  const list=root.querySelector('.bam-task-list'),status=root.querySelector('[role=status]');
  const request=(path,body={})=>panel.imageService.post(path,body,AbortSignal.any([signal,AbortSignal.timeout(15000)]));
  let timer,revision=0,previous='';
  function draw(items) {
    const active=items.filter(t=>t.state==='running' || t.state==='queued');
    caption.textContent=active.length?'进行中 '+active.length:'暂无进行中的任务';
    const signature=JSON.stringify(items);
    if (signature===previous) return;
    previous=signature;
    list.replaceChildren();
    if (!items.length) list.textContent='暂无生成任务';
    for (const task of items) {
      const row=doc.createElement('div');
      row.className='bam-task';
      row.dataset.state=task.state;
      const title=doc.createElement('strong');
      title.textContent=[types[task.type],task.participants?.join('、') || task.card && cardName(task.card)].filter(Boolean).join(' · ');
      const state=doc.createElement('b');
      state.textContent=task.ahead?'排队 · 前方 '+task.ahead+' 张':labels[task.state];
      const details=doc.createElement('small');
      details.textContent=[new Date(task.time).toLocaleTimeString('zh-CN'),modelName(task.model),task.styleName].filter(Boolean).join(' · ');
      row.append(title,state,details);
      if (task.error) {
        const error=doc.createElement('small');
        error.textContent=task.error;
        row.append(error);
      }
      if (task.state==='queued') {
        const stop=doc.createElement('button');
        stop.type='button';
        stop.textContent='取消排队';
        stop.onclick=async()=>{
          if (!doc.defaultView.confirm('取消这项排队任务？')) return;
          clearTimeout(timer);
          revision++;
          list.inert=true;
          try {
            await request('cancel-task',{id:task.id});
            status.textContent='任务已取消，未发送给生图接口。';
          } catch (e) {status.textContent=imageErrorMessage(e);}
          finally {list.inert=false;if (!signal.aborted) void load();}
        };
        row.append(stop);
      }
      list.append(row);
    }
  }
  async function load() {
    if (doc.visibilityState==='hidden') return;
    const current=++revision;
    let delay=6000;
    try {
      const {items}=await request('tasks');
      if (signal.aborted || current!==revision) return;
      draw(items);
      if (items.some(t=>t.state==='queued' || t.state==='running')) delay=2000;
    } catch (e) {
      if (current===revision) status.textContent='读取任务失败，'+imageErrorMessage(e);
    } finally {
      if (!signal.aborted && current===revision) timer=setTimeout(load,delay);
    }
  }
  const resume=()=>{clearTimeout(timer);if (!list.inert) void load();};
  doc.addEventListener('visibilitychange',resume);
  signal.addEventListener('abort',()=>{
    clearTimeout(timer);
    doc.removeEventListener('visibilitychange',resume);
    if (panel.gallery) void panel.gallery.refresh(true);
  },{once:true});
  void load();
}
