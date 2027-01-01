// Isolated preview using synthetic data with no upstream calls or credentials.
const http=require('node:http');
const {writeFileSync}=require('node:fs');
const {renderDashboard}=require('../lib/dashboard_page');
const {fixture}=require('../tests/fixtures/dashboard');
const {headers}=require('../lib/paper');
const flags=new Set(['normal','missing','stale','unavailable']);
const [mode,arg]=process.argv.slice(2);
if(mode==='--export' && arg) {
  writeFileSync(arg,renderDashboard(fixture()));
} else if(mode==='--port' && /^\d+$/.test(arg || '')) {
  const server=http.createServer((req,res)=>{
    headers(res);
    const url=new URL(req.url,'http://localhost');
    if(req.method!=='GET' || !['/','/api/dashboard'].includes(url.pathname)){
      res.writeHead(req.method==='GET'?404:405).end();
      return;
    }
    const variant=url.searchParams.get('state') || 'normal';
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(renderDashboard(fixture(flags.has(variant)?variant:'normal')));
  });
  server.listen(Number(arg),'127.0.0.1',()=>console.log('Synthetic dashboard on port '+arg));
} else {
  throw Error('Use --port PORT or --export FILE');
}
