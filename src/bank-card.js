import { button, icon, node } from "./story-cards.js?v=2.28.1";

const colors = ['jade','ocean','plum','amber','indigo'];
const formats = new Map();

function money(cents,currency) {
  if (!formats.has(currency)) {
    const digits = ['JPY','KRW'].includes(currency) ? 0 : 2;
    formats.set(currency,new Intl.NumberFormat('zh-CN',{style:'currency',currency,currencyDisplay:'narrowSymbol',
      minimumFractionDigits:digits,maximumFractionDigits:digits}));
  }
  return formats.get(currency).format(cents/100);
}

function tone(bank) {
  let hash = 0;
  for (const c of bank) hash = (hash*31+c.codePointAt(0))>>>0;
  return colors[hash%colors.length];
}

export function bankCard(doc,account) {
  const card = node(doc,'article','bd-bank');
  card.setAttribute('aria-label',account.name+'的银行账户');
  const title = account.bank || '个人账户';
  card.dataset.tone = tone(title);
  const face = node(doc,'div','bd-bank-face');
  const header = node(doc,'div','bd-bank-top',node(doc,'span','bd-bank-mark',icon(doc,'bank')));
  const identity = node(doc,'div','bd-bank-owner',node(doc,'div','bd-bank-title',title));
  identity.append(node(doc,'div','bd-bank-name',account.name+(account.tail?'  ·  尾号 '+account.tail:'')));
  header.append(identity);
  if (account.currency) header.append(node(doc,'span','bd-bank-currency',account.currency));
  face.append(header);
  card.append(face);
  if (account.missing) {
    face.append(node(doc,'div','bd-bank-unavailable','暂无余额记录'));
    return card;
  }
  const label = node(doc,'div','bd-bank-label','可用余额');
  const eye = button(doc,'bd-bank-eye','隐藏金额',icon(doc,'eye'));
  label.append(eye);
  const amount = node(doc,'div','bd-bank-amount');
  face.append(label,amount);
  const latest = account.latest;
  const list = node(doc,'div','bd-bank-rows');
  const toggle = button(doc,'bd-bank-toggle','展开全部流水');
  let masked = false;
  let expanded = false;

  function draw() {
    amount.textContent = masked ? '••••••' : money(account.cents,account.currency);
    eye.setAttribute('aria-label',masked?'显示金额':'隐藏金额');
    eye.replaceChildren(icon(doc,masked?'hidden':'eye'));
    if (!latest) return;
    list.replaceChildren();
    let txn = latest;
    while (txn && (expanded || list.childElementCount<3)) {
      const income = txn.cents>0;
      const row = node(doc,'div','bd-bank-row');
      row.dataset.direction = income ? 'in' : 'out';
      const mark = node(doc,'span','bd-bank-arrow',icon(doc,income?'incoming':'outgoing'));
      const info = node(doc,'div','bd-bank-info',node(doc,'div','bd-bank-summary',txn.summary));
      if (txn.time && txn.time!=='-') info.append(node(doc,'div','bd-bank-time',txn.time));
      const unit = txn.currency===account.currency ? '' : txn.currency+' ';
      const value = unit+(income?'+':'−')+money(Math.abs(txn.cents),txn.currency);
      row.append(mark,info,node(doc,'span','bd-bank-value',masked?'••••':value));
      list.append(row);
      txn = txn.prior;
    }
    const action = expanded ? '收起流水' : '展开全部流水';
    toggle.replaceChildren(action,icon(doc,'chevron'));
    toggle.setAttribute('aria-label',action);
    toggle.setAttribute('aria-expanded',String(expanded));
  }
  if (latest) {
    const ledger = node(doc,'div','bd-bank-ledger');
    const heading = node(doc,'div','bd-bank-heading','近期流水');
    heading.append(node(doc,'span','bd-bank-count',latest.count+' 笔'));
    ledger.append(heading,list);
    if (latest.count>3) ledger.append(toggle);
    card.append(ledger);
  }
  eye.onclick = event=>{ event.stopPropagation(); masked=!masked; draw(); };
  toggle.onclick = event=>{ event.stopPropagation(); expanded=!expanded; draw(); };
  draw();
  return card;
}
