const {cronAuth,headers}=require('../lib/paper');
const {collect}=require('../lib/research_store');
module.exports=async function(req,res){
 headers(res);res.setHeader('Content-Type','application/json; charset=utf-8');
 if(req.method!=='GET'){res.statusCode=405;return res.end('{"ok":false}');}
 if(!cronAuth(req.headers.authorization)){res.statusCode=401;return res.end('{"ok":false}');}
 try{return res.end(JSON.stringify({ok:true,...await collect()}));}
 catch(e){const reason=String(e.message||'Research collection failed');console.error('Research observation failed: '+(reason.includes('gap')||reason.includes('Missed first')?reason:'check ledger and market data'));res.statusCode=502;return res.end('{"ok":false,"reason":"research observation failed; see logs"}');}
};
