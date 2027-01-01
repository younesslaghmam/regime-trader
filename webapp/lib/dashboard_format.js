const currency = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const decimals = new Intl.NumberFormat('en-US',{maximumFractionDigits:9});
const compactDecimals = new Intl.NumberFormat('en-US',{maximumFractionDigits:4});
const paris = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',day:'2-digit',month:'short',year:'numeric',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'});
const esc = value => String(value ?? '—').replace(/[&<>"']/g,char=>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const num = value => (typeof value==='number'||typeof value==='string'&&value.trim()!=='') &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const rounded = (value,places) => Number.isFinite(value) ?
  (Math.sign(value)*Math.round((Math.abs(value)+Number.EPSILON)*10**places)/10**places || 0) : null;
const usd = value => num(value)===null?'—':currency.format(rounded(num(value),2));
const qty = value => num(value)===null?'—':decimals.format(num(value));
const compactQty = value => num(value)===null?'—':compactDecimals.format(rounded(num(value),4));
function pct(value,signed=false) {
  if(!Number.isFinite(value)) return '—';
  const magnitude=Math.abs(value*100),places=magnitude>0 && magnitude<.01?Math.min(5,Math.max(3,Math.ceil(-Math.log10(magnitude))+1)):2;
  const shown=rounded(magnitude,places);
  return (shown===0?'':value<0?'−':signed?'+':'')+shown.toFixed(places)+'%';
}
const signedMoney = value => Number.isFinite(value)?
  (rounded(value,2)===0?'':value<0?'−':'+')+usd(Math.abs(value)):'—';
const signedSmallMoney = value => {
  if(!Number.isFinite(value)) return '—';
  const places=Math.abs(value)>0&&Math.abs(value)<.01?4:2;
  const shown=rounded(value,places);
  return (shown===0?'':shown<0?'−':'+')+'$'+Math.abs(shown).toFixed(places);
};
const signedPct = value => pct(value,true);
const signedPoints = value => Number.isFinite(value)?signedPct(value).replace('%',' pp'):'—';
const tick = text => typeof text==='string' && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null;
const tone = (value,kind='money') => {
  if(!Number.isFinite(value)) return '';
  const shown=kind==='money'?rounded(value,2):kind==='small'?rounded(value,4):
    Number(pct(value).replace(/[−%]/g,''));
  return shown===0?'':value>0?'up':'down';
};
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
function duration(until,now) {
  const end=tick(until);
  if(end===null) return 'Unavailable';
  const minutes=Math.max(0,Math.floor((end-now)/60000));
  if(minutes===0) return end<=now?'Expired':'Less than 1 minute';
  const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60;
  return [days?days+'d':'',hours?hours+'h':'',!days&&mins?mins+'m':''].filter(Boolean).join(' ');
}
module.exports={esc,num,usd,qty,compactQty,pct,signedMoney,signedSmallMoney,signedPct,signedPoints,tone,tick,time,label,freshness,duration};
