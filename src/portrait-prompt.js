import { getCurrentContext, GLOBAL_CHAR_ID, storyCardScope } from "./context.js?v=2.43.0";
import { chosenProfile } from "./ai-connection.js?v=2.43.0";
import { designAppearance, designPhoto, lorePortraitPrompt, portraitFamily, portraitPrompt } from "./appearance-ai.js?v=2.43.0";
import { explicitAvatarAppearance } from "../server/nai-guidance.mjs?v=2.43.0";
import { hasPortraitBook, portraitLore } from "./portrait-lore.js?v=2.43.0";
import { nameKey } from "./role-rules.js?v=2.43.0";

export function bindPortraitPrompt(panel,pane,{name,scope,tagProfile,models,signal,perform,message,refresh,check}) {
  const find=s=>pane.querySelector(s);
  const goal=find('#bam-avatar-goal'),undo=find('.bam-lore-undo'),fromLore=find('.bam-from-lore');
  const current=find('.bam-current-image'),useImage=current.querySelector('input');
  const useVision=find('.bam-vision input'),useTags=find('.bam-inherit input'),organize=find('.bam-organize input');
  const buttons=[...pane.querySelectorAll('[data-method]')];
  const service=panel.imageService;
  const connection=()=>chosenProfile(getCurrentContext(),panel.getSettings());
  const family=()=>portraitFamily(models.target());
  const facts=new Map(),compiled=new Map();
  let method='text',reference,suggestion;
  const aliases=()=>{
    const rules=panel.getSettings().portraitRules;
    const byId=id=>rules?.[id]?.aliases?.find(row=>nameKey(row.name)===nameKey(name))?.aliases;
    const shared=scope!==GLOBAL_CHAR_ID && panel.document.getElementById('bam-chk-global-avatar-fallback').checked;
    return byId(scope) ?? (shared ? byId(GLOBAL_CHAR_ID) : null) ?? [];
  };
  const aiSignal=()=>AbortSignal.any([signal,AbortSignal.timeout(120000)]);
  const canReference=()=>!!(reference?.url && service.config.references);
  const imageURL=()=>method==='image' && canReference() && useImage.checked ? reference.url : null;
  const wantsVision=()=>!!imageURL() && useVision.checked && connection()?.mode==='cc';
  const organizeText=()=>method==='text' && !!connection() && models.target().format!=='novelai';
  const usesAI=()=>wantsVision() || (organizeText() && organize.checked) ||
    (models.target().format==='novelai' && /\p{Script=Han}/u.test(goal.value));
  const isDraft=()=>suggestion && suggestion.prompt===goal.value.trim() && suggestion.family===family();
  const isValid=()=>!models.needsSelection && (method==='lore' || (method==='image' ? !!imageURL() : !!goal.value.trim()));

  function resetPrompt() {
    if (suggestion && goal.value===suggestion.prompt) goal.value=suggestion.before;
    suggestion=null;
  }
  function changeMethod(next){
    resetPrompt();
    method=next;
    useImage.checked=method==='image' && canReference();
    message('');
    refresh();
  }
  function setReference(next,initial=false) {
    reference=next;
    if (initial) {
      goal.value='';
      suggestion=null;
      useTags.checked=!!tagProfile.current.tags;
      useVision.checked=true;
    }
    const book=initial && !canReference() && !!connection() && hasPortraitBook(getCurrentContext(),name,aliases());
    changeMethod(canReference()?'image':book?'lore':'text');
  }
  for (const b of buttons) b.onclick=()=>changeMethod(b.dataset.method);
  useImage.onchange=()=>changeMethod(useImage.checked?'image':'text');
  goal.oninput=useVision.onchange=useTags.onchange=organize.onchange=refresh;
  for (const b of pane.querySelectorAll('[data-pose]')) b.onclick=()=>{
    const raw=goal.value.trim();
    const english=raw && !/\p{Script=Han}/u.test(raw) && models.target().format==='novelai';
    const pose=english?b.dataset.pose:b.textContent;
    const poses=english?['front view','slight three-quarter view']:['正面','微侧脸'];
    const sep=english?', ':'，';
    const parts=raw.split(sep).filter(text=>text && (!poses.includes(pose) || !poses.includes(text)));
    if (!parts.includes(pose)) parts.push(pose);
    goal.value=parts.join(sep);
    refresh();
  };
  undo.onclick=()=>{resetPrompt();message('');refresh();};
  function update() {
    const profile=connection(),nai=models.target().format==='novelai',fromBook=method==='lore';
    for (const b of buttons) b.setAttribute('aria-pressed',String(b.dataset.method===method));
    current.hidden=method!=='image' || !canReference();
    if (!current.hidden) {
      const img=current.querySelector('img');
      if (img.getAttribute('src')!==reference.url) img.src=reference.url;
      current.querySelector('strong').textContent=reference.label;
    }
    find('.bam-vision').hidden=current.hidden || profile?.mode!=='cc';
    find('.bam-vision small').textContent=wantsVision()?'由「'+profile.name+'」识别，可能消耗额度':'图片仅发给生图模型';
    find('.bam-organize').hidden=!organizeText();
    find('.bam-organize small').textContent=organize.checked && profile?'由「'+profile.name+'」整理，可能消耗额度':'原文交给生图模型';
    find('.bam-inherit').hidden=!tagProfile.current.tags || method!=='text' || !usesAI();
    find('.bam-source-tip').hidden=method!=='image' || canReference();
    find('.bam-source-tip').textContent=service.config.references?'请选择一张单人参考图。':'请在图库的剧情图片设置开启人物参考图，或选择其他方式。';
    goal.placeholder=fromBook?'可留空，或补充衣着和神态。例：穿米白针织衫，微微侧头。':
      method==='image'?'例如，保留脸型、发色和刘海，眼神温柔一点。':'例如，黑色长发，琥珀色眼睛，穿浅色上衣。';
    find('.bam-goal-label').textContent=method==='image'?'这次想改什么？':fromBook?'补充要求（选填）':'描述头像';
    fromLore.disabled=models.needsSelection;
    fromLore.hidden=!fromBook;
    undo.hidden=!suggestion;
    find('.bam-lore-note').textContent=suggestion
      ? (suggestion.family!==family()?'已切换模型，请重新整理。':suggestion.family+' · 参考 '+suggestion.count+' 条设定（'+suggestion.sources.join('、')+'）')
      : fromBook?'只读取当前角色匹配的外貌片段。可直接生成，或先查看提示词。':'';
    const ai=profile?'「'+profile.name+'」':'全局 AI';
    const hint=fromBook ? (isDraft()?'使用上方已整理的提示词。':'由'+ai+'根据世界书整理提示词。')
      : wantsVision() ? ai+'将读图整理外貌，生图模型也会参考这张图。'
      : method==='image' && canReference()?'图片只发给生图模型。':'';
    find('.bam-tool-model').textContent=hint+
      (nai && !fromBook && usesAI()?'中文要求由'+ai+'转为英文。':'')+
      (nai && family()==='NAI V4.5'?'正方形头肩像 · 白底。':'正方形头肩像 · 请求透明背景。')+'生成会消耗额度，每张均入库。';
    return isValid();
  }
  current.querySelector('button').onclick=()=>panel._openImagePreview(reference.url,name);

  // A read or generation may outlive a role, conversation, or API switch.
  function snapshot() {
    const ctx=getCurrentContext(),profile=connection(),revision=service.config.api?.revision;
    const card=storyCardScope(ctx),chat=ctx.chatId,request=goal.value;
    const verify=()=>{
      check();
      const now=getCurrentContext();
      if (card!==storyCardScope(now) || chat!==now.chatId) throw new Error('当前会话已切换，请重新打开形象设计。');
      if (revision!==service.config.api?.revision || profile?.id!==connection()?.id) throw new Error('接口设置已变化，请重新确认。');
      if (goal.value!==request) throw new Error('输入内容已变化，已保留你的修改。');
    };
    return {ctx,profile,verify};
  }
  async function book({ctx,profile,verify}) {
    if (!profile) throw new Error('请先在「渲染模块 → 全局 AI 连接」中选择聊天模型。');
    const before=goal.value,extra=suggestion?.prompt===before?suggestion.extra:before.trim();
    const names=aliases();
    message('正在查找「'+name+'」的外貌设定…');
    const {passages,sources}=await portraitLore(ctx,name,names,signal);
    verify();
    message('正在为 '+family()+' 整理头像提示词…');
    const result=await lorePortraitPrompt(ctx,{profileId:profile.id,name,aliases:names,passages,target:models.target(),goal:extra},aiSignal());
    verify();
    return {...result,before,extra,family:family(),count:passages.length,sources};
  }
  fromLore.onclick=()=>perform(async()=>{
    suggestion=await book(snapshot());
    goal.value=suggestion.prompt;
    method='lore';
    useImage.checked=false;
    message('提示词已填入，可编辑后再生成头像。');
  });
  async function readPhoto(url) {
    const response=await fetch(url,{signal,credentials:'same-origin',redirect:'error'});
    if (!response.ok) throw new Error('图片读取失败，请重新选择。');
    return designPhoto(panel.document,await response.blob());
  }
  async function prepare() {
    if (!isValid()) throw new Error('请先确认参考图、头像要求和模型。');
    const session=snapshot(),{ctx,profile,verify}=session;
    const target=models.target(),url=imageURL(),route=models.route();
    const nai=target.format==='novelai';
    const prompt=goal.value.trim() || (nai && !wantsVision()?'solo, portrait, natural expression':'保持参考图中人物的五官、发型和穿着，绘制自然的正方形头肩头像。');
    let result;
    if (method==='lore' && !suggestion) result=await book(session);
    else if (method==='lore' && suggestion.family!==family()) throw new Error('模型已切换，请先按新模型整理提示词。');
    else if (isDraft()) result=suggestion;
    else if (usesAI()) {
      if (!profile) throw new Error('请先设置全局 AI 连接，或直接输入英文标签。');
      const visual=wantsVision();
      const tags=method==='image' ? reference?.tags || tagProfile.current.tags :
        method==='text' && useTags.checked ? tagProfile.current.tags : '';
      const imageKey=JSON.stringify([profile.id,profile.model,url]);
      const key=JSON.stringify([imageKey,family(),tags,prompt,visual]);
      result=compiled.get(key);
      if (!result) {
        const sourceTags=visual ? facts.get(imageKey) : undefined;
        message(visual && !sourceTags?'正在识别原图并整理头像要求…':'正在整理头像要求…');
        const image=visual && !sourceTags ? await readPhoto(url) : undefined;
        verify();
        result=await portraitPrompt(ctx,{profileId:profile.id,name,tags,goal:prompt,target,image,sourceTags},aiSignal());
        verify();
        if (image && result.sourceTags) facts.set(imageKey,result.sourceTags);
        if (visual) compiled.set(key,result);
      }
    } else result={prompt,appearance:nai?explicitAvatarAppearance(prompt):undefined};
    verify();
    return {...result,route,url,verify,nai,method,goal:goal.value};
  }
  async function recognize(blob) {
    const {profile,ctx,verify}=snapshot();
    if (profile?.mode!=='cc') throw new Error('请设置支持看图的全局聊天连接。');
    message('正在识别候选图的固定外貌…');
    const image=await designPhoto(panel.document,blob);
    verify();
    const next=await designAppearance(ctx,{profileId:profile.id,name,tags:tagProfile.current.tags,
      goal:'只根据这张图提取固定外貌，保留角色身份。用中文说明哪些固定特征发生了变化。',image},aiSignal());
    verify();
    return {tags:next.tags,summary:next.after,diagnosis:next.diagnosis};
  }
  return {update,prepare,recognize,setReference,goal,changeMethod,
    refreshSavedReference(previousUrl,saved) {
      if (!reference || reference.url===previousUrl) reference=saved;
    },
    get reference(){return reference;},get method(){return method;}};
}
