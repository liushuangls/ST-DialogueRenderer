import { imageProfiles, modelLabel } from "./image-routes.js?v=2.44.2";
import { naiModelLabel } from "./nai-templates.js?v=2.44.2";

// Persist only the chosen template ID. Resolve its model and revision again on every open.
export function bindPortraitModels(pane,panel,signal,refresh,perform,message) {
  const service=panel.imageService;
  const model=pane.querySelector('.bam-avatar-model'),style=pane.querySelector('.bam-avatar-style');
  const pin=pane.querySelector('.bam-pin-style'),clear=pane.querySelector('.bam-unpin-style');
  const note=pane.querySelector('.bam-avatar-model-note');
  const Option=pane.ownerDocument.defaultView.Option;
  const saved=()=>panel.getSettings().portraitStyleId;
  let snapshot,templates=[],preferred,loading=false;
  const selected=()=>model.value && model.value!=='stale' ? JSON.parse(model.value) : null;
  const value=(format,model)=>JSON.stringify({format,model});
  const target=()=>selected() ?? {format:service.config.api?.format,model:service.config.model};
  const item=()=>templates.find(t=>t.id===style.value && t.model===target().model);
  const stale=()=>model.value==='stale';
  function warn(text){
    note.hidden=!text;
    note.textContent=text;
  }
  function block(text){
    const option=new Option(text,'stale',false,true);
    option.disabled=true;
    model.add(option);
    style.parentElement.hidden=true;
    style.replaceChildren();
  }
  function list(id) {
    style.replaceChildren();
    const available=templates.filter(t=>t.model===target().model);
    style.parentElement.hidden=stale() || target().format!=='novelai' || !available.length;
    if (style.parentElement.hidden) return;
    if (!selected()) style.add(new Option('跟随默认 · '+(snapshot.styleName || '当前画风'),''));
    for (const t of available) style.add(new Option(t.name,t.id));
    if (available.some(t=>t.id===id)) style.value=id;
  }
  async function loadStyles(config,profile,restore) {
    loading=true;
    warn('正在读取 NAI 画风…');
    try {
      const {items}=await service.post('nai-templates',{},AbortSignal.any([signal,AbortSignal.timeout(15000)]));
      if (signal.aborted || snapshot!==config) return;
      templates=items.filter(t=>!t.disabled && profile.models.includes(t.model));
      preferred=profile.styleId;
      for (const id of profile.models) {
        if (templates.some(t=>t.model===id)) model.add(new Option('NAI · '+naiModelLabel(id),value('novelai',id)));
      }
      warn(templates.length?'':'请先在图库保存 NAI 画风模板。');
      if (restore && saved() && !model.value) {
        const t=templates.find(t=>t.id===saved());
        if (!t) block('固定的画风不可用，请重选或取消固定');
        else model.value=value('novelai',t.model);
      }
      list(restore && model.value ? saved() : null);
    } catch (error) {
      if (signal.aborted || snapshot!==config) return;
      if (restore && saved() && !model.value) block('固定画风读取失败，请重选');
      warn('NAI 画风读取失败。'+error.message);
    } finally {
      if (!signal.aborted && snapshot===config) {loading=false;refresh();}
    }
  }
  function update(config) {
    const {api}=config;
    if (!snapshot || snapshot.api?.revision!==api?.revision) {
      const reselect=!!(model.value || style.value);
      snapshot=config;
      templates=[];
      loading=false;
      model.replaceChildren();
      style.replaceChildren();
      style.parentElement.hidden=note.hidden=true;
      model.parentElement.hidden=!api?.avatarModel;
      if (reselect) block('设置已更新，请重新选择模型');
      const name=api?.format==='novelai' ? 'NAI '+naiModelLabel(config.model) : config.model;
      model.add(new Option('跟随默认 · '+name,''));
      const profiles=api?.avatarModel ? imageProfiles(config) : [];
      for (const profile of profiles) {
        if (profile.id==='novelai') void loadStyles(config,profile,!reselect);
        else for (const id of profile.models) model.add(new Option(modelLabel(profile.id,id),value(profile.id,id)));
      }
      if (!loading && saved() && !reselect) {
        block('固定画风不可用');
        warn('请先配置 NovelAI 接口，或取消固定画风。');
      }
    }
    const selectedStyle=item() ?? (!model.value && target().format==='novelai' && templates.find(t=>t.id===config.styleId));
    pin.hidden=!selectedStyle || selectedStyle.id===saved();
    clear.hidden=!saved();
    const pinned=templates.find(t=>t.id===saved());
    pane.querySelector('.bam-fixed-label').textContent=saved()?'头像固定 · '+(pinned?.name || (loading?'读取中':'不可用')):'';
    pin.parentElement.hidden=pin.hidden && clear.hidden;
  }
  model.onchange=()=>{list(model.value?preferred:null);refresh();};
  style.onchange=refresh;
  pin.onclick=()=>perform(async()=>{
    const choice=item() || templates.find(t=>t.id===snapshot.styleId);
    if (!choice) throw new Error('请选择可用的头像画风');
    model.value=value('novelai',choice.model);
    list(choice.id);
    await panel.updateSettings({portraitStyleId:choice.id});
    message('已为所有角色固定「'+choice.name+'」，剧情画风不变。');
  },true);
  clear.onclick=()=>perform(async()=>{
    await panel.updateSettings({portraitStyleId:''});
    model.value='';
    list(null);
    message('头像已恢复跟随默认模型和画风。');
  },true);
  return {
    update,target,
    get needsSelection(){return stale() || !!(loading && saved());},
    route(){
      if (this.needsSelection) throw new Error('请确认头像模型和画风。');
      const choice=selected();
      if (choice?.format!=='novelai' && !style.value) return choice ?? undefined;
      const t=item();
      if (!t) throw new Error('请选择可用的 NAI 画风模板');
      return {format:'novelai',styleId:t.id,styleRevision:t.revision};
    },
  };
}
