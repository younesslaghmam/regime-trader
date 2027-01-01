const currency = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const decimals = new Intl.NumberFormat('en-US',{maximumFractionDigits:9});
const paris = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',day:'2-digit',month:'short',year:'numeric',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'});
const esc = value => String(value ?? '—').replace(/[&<>"']/g,char=>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const num = value => (typeof value==='number'||typeof value==='string'&&value.trim()!=='') &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const usd = value => num(value)===null?'—':currency.format(num(value));
const qty = value => num(value)===null?'—':decimals.format(num(value));
const pct = value => Number.isFinite(value)?(value*100).toFixed(2)+'%':'—';
const signedMoney = value => Number.isFinite(value)?(value<0?'−':'+')+usd(Math.abs(value)):'—';
const signedPct = value => Number.isFinite(value)?(value<0?'−':'+')+pct(Math.abs(value)):'—';
const tick = text => typeof text==='string' && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null;
const tone = value => Number.isFinite(value) && value!==0 ? value>0?'up':'down':'';
const label = value => typeof value==='string' && value.trim() ?
  value.charAt(0).toUpperCase()+value.slice(1).replaceAll('_',' ') : 'Unavailable';
function time(value) {
  const stamp=tick(value);
  return stamp===null?'Unavailable':'<time datetime="'+esc(value)+'">'+esc(paris.format(stamp))+'</time>';
}
function freshness(value,now,limit) {
  const stamp=tick(value);
  if(stamp===null || stamp>now+5_000) return {text:'Unavailable',type:'warn'};
  const age=Math.max(0,now-stamp);
  return {text:age<=limit?'Recent':'Stale',type:age<=limit?'ok':'warn'};
}
module.exports={esc,num,usd,qty,pct,signedMoney,signedPct,tone,tick,time,label,freshness};
