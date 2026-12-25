import { parseDialogueLine } from "./protocol.js?v=2.29.0";
import { nameKey, roleResolver, socialLines } from "./role-rules.js?v=2.29.0";

const bankMarker = /@(?:bank|txn|balance):/;
export const isBank = entry => ['bank','txn','balance'].includes(entry.type);

// Each balance is absolute. Only explicit transactions extend the immutable history.
export function applyBank(accounts, entry, resolve) {
  const name = resolve(entry.name);
  const key = nameKey(name);
  const previous = accounts.get(key);
  if (entry.type === 'balance') return previous || {name,missing:true};
  if (entry.type === 'txn' && !previous) return {error:name+' 尚无起始余额，本笔未入账'};
  const currency = entry.currency || previous.currency;
  if (['JPY','KRW'].includes(currency) && entry.cents%100) return {error:currency+' 金额需为整数'};
  const cents = entry.type === 'bank' ? entry.cents : previous.cents+entry.cents;
  if (!Number.isSafeInteger(cents) || Math.abs(cents)>99999999999999) return {error:'账户余额超出可显示范围'};
  let account;
  if (entry.type === 'bank') {
    account = {
      name,currency,cents,
      bank:entry.bank==='-' ? previous?.bank : entry.bank,
      tail:entry.tail==='-' ? previous?.tail : entry.tail,
      latest:previous?.latest,
    };
  } else {
    const latest = {currency,cents:entry.cents,summary:entry.summary,time:entry.time,
      prior:previous.latest,count:(previous.latest?.count || 0)+1};
    account = {...previous,cents,latest};
  }
  accounts.set(key,account);
  return account;
}

// Cache parsed lines, never write derived balances to the chat or settings.
export function createBankReader() {
  const parsed = new WeakMap();
  let cache;
  return (context,settings,globalFallback)=>{
    const chat = context.chat || [];
    const stream = context.streamingProcessor;
    const rows = [];
    for (let id=0;id<chat.length;id++) {
      const message = chat[id];
      if (!message || message.is_system || message.is_user || message.role==='tool' || message.extra?.type==='narrator'
          || (id===stream?.messageId && !stream.isFinished && !stream.isStopped)) continue;
      let row = parsed.get(message);
      if (!row || row.source!==message.mes) {
        const entries = [];
        if (bankMarker.test(message.mes)) {
          for (const line of socialLines(message)) {
            if (!bankMarker.test(line)) continue;
            const entry = parseDialogueLine(line);
            if (isBank(entry)) entries.push(entry);
          }
        }
        row = {source:message.mes,entries};
        parsed.set(message,row);
      }
      if (row.entries.length) rows.push({id,row});
    }
    const scope = JSON.stringify([context.getCurrentChatId?.() ?? context.chatId,context.groupId,
      context.characters?.[context.characterId]?.avatar,context.name1,globalFallback]);
    const append = cache?.scope===scope && cache.rules===settings.portraitRules && cache.rows.length<=rows.length
      && cache.rows.every(({id,row},i)=>id===rows[i].id && row===rows[i].row);
    if (append && cache.rows.length===rows.length) return cache;
    const resolve = roleResolver(context,settings,globalFallback);
    // Reuse earlier snapshots on append. An edit, removal or different swipe replays the ledger.
    const accounts = new Map(append ? cache.accounts : []);
    const before = new Map(append ? cache.before : []);
    for (const {id,row} of append ? rows.slice(cache.rows.length) : rows) {
      // Retain only the account keys this message touches, not a copy of the full ledger.
      const start = new Map();
      for (const entry of row.entries) {
        const key = nameKey(resolve(entry.name));
        if (!start.has(key)) start.set(key,accounts.get(key));
        applyBank(accounts,entry,resolve);
      }
      before.set(id,start);
    }
    cache = {scope,rules:settings.portraitRules,rows,resolve,accounts,before};
    return cache;
  };
}

export function balancePrompt(ledger,replaceId) {
  const restore = ledger.before.get(replaceId);
  const lines = [];
  for (const [key,current] of ledger.accounts) {
    const account = restore?.has(key) ? restore.get(key) : current;
    if (!account || /[\r\n{}<>|]/.test(account.name)) continue;
    lines.push('- '+account.name+' '+account.currency+' '+(account.cents/100).toFixed(account.cents%100 ? 2 : 0));
  }
  return lines.length ? '\n[当前剧情账户余额]\n'+lines.join('\n') : '';
}
