import { FORMATS, moduleFor, moduleEnabled, MODULES } from "./modules.js?v=2.44.2";

export const PROTOCOL_VERSION = 2;
export const DIALOGUE_TYPES = Object.freeze({ say: '角色直接说出口的话', think: '角色未说出口的想法' });
export const PROMPT_TEMPLATE_KEY = 'prompt_template';

export const ONLINE_CHAT_PROMPT = MODULES.find(module => module.id === 'chat').prompt;
const markerPattern = /^\s*@([a-z]+)(?=[:：\s|]|$)/;

export function isDialogueCandidate(text, settings) {
  const marker = markerPattern.exec(text);
  const module = marker && moduleFor(marker[1]);
  return !!module && (!settings || moduleEnabled(settings, module));
}

const labels = {
  bank:'银行', tail:'卡号尾号', currency:'币种', summary:'交易摘要',
  name:'发送者', room:'会话名', text:'正文', date:'日期', time:'时间', location:'地点',
  platform:'平台', app:'应用', title:'标题', state:'通话状态', weather:'天气', seconds:'秒数', amount:'金额', quote:'引用', target:'回复对象', handle:'账号',
  replies:'回复数', reposts:'转发数', likes:'点赞数', views:'浏览量',
  rank:'排名', badge:'标记', heat:'热度', question:'投票问题', choices:'选项与票数',
  sender:'发件人', recipient:'收件人', source:'来源',
  following:'关注数', followers:'粉丝数', works:'作品数', verified:'认证', privacy:'可见性', relation:'关注关系',
  joined:'加入时间', category:'栏目',
  medium:'通话类型', participants:'通话对象', visual:'画面描述', remark:'备注', place:'地点', distance:'距离',
};

const fieldLabels = {
  bank:{name:'户主',amount:'余额'}, txn:{name:'户主',amount:'收支金额'},
  receipt:{state:'消息回执'}, typing:{state:'输入状态'}, friend:{name:'联系人',state:'好友状态',text:'验证消息'},
  contact:{name:'联系人',location:'地区',relation:'关系',text:'签名'}, location:{text:'地址'},
  image:{participants:'出镜角色',text:'图片描述'}, forward:{text:'转发内容'}, rtc:{text:'通话字幕',time:'时间或时长'},
  profile:{name:'昵称',likes:'获赞数',text:'简介'}, account:{location:'所在地'}, profileitem:{text:'内容'},
  email:{ title:'主题' }, newscomment:{ name:'昵称', text:'评论' },
  phone:{ name:'联系人', text:'备注' }, post:{ name:'作者' },
  trend:{ text:'话题' }, letter:{ target:'收件人', name:'署名' }, note:{ name:'署名' },
  poll:{ room:'群名', name:'发起人' }, announce:{ room:'群名', name:'发布者' },
};

const callStates = new Map([
  ['来电','来电'], ['未接来电','未接来电'], ['未接','未接来电'], ['拨出','拨出'],
  ['通话中','通话中'], ['已拒接','已拒接'], ['拒接','已拒接'], ['已取消','已取消'],
  ['通话结束','通话结束'], ['已挂断','通话结束'], ['挂断','通话结束'],
]);

const states = {
  friend:['收到申请','发出申请','已通过','已拒绝','已拉黑','被拉黑','已删除','被删除'],
  receipt:['已读','未读','已送达','发送失败','被拒收','需验证'],
  typing:['正在输入','正在录音','输入中断'],
};

export const requiresWholeUnits = currency=>currency==='JPY' || currency==='KRW';

export const receiptTypes = new Set(['chat','voice','reply','sticker','image','location','forward','pay','gift','poll','announce']);

