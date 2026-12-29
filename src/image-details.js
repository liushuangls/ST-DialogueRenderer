import { imageProfiles } from "./image-routes.js?v=2.45.0";
import { galleryAppearance } from "./portrait-tags.js?v=2.45.0";

export function showParameters(list,item,preview) {
  list.replaceChildren();
  const field=(title,value)=>{
    if (value==null || value==='') return;
    const key=list.ownerDocument.createElement('dt'),data=list.ownerDocument.createElement('dd');
    key.textContent=title;
    data.textContent=value;
    list.append(key,data);
    return data;
  };
  const labels={sheet:'角色设定图',avatar:'角色头像',custom:'专属参考图',gallery:'图库原图',portrait:'头像设计选图',image:'参考图'};
  field('接口',{novelai:'NovelAI',openai:'OpenAI 兼容',gemini:'Gemini'}[item.format]);
  field('模型',item.model || '未记录');
  field('分类',item.rating?.toUpperCase());
  field('画风',item.styleName);
  const appearance=galleryAppearance(item);
  if (appearance) {
    field('外貌建议',appearance.summary);
    field('外貌标签',appearance.tags);
  }
  if (!item.references?.length) field('参考图',item.references?'未使用':'未记录');
  else for (const ref of item.references) {
    const row=field('参考图',ref.name+' · '+labels[ref.source]);
    if (ref.digest) {
      const button=list.ownerDocument.createElement('button');
      button.type='button';
      button.textContent='查看';
      button.onclick=()=>preview(ref);
      row.append(button);
    }
  }
  const n=item.naiSettings;
  if (n) {
    field('画师串',n.artists);
    field('画风标签',n.style);
    field('模型标识',n.native?.model_hash);
    if (n.native?.unreadable) field('原图信息','内嵌数据无法读取，已保留本次请求参数');
    field('请求尺寸',n.size);
    field('采样器',n.sampler+' · '+n.schedule);
    field('采样步数',n.steps);
    field('CFG',n.cfg+' · Rescale '+n.rescale);
    field('参考强度',n.strength);
    if (n.outfit) field('参考范围',n.outfit==='character_mainoutfit'?'人物与服装':'人物');
    if (n.coordinates) field('人物定位','已启用');
  }
  field('Seed',item.seed);
  item.naiTags?.forEach((tags,i)=>field(i?item.participants[i-1] || '人物':'场景',tags));
  field('负面词',item.negative===''?'已关闭':item.negative);
}

export function bindAvatarRedraw(avatarChoice,service,note,modelName) {
  let originalRoute;
  function avatarOptions(item) {
    const config=service.config;
    avatarChoice.parentElement.hidden=item.type!=='avatar' || !service.avatarEnabled;
    if (avatarChoice.parentElement.hidden) return;
    const title=(model,style,format)=>[format==='openai'?'OpenAI':format==='gemini'?'Gemini':'',modelName(model),style].filter(Boolean).join(' · ');
    const options=[['default','默认模型 · '+title(config.model,config.styleName,config.api?.format)]];
    originalRoute=undefined;
    const profiles=config.api?.avatarModel ? imageProfiles(config).filter(f=>
      f.models.includes(item.model) && (!item.format || item.format===f.id)) : [];
    if (profiles.length===1 && (profiles[0].id!=='novelai' || item.styleId)) {
      const format=profiles[0].id;
      if (format!==config.api.format || item.model!==config.model || item.styleId!==config.styleId) {
        originalRoute=format==='novelai' ? {format,styleId:item.styleId} : {format,model:item.model};
        options.unshift(['original','原模型 · '+title(item.model,item.styleName,profiles[0].id)]);
      }
    } else if (item.model && config.api?.avatarModel) {
      note.textContent='原模型未配置或无法唯一确定，请核对默认模型。';
    }
    const Option=avatarChoice.ownerDocument.defaultView.Option;
    avatarChoice.replaceChildren(...options.map(([id,text])=>new Option(text,id)));
    avatarChoice.dataset.revision=config.api?.revision || '';
  }
  async function avatarRedraw(item) {
    if ((service.config.api?.revision || '')!==avatarChoice.dataset.revision) throw new Error('生图设置已变化，请重新打开图片。');
    const route=avatarChoice.value==='original' ? originalRoute : undefined;
    if (route?.styleId) {
      const {items}=await service.post('nai-templates',{},AbortSignal.timeout(15000));
      const style=items.find(t=>t.id===route.styleId);
      if (!style || style.model!==item.model || (item.styleRevision && style.revision!==item.styleRevision)) {
        throw new Error('原画风已经变更或停用，请改选默认模型。');
      }
      route.styleRevision=style.revision;
    }
    return {avatarRoute:route};
  }
  return {avatarOptions,avatarRedraw};
}
