import { RequestError, upstreamConnectionError } from './errors.mjs';

// Both native fetch and node-fetch expose async iterables. Bound error bodies even
// when a reverse proxy sends HTML or echoes a large multipart request.
async function readFailure(response) {
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body || []) {
    length += chunk.length;
    if (length>65536) return null;
    chunks.push(chunk);
  }
  if (!length) return null;
  const text = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(text); }
  catch { return {message:text}; }
}

function failureMessage(status,data,withReference) {
  const error = data?.error ?? data?.response?.error ?? data;
  const matches = (...codes)=>codes.includes(error?.code) || codes.includes(error?.type);
  const details = error?.moderation_details ?? data?.moderation_details;
  const value = details?.moderation_stage ?? error?.moderation_stage ?? data?.moderation_stage;
  const stage = typeof value==='string' ? value.trim().toLowerCase() : '';
  // The provider uses the same generic rejection text at both stages.
  if (stage==='input') return withReference ? '输入审核未通过，提示词或参考图被拦截' : '输入审核未通过，提示词被拦截';
  if (stage==='output') return '输出审核未通过，生成的图片被拦截';
  const message = typeof error==='string' ? error : error?.message;
  if (stage || details?.categories?.length || matches('moderation_blocked','content_policy_violation','content_filter','safety_violation')
      || (typeof message==='string' && /rejected by the safety system|moderation_blocked|content_policy_violation/i.test(message))) {
    return '生图未通过安全审核，服务方未说明审核阶段';
  }
  if (matches('insufficient_quota','billing_hard_limit_reached','usage_limit_reached') || status===402) return '生图额度不足，请检查上游账户额度';
  if (matches('rate_limit_exceeded','rate_limit_error')) return '生图请求过于频繁，请稍后重试';
  if (matches('model_not_found','invalid_model')) return '生图模型不存在或当前账户无权使用';
  if (Array.isArray(error?.details) && error.details.some(item=>item?.reason==='API_KEY_INVALID')) return '生图密钥验证失败，请检查 API Key';
  if (matches('invalid_api_key') || status===401) return '生图密钥验证失败，请检查 API Key';
  if (matches('invalid_image','invalid_image_format','invalid_image_size','invalid_image_file')) return '参考图无效，请检查格式和尺寸';
  switch (status) {
    case 400: case 422: return '生图请求被拒绝（'+status+'），请检查模型和请求参数';
    case 403: return '生图服务拒绝访问，请检查账户权限（403）';
    case 404: return '找不到生图接口或模型（404）';
    case 408: case 504: return '生图服务响应超时（'+status+'）';
    case 413: return '生图请求过大，请检查参考图大小（413）';
    case 429: return '生图请求过于频繁或额度不足（429）';
    default:
      if (status>=500) return '生图服务暂时不可用（'+status+'），请稍后重试';
      return status>=400 ? '生图服务拒绝了请求（'+status+'）' : '生图服务返回了未识别的错误';
  }
}

export const sheetLayouts=['seven','four'];

const sheetOutfits={
  basic:['简洁不透的浅色圆领短袖、深色直筒长裤和平底鞋','simple casual outfit, light crew neck t-shirt, dark straight trousers, flat shoes'],
  original:['沿用头像中的原有衣装，保留领口、配色、面料和图案，合理补全头像看不到的下装与鞋子','same outfit as the portrait, matching neckline, fabric, pattern and colors'],
  dress:['按角色气质设计一套精致的连衣裙与配套鞋履，突出合适的剪裁和自然裙摆，颜色和材质与人物协调','elegant dress, flowing skirt, refined tailoring, delicate fabric, matching shoes'],
  styled:['根据人物气质、发色和瞳色设计一套有辨识度的精致穿搭和鞋履，兼顾协调配色、面料层次、剪裁和细节','fashionable coordinated outfit, refined tailoring, layered fabrics, harmonious colors, matching shoes'],
  custom:['依照补充设定中的服装要求搭配整套衣服和鞋履',''],
};

