const {createHash,randomUUID} = require('node:crypto');

const enabled = (env=process.env) => env.TELEGRAM_MONITORING_V11 === 'on';
const digest = value => createHash('sha256').update(value).digest('hex');

function dashboardLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol==='https:' && !url.username && !url.password && !url.search && !url.hash &&
        url.href.length<=250 && ['/', '/api/dashboard'].includes(url.pathname)) return url.href;
  } catch {}
  return null;
}

function telegramSender(env=process.env,fetcher=fetch,deadline=()=>Date.now()+4500) {
  const token=env.TELEGRAM_BOT_TOKEN, chat=env.TELEGRAM_CHAT_ID;
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token || '') || !/^-?\d+$/.test(chat || '')) return null;
  return async message => {
    try {
      const remaining=deadline()-Date.now();
      if (remaining<=0) return 'definitively_failed';
      const response=await fetcher('https://api.telegram.org/bot'+token+'/sendMessage',{
        method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(Math.min(4500,remaining)),
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:chat,text:message,link_preview_options:{is_disabled:true}})
      });
      const result=await response.json();
      if (response.ok && result.ok===true && Number.isSafeInteger(result.result?.message_id)) return 'delivered';
      if (result.ok===false && response.status>=400 && response.status<500 &&
          result.error_code===response.status) return 'definitively_failed';
    } catch {}
    return 'uncertain';
  };
}

async function deliver({rpc,account,events,send,link}) {
  if (!send) return {attempted:0};
  const footer=link ? '\n\nDashboard · '+link : '';
  const prepared=new Map();
  for (const event of events) {
    const key=digest(event.key);
    if (!prepared.has(key) && prepared.size<128)
      prepared.set(key,{...event,key,size:event.text.length+2+footer.length});
  }
  const attempt=randomUUID();
  const keys=await rpc('telegram_v11_claim',{p_account:account,p_attempt:attempt,p_events:[...prepared.values()]
    .map(({key,at,kind,brokerId,size})=>({key,at,kind,brokerId,size}))});
  if (!Array.isArray(keys) || keys.some(k=>!prepared.has(k)) || new Set(keys).size!==keys.length)
    throw Error('Invalid notification claim');
  if (!keys.length) return {attempted:0};
  const body=keys.map(key=>prepared.get(key).text).join('\n\n')+footer;
  let outcome='uncertain';
  if (body.length<=3900) {
    try { outcome=await send(body); } catch {}
  } else outcome='definitively_failed';
  if (!['delivered','definitively_failed','uncertain'].includes(outcome)) outcome='uncertain';
  await rpc('telegram_v11_finish',{p_account:account,p_attempt:attempt,p_outcome:outcome});
  return {attempted:keys.length,outcome};
}

module.exports={enabled,digest,dashboardLink,telegramSender,deliver};