// Offsets refer to the line already formatted by the host.
export function parseDialogueLine(line, { incomplete = false } = {}) {
  const header = markerPattern.exec(line);
  const legacyPhoto = header?.[1] === 'photo';
  const type = legacyPhoto ? 'image' : header?.[1];
  if (!moduleFor(type)) return {kind:'text'};
  const invalid = reason => ({ kind: incomplete ? 'incomplete' : 'invalid', reason });
  if (line[header[0].length] !== ':') return invalid('类型后需要英文冒号，例如 @' + type + ':');
  if (/[\r\n]/.test(line)) return invalid('每条消息、台词或想法必须独占一行');
  let fields = type==='appearance' ? ['name','text'] : FORMATS[type];
  const fieldNames = fieldLabels[type] ? { ...labels, ...fieldLabels[type] } : labels;
  let cursor = header[0].length + 1;
  if (type === 'txn' && line.slice(cursor).split('|').length === 4) fields = ['name','time','summary','amount'];
  if (type === 'scene' && line.slice(cursor).split('|').length === 3) fields = ['time','location','weather'];
  if (legacyPhoto) fields = ['room','name','text'];
  else if (type === 'image') {
    const count = line.slice(cursor).split('|',4).length;
    if (count === 3) return invalid('聊天图片需要会话、发送者、出镜角色和图片描述，无人出镜填 -');
    if (count === 4) fields = ['room','name','participants','text'];
  }
  const entry = { kind:'dialogue', type };
  for (const [i, field] of fields.entries()) {
    const last = i === fields.length - 1;
    const end = last ? line.length : line.indexOf('|', cursor);
    if (end < 0) return invalid('需要 ' + fields.map(k => fieldNames[k]).join('|') + (fields.length === 3 ? ' 三个字段' : ''));
    // In legacy dialogue only, a second separator ends the emotion field.
    // Advance the offset in the original line to preserve inline Markdown.
    if (field === 'text' && (type === 'say' || type === 'think')) {
      const separator = line.indexOf('|', cursor);
      if (separator >= 0) {
        if (!line.slice(cursor, separator).trim()) return invalid('旧格式的情绪不能为空，请使用姓名|正文');
        cursor = separator + 1;
      }
    }
    const raw = line.slice(cursor, end);
    const value = raw.trim();
    if (!value) return invalid((field === 'name' && ['say','think'].includes(type) ? '角色姓名' : fieldNames[field]) + '不能为空');
    if (field === 'name' && /^(旁白|narrator)$/i.test(value)) return invalid('叙述应写成普通段落，不使用角色行');
    if (field === 'seconds' && !/^[1-9]\d{0,3}$/.test(value)) return invalid('语音秒数应为正整数');
    if (field === 'text') {
      entry.start = cursor + raw.indexOf(value);
      entry.end = entry.start + value.length;
    }
    entry[field] = value;
    cursor = end + 1;
  }
  if (states[type] && !states[type].includes(entry.state)) return invalid('未知' + fieldNames.state + '：' + entry.state);
  if (type === 'rtc') {
    if (!['视频','语音'].includes(entry.medium)) return invalid('通话类型应为语音或视频');
    const names = entry.participants.split(/[、,，]/).map(s=>s.trim());
    if (names.some(name=>!name || name === '-') || names.every(n=>/^(我|\{\{user\}\})$/i.test(n))) return invalid('通话需填写对方姓名');
    entry.participants = [...new Set(names)];
  }
  if (type === 'phone' || type === 'rtc') {
    if (!callStates.has(entry.state)) return invalid('未知通话状态：' + entry.state);
    entry.state = callStates.get(entry.state);
  }
  if (type === 'forward') {
    entry.messages = [];
    for (const part of entry.text.split('\\n')) {
      const match = /^([^:：]+)[:：](.+)$/.exec(part);
      if (!match?.[1].trim() || !match[2].trim()) return invalid('转发内容应为 姓名：消息，多条用 \\n 分开');
      entry.messages.push({name:match[1].trim(),text:match[2].trim()});
    }
  }
  if (type==='appearance') {
    if (entry.name.length>64 || entry.name==='-' || /[<>|\x00-\x1f]/.test(entry.name)
      || (/[{}]/.test(entry.name) && !/^\{\{user\}\}$/i.test(entry.name))
      || entry.text.length>600 || /[|;；<>{}@\x00-\x1f]/.test(entry.text) || !/[a-z]/i.test(entry.text)) {
      return invalid('外貌档案需填写姓名和英文标签');
    }
  }
  if (type === 'image') {
    // Missing, unknown and conflicting labels must never select a provider automatically.
    const ratings=entry.text.match(/\s+@rating[:：]/gi);
    if (ratings) {
      entry.text=entry.text.replace(/\s+@rating[:：]\s*([^\s@]*)(?=\s+@(?:frame|nai|rating)[:：]|\s*$)/gi,(_,value)=>{
        if (ratings.length===1 && /^(?:sfw|nsfw)$/i.test(value)) entry.rating=value.toLowerCase();
        return '';
      }).trimEnd();
      entry.end=entry.start+entry.text.length;
    }
    // Leave the visible caption and its formatted DOM range independent of NAI tags.
    const frame=/\s+@frame[:：]\s*(portrait|square|landscape)(?=\s+@nai[:：]|\s*$)/i.exec(entry.text);
    if (frame) {
      entry.frame=frame[1].toLowerCase();
      entry.text=entry.text.replace(frame[0],'').trimEnd();
      entry.end=entry.start+entry.text.length;
    }
    const tags=/\s+@nai[:：]\s*/i.exec(entry.text);
    if (tags) {
      const extra=entry.text.slice(tags.index+tags[0].length);
      entry.text=entry.text.slice(0,tags.index).trimEnd();
      entry.end=entry.start+entry.text.length;
      entry.naiTags=extra.split(/[;；]/).map(s=>s.trim()).filter(Boolean);
      if (!entry.naiTags.length) delete entry.naiTags;
    }
    if (!entry.text || entry.text === '-') return invalid('图片描述不能为空');
    if (entry.room === '-' || entry.name === '-') return invalid('聊天图片需要会话和发送者');
    const names = legacyPhoto || entry.participants === '-' ? [] : entry.participants.split(/[、,，]/).map(s=>s.trim());
    if (names.some(n=>!n || n === '-')) return invalid('出镜角色请用顿号分隔，无人出镜填 -');
    entry.participants = [...new Set(names)];
    if (entry.naiTags?.length>1+entry.participants.length) {
      return invalid('NAI 人物标签组数不能超过出镜人数');
    }
  }
  if (type === 'location' && entry.place === '-' && entry.text === '-') return invalid('位置需要地点或地址');
  if (['friend','contact'].includes(type) && entry.name === '-') return invalid('联系人不能为空');
  if (type === 'scene' && fields.every(field => entry[field] === '-')) return invalid('场景信息全部为空');
  if (type === 'profile' && entry.name === '-') return invalid('主页需要昵称');
  if (type === 'bank' || type === 'txn') {
    if (entry.name && (entry.name === '-' || entry.name.length > 64 || /[|<>\x00-\x1f]/.test(entry.name)
        || (/[{}]/.test(entry.name) && !/^\{\{user\}\}$/i.test(entry.name)))) return invalid('请使用有效的账户姓名');
    if (type === 'bank') {
      if (!/^(?:\d{4}|-)$/.test(entry.tail)) return invalid('账户尾号只填四位数字或 -');
      if (!/^[a-z]{3}$/i.test(entry.currency)) return invalid('币种请使用 CNY、JPY 等三字母代码');
      entry.currency = entry.currency.toUpperCase();
    }
    if (type === 'txn' && entry.summary === '-') return invalid('请填写交易摘要');
    const parts = /^([+-]?)((?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3}))(?:\.(\d{1,2}))?$/.exec(entry.amount);
    if (!parts) return invalid('金额请填写数字，最多两位小数');
    const units = Number(parts[2].replaceAll(',',''))*100 + Number((parts[3] || '').padEnd(2,'0'));
    if (type === 'txn' && (!parts[1] || !units)) return invalid('收支需标明 + 或 -，且金额不能为零');
    entry.cents = parts[1] === '-' ? -units : units;
    if (requiresWholeUnits(entry.currency) && entry.cents%100) return invalid(entry.currency+' 金额需为整数');
  }
  if (type === 'account') {
    // Some profiles give a profession in the badge field. Display it without claiming verification.
    if (!['认证','已认证','未认证','-'].includes(entry.verified)) {
      entry.identity = entry.verified;
      entry.verified = '-';
    }
    if (!['私密','公开','-'].includes(entry.privacy)) return invalid('账号可见性应为私密、公开或 -');
  }
  if (type === 'profileitem' && !['置顶','帖子','回复','媒体','喜欢'].includes(entry.category)) {
    return invalid('主页栏目应为置顶、帖子、回复、媒体或喜欢');
  }
  if (type === 'news' && entry.title === '-') return invalid('新闻标题不能为空');
  if (['sms','email','news','newscomment'].includes(type) && entry.text === '-') return invalid(fieldNames.text + '不能为空');
  if (type === 'trend') {
    if (entry.rank !== '-' && !/^[1-9]\d*$/.test(entry.rank)) return invalid('热搜排名应为正整数或 -');
    if (!['爆','热','新','↑','↓','-'].includes(entry.badge)) return invalid('热搜标记应为爆、热、新、↑、↓ 或 -');
    if (entry.text === '-') return invalid('热搜话题不能为空');
  }
  if (type === 'poll') {
    const options = [];
    let total = 0;
    for (const part of entry.choices.split(/[;；]/)) {
      const [label, votes, extra] = part.split(/[=＝]/).map(s => s.trim());
      if (!label || extra !== undefined || !votes || !/^(?:\d+|-)$/.test(votes)) {
        return invalid('投票格式为 选项甲=3；选项乙=2，票数应为非负整数或 -');
      }
      const count = votes === '-' ? null : Number(votes);
      if (count !== null) total += count;
      if (!Number.isSafeInteger(total)) return invalid('投票总数过大');
      options.push({ label, count });
    }
    if (options.length < 2) return invalid('群投票至少需要两个选项');
    entry.choices = options;
    entry.total = options.some(option => option.count === null) ? null : total;
  }
  return entry;
}

