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

export function imagePrompt({participants,description,references}) {
  return [
    ...references.map(({name},i)=>'参考图 '+(i+1)+' 对应「'+name+'」，保持其五官、脸型和核心外貌特征一致。'),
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
