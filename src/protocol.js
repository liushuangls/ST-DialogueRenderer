import { DEFAULT_MOOD_GROUPS, normalizeMoodConfig } from "./config.js?v=2.8.0";

export const PROTOCOL_VERSION = 2;
export const DIALOGUE_TYPES = Object.freeze({ say: '角色直接说出口的话', think: '角色未说出口的想法' });
export const PROMPT_TEMPLATE_KEY = 'prompt_template';

export const ONLINE_CHAT_PROMPT = `[在线聊天格式]
仅当剧情中实际出现私聊、群聊或短信时，每条已发送的消息独占一行，格式为 @chat:会话名|发送者|消息正文
私聊用对方姓名作会话名，群聊用群名。同一会话连续书写，会话名保持一致。发送者用人物实际姓名，当前用户发出的消息可写“我”。不要代替用户发言。
聊天消息不加情绪，不重复写成台词。叙述、当面说话和心声不用此格式，不要为了展示格式新增聊天。
示例：
@chat:摄影社|林雪|周六在哪里集合？
@chat:摄影社|陈砚|老地方，图书馆门口。`;

export function isDialogueCandidate(text, { enabled = true, onlineEnabled = true } = {}) {
  const marker = /^\s*@(say|think|chat)(?=[:：\s|]|$)/.exec(text);
  return !!marker && (marker[1] === 'chat' ? onlineEnabled : enabled);
}

/** Offsets refer to the host-formatted line; Markdown affects presentation only. */
export function parseDialogueLine(line, { incomplete = false } = {}) {
  if (!isDialogueCandidate(line)) return { kind: 'text' };
  const invalid = reason => ({ kind: incomplete ? 'incomplete' : 'invalid', reason });
  const header = /^\s*@(say|think|chat):/.exec(line);
  if (!header) return invalid('类型后需要英文冒号，例如 ' + (line.trimStart().startsWith('@chat') ? '@chat:' : '@say:'));
  if (/[\r\n]/.test(line)) return invalid('每条消息、台词或想法必须独占一行');
  const online = header[1] === 'chat';
  const first = line.indexOf('|', header[0].length);
  const second = line.indexOf('|', first + 1);
  if (first < 0 || second < 0) return invalid(online ? '需要 会话名|发送者|正文 三个字段' : '需要 姓名|情绪|正文 三个字段');
  const left = line.slice(header[0].length, first).trim();
  const middle = line.slice(first + 1, second).trim();
  const name = online ? middle : left;
  const payload = line.slice(second + 1);
  const text = payload.trim();
  if (online && !left) return invalid('会话名不能为空');
  if (!name) return invalid(online ? '发送者不能为空' : '角色姓名不能为空');
  if (/^(旁白|narrator)$/i.test(name)) return invalid('叙述应写成普通段落，不使用角色行');
  if (!online && !middle) return invalid('情绪不能为空');
  if (!text) return invalid('正文不能为空');
  const start = second + 1 + payload.indexOf(text);
  const fields = online ? { room: left } : { mood: middle };
  return { kind: 'dialogue', type: header[1], name, ...fields, text, start, end: start + text.length };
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