export function validatePromptTemplate(value) {
  if (typeof value !== 'string') throw new Error('注入提示词必须是文本');
  if (!value.trim()) throw new Error('注入提示词不能为空');
  return value;
}

export function buildDefaultPrompt() {
  const formats = Object.entries(DIALOGUE_TYPES).map(([type, label]) => `@${type}:姓名|${label}`).join('\n');
  return `[对话显示格式]
不改变叙事视角、人设和剧情，不替用户发言或编造心声。叙述、动作、环境写普通段落。
${formats}
每条独占一行，用半角 : 和 |，不套方括号或星号。姓名沿用文中称呼，前后一致，用户用设定名，勿照抄占位符。
示例：
她轻轻点头。
@say:林雪|先坐吧。
@think:林雪|他脸色不太好。`;
}

// “Restore defaults” saves a full copy. Upgrade only exact historical defaults.
const previousDefaults = new Set([
  `[对话显示格式]
不改变叙事视角、人设和剧情，不替用户发言或编造心声。叙述、动作、环境写普通段落。
@say:姓名|角色直接说出口的话
@think:姓名|角色未说出口的想法
每条独占一行，用半角 : 和 |，正文中的竖线写成全角「｜」，不套方括号或星号。姓名沿用文中称呼，前后一致，用户用设定名，勿照抄占位符。
示例：
她轻轻点头。
@say:林雪|先坐吧。
@think:林雪|他脸色不太好。`,
  `[对话显示格式]
不改变叙事视角、人设和剧情，不替用户发言或编造心声。叙述、动作、环境写普通段落。
@say:姓名|情绪|角色直接说出口的话
@think:姓名|情绪|角色未说出口的想法
每条独占一行，用半角 : 和 |，不套方括号或星号。姓名沿用文中称呼，前后一致，用户用设定名，勿照抄占位符。
情绪必填，简短贴切，如开心、愤怒、难过、焦虑、平静、害羞、厌恶、喜欢、惊讶、疑惑、害怕、认真、疲惫、得意，也可使用更合适的描述。
示例：
她轻轻点头。
@say:林雪|温和|先坐吧。
@think:林雪|担忧|他脸色不太好。`,
]);

export async function buildInjectionPrompt(db) {
  const saved = (await db.getAllConfig())[PROMPT_TEMPLATE_KEY];
  return saved === undefined || previousDefaults.has(saved) ? buildDefaultPrompt() : validatePromptTemplate(saved);
}
