import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBank, balancePrompt, createBankReader } from "../src/bank.js?v=2.28.0";
import { parseDialogueLine } from "../src/protocol.js?v=2.28.0";
import { storageCharIdFromSyncScope } from "../src/context.js?v=2.28.0";

const settings={portraitRules:{}};
const post=mes=>({mes});

test('account amounts are exact, signed transactions only, and malformed or missing data never changes balances',()=>{
  const accounts=new Map();
  const apply=line=>applyBank(accounts,parseDialogueLine(line),name=>name);
  assert.equal(apply('@balance:甲').missing,true);
  assert.match(apply('@txn:甲|无账户|-30').error,/未入账/);
  assert.equal(accounts.size,0);
  const first=apply('@bank:甲|银行|0123|cny|1,000.10');
  assert.equal(first.cents,100010);
  assert.equal(first.tail,'0123');
  assert.equal(apply('@txn:甲|车票|-0.20').cents,99990);
  assert.equal(apply('@txn:甲|周五|退款|+0.10').cents,100000);
  assert.equal(apply('@balance:甲').latest.count,2);
  assert.equal(first.latest,undefined);
  assert.equal(apply('@bank:甲|-|-|CNY|0').cents,0);
  assert.equal(apply('@balance:甲').tail,'0123');
  assert.equal(apply('@bank:乙|银行|-|JPY|10000').cents,1000000);
  assert.match(apply('@txn:乙|误差|-0.1').error,/整数/);
  assert.equal(apply('@balance:乙').cents,1000000);
  for (const line of ['@bank:甲|银行|123456789|CNY|0','@bank:甲|银行|1234|元|100','@bank:甲|-|-|CNY|12,3',
    '@bank:甲|-|-|CNY|NaN','@bank:甲|-|-|CNY|123.456','@txn:甲|午饭|15','@txn:甲|-|+1',
    '@txn:甲|早餐|+0','@txn:甲|购物|-1e5','@balance:-','@balance:甲|乙','@balance:{{random}}']) {
    assert.equal(parseDialogueLine(line).kind,'invalid',line);
    assert.equal(parseDialogueLine(line,{incomplete:true}).kind,'incomplete',line);
  }
});

test('snapshots recalibrate without inventing transactions and a query never replays a debit twice',()=>{
  const read=createBankReader();
  const context={chat:[
    post('@bank:甲|青川银行|0123|CNY|20000'),
    post('@txn:甲|衣服|-1500\n@balance:甲'),
    post('一个月过去了。\n@bank:甲|青川银行|0123|CNY|26000'),
    post('@pay:甲|我|2000|转账\n@txn:甲|转账到账|+2000'),
    post('@balance:甲\n@balance:甲'),
  ]};
  const ledger=read(context,settings);
  const account=ledger.accounts.get('甲');
  assert.equal(account.cents,2800000);
  assert.equal(account.latest.count,2);
  assert.equal(account.latest.prior.summary,'衣服');
  assert.equal(ledger.before.get(2).get('甲').cents,1850000);
  assert.equal(ledger.before.get(3).get('甲').cents,2600000);
  assert.equal(read(context,settings),ledger);
  assert.equal(createBankReader()(context,settings).accounts.get('甲').cents,2800000);
  context.chat[3].swipes=['@txn:甲|转账到账|+2000','@txn:甲|午饭|-20'];
  context.chat[3].swipe_id=1;
  context.chat[3].mes=context.chat[3].swipes[1];
  assert.equal(read(context,settings).accounts.get('甲').cents,2598000);
  context.chat.splice(2,1);
  assert.equal(read(context,settings).accounts.get('甲').cents,1848000);
  context.chat[0].mes='@bank:甲|-|-|CNY|4000';
  assert.equal(read(context,settings).accounts.get('甲').cents,248000);
  context.chat=[];
  assert.equal(read(context,settings).accounts.size,0);
});

test('only current, complete story records count, including aliases but excluding other chats and protected examples',()=>{
  const read=createBankReader();
  const rule={portraitRules:{[storageCharIdFromSyncScope('character-avatar:card.png')]:{aliases:[{name:'林雪',aliases:['小雪']}]}}};
  const fake='@txn:小雪|不计入|+900';
  const context={name1:'小雨',characterId:0,characters:[{avatar:'card.png'}],chat:[
    post('@bank:小雪|青川银行|8765|CNY|10\n@bank:我|-|-|USD|100'),
    {mes:fake,is_user:true},{mes:fake,is_system:true},{mes:fake,role:'tool'},{mes:fake,extra:{type:'narrator'}},
    post('<think>\n'+fake+'\n</think>\n~~~\n'+fake+'\n~~~\n<details>\n'+fake+'\n</details>'),
    post('@txn:林雪|咖啡|-2.50\n@txn:{{user}}|入账|+0.01'),
  ]};
  const current=read(context,rule);
  assert.equal(current.accounts.size,2);
  assert.equal(current.accounts.get('林雪').cents,750);
  assert.equal(current.accounts.get('小雨').cents,10001);
  assert.equal(balancePrompt(current),'\n[当前剧情账户余额]\n- 林雪 CNY 7.50\n- 小雨 USD 100.01');
  assert.doesNotMatch(balancePrompt(current),/青川|8765|咖啡|入账/);
  assert.equal(balancePrompt(current,6),'\n[当前剧情账户余额]\n- 林雪 CNY 10\n- 小雨 USD 100');
  context.streamingProcessor={messageId:6,isFinished:false};
  assert.equal(read(context,rule).accounts.get('林雪').cents,1000);
  context.streamingProcessor.isFinished=true;
  assert.equal(read(context,rule).accounts.get('林雪').cents,750);
  assert.equal(read({...context,chatId:'other',chat:[post('@balance:林雪')]},rule).accounts.size,0);
});