export function sheetDescription({outfit='basic',keepAccessories=false,description},format,sheetLayout) {
  if (typeof outfit!=='string' || !Object.hasOwn(sheetOutfits,outfit) || typeof keepAccessories!=='boolean') {
    throw new RequestError(400,'设定图服装或配饰选项无效');
  }
  const [clothes,tags]=sheetOutfits[outfit];
  const seven=sheetLayout==='seven';
  if (format==='novelai') {
    const views=seven
      ? 'seven views of the same character. Left 40%: four head and shoulders portraits together in a compact 2x2 grid. Top row: front, left profile. Bottom row: three-quarter view, back of head. '+
        'Right 60%: three full body standing views side by side, front, left profile, back, equal height from head to shoes. No dividing lines'
      : 'face close-up on the left, front view, side view, back view, full body, standing';
    return ['reference sheet, character turnaround, multiple views, solo',views,'simple background, white background, no text',
      tags,keepAccessories?'same hair ornaments and jewelry as in the portrait, consistent accessory details':'unadorned hair, simple styling',description].filter(Boolean).join(', ');
  }
  const accessories=keepAccessories
    ? '逐一保留头像里可见的发饰、头饰、耳饰和其他首饰。各视图和面部特写保持相同的佩戴位置、左右方向、颜色、材质和数量，没有的不要添加。'
    : '省去临时头饰和首饰。';
  const views=seven
    ? '同一人共七个视图。左侧约40%宽度集中排四张等大的头肩特写，排成2×2四宫格。上排从左到右为正面、朝左的纯侧面，下排为向左转约45度的斜侧面、背面。'+
      '每张从发顶到锁骨完整可见，两排之间略留白。右侧约60%宽度只放三张并排的全身图，从左到右依次为正面、朝左的侧面、背面，右端必须是背面全身图。'
    : '左侧约三分之一为清晰正面头肩特写，右侧依次为同一人等比例的正面、侧面、背面全身图。';
  return '按参考头像绘制一张横向'+(seven?'宽幅':' 3:2 ')+'角色设定图。'+views+'全身三视图等比例自然站立、脚底对齐，发顶到鞋底完整可见。'+
    '严格保留头像的画风、五官、年龄感、发色、瞳色和辨识特征，各视角身材和发长一致。白底、均匀光线，无文字、水印、分格线、道具或额外人物。'+
    '服装要求：'+clothes+'。各视图穿同一套衣服，面部特写的衣领与全身图一致。'+accessories+'如有冲突，以明确的补充设定为准。\n'+description;
}

export function imagePrompt({participants,description,references,sheetLayout}) {
  if (sheetLayout) return description;
  return [
    ...references.map(({name,source},i)=>'参考图 '+(i+1)+' 对应「'+name+'」，'+(source==='sheet'
      ? '图中各视角都是同一人，只画一次。参考其五官、脸型、发长、体型与身材比例，不复制多视图、排版、文字和底色。'
      : '保持其五官、脸型和核心外貌特征一致。')),
    references.length ? '服装、发型、表情、姿态及场景以本次画面描述为准，避免照搬参考图的构图和背景。多人出镜时严格区分各自的外貌特征。' : '',
    participants.length ? '出镜人物为'+participants.join('、')+'。' : '',
    description,
  ].filter(Boolean).join('\n');
}

export async function imageResponse(request,url,{headers,body,signal},withReference,decode) {
  let response;
  try { response = await request(url,{method:'POST',headers,body,signal,redirect:'error'}); }
  catch (error) { throw upstreamConnectionError(error,signal); }
  if (!response.ok) {
    const data = await readFailure(response).catch(error=>{
      if (signal?.aborted) throw upstreamConnectionError(error,signal);
      return null; // An unreadable error body still has a usable HTTP status.
    });
    throw new RequestError(502,failureMessage(response.status,data,withReference));
  }
  let data;
  try { data = decode ? await decode(response) : await response.json(); }
  catch (error) {
    if (error instanceof RequestError) throw error;
    if (error instanceof SyntaxError) throw new RequestError(502,'生图服务返回的数据不是有效的 JSON');
    throw upstreamConnectionError(error,signal);
  }
  if (data?.error || data?.response?.error) throw new RequestError(502,failureMessage(response.status,data,withReference));
  return data;
}
