import { DEFAULT_MOOD_GROUPS, normalizeMoodConfig } from "./config.js?v=2.11.0";

import { FORMATS, moduleFor, moduleEnabled, MODULES } from "./modules.js?v=2.11.0";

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
  name:'发送者', room:'会话名', text:'正文', mood:'情绪', date:'日期', time:'时间', location:'地点',
  weather:'天气', seconds:'秒数', amount:'金额', quote:'引用', target:'回复对象', handle:'账号',
  replies:'回复数', reposts:'转发数', likes:'点赞数', views:'浏览量',
};

// Offsets refer to the line already formatted by the host.
export function parseDialogueLine(line, { incomplete = false } = {}) {
  const header = markerPattern.exec(line);
  const type = header?.[1];
  if (!moduleFor(type)) return {kind:'text'};
  const invalid = reason => ({ kind: incomplete ? 'incomplete' : 'invalid', reason });
  if (line[header[0].length] !== ':') return invalid('类型后需要英文冒号，例如 @' + type + ':');
  if (/[\r\n]/.test(line)) return invalid('每条消息、台词或想法必须独占一行');
  let fields = FORMATS[type];
  let cursor = header[0].length + 1;
  if (type === 'scene' && line.slice(cursor).split('|').length === 3) fields = ['time','location','weather'];
  const entry = { kind:'dialogue', type };
  for (const [i, field] of fields.entries()) {
    const last = i === fields.length - 1;
    const end = last ? line.length : line.indexOf('|', cursor);
    if (end < 0) return invalid('需要 ' + fields.map(k => labels[k]).join('|') + (fields.length === 3 ? ' 三个字段' : ''));
    const raw = line.slice(cursor, end);
    const value = raw.trim();
    if (!value) return invalid((field === 'name' && ['say','think'].includes(type) ? '角色姓名' : labels[field]) + '不能为空');
    if (field === 'name' && /^(旁白|narrator)$/i.test(value)) return invalid('叙述应写成普通段落，不使用角色行');
    if (field === 'seconds' && !/^[1-9]\d{0,3}$/.test(value)) return invalid('语音秒数应为正整数');
    if (field === 'text') {
      entry.start = cursor + raw.indexOf(value);
      entry.end = entry.start + value.length;
    }
    entry[field] = value;
    cursor = end + 1;
  }
  if (type === 'scene' && fields.every(field => entry[field] === '-')) return invalid('场景信息全部为空');
  return entry;
}

export function validatePromptTemplate(value) {
  if (typeof value !== 'string') throw new Error('注入提示词必须是文本');
  if (!value.trim()) throw new Error('注入提示词不能为空');
  return value;
}

export function buildDefaultPrompt() {
  const references = DEFAULT_MOOD_GROUPS.map(group => group.words[0]).join('、');
  const examples = Object.entries(DIALOGUE_TYPES).map(([type, label]) => `${label}：@${type}:姓名|情绪|正文`).join('\n');
  return `[对话显示格式]
本规则只负责展示形式，不改变叙事视角、人物设定、剧情或用户角色控制权；不要为了套格式额外编造台词和心理活动。
叙述、动作和环境直接写普通段落。
${examples}
每条独占一行，行头和前两个 | 是固定分隔符，后面全部是正文。不加外层方括号，不用星号区分类型。
台词署说话者的名字，心声署思考者的名字。用户角色用当前用户设定中的名字，未具名人物用文中称呼（如守门弟子）。同一人前后称呼一致，姓名栏只写实际称呼，勿照抄占位符。
情绪不能为空，按语境使用简短自然的描述。可参考：${references}，也可使用更合适的描述。
示例：
她放下杯子，轻轻点头。
@say:林雪|温和|先坐一会儿吧。
@think:林雪|担忧|他的脸色还是不太好。`;
}

export async function loadPromptSettings(db) {
  const config = await db.getAllConfig();
  const moodConfig = config.mood_config === undefined ? { groups: DEFAULT_MOOD_GROUPS }
    : normalizeMoodConfig(JSON.parse(config.mood_config));
  const prompt = config[PROMPT_TEMPLATE_KEY] === undefined ? buildDefaultPrompt()
    : validatePromptTemplate(config[PROMPT_TEMPLATE_KEY]);
  return { prompt, groups: moodConfig.groups };
}

export async function buildInjectionPrompt(db) {
  return (await loadPromptSettings(db)).prompt;
}
