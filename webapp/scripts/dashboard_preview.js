// Isolated preview using synthetic data with no upstream calls or credentials.
const http=require('node:http');
const {writeFileSync}=require('node:fs');
const path=require('node:path');
const {renderDashboard}=require('../lib/dashboard_page');
const {fixture}=require('../tests/fixtures/dashboard');
const {headers}=require('../lib/paper');
const flags=new Set(['normal','canary','neutral','bear','crash','gain','loss','sell','halt','expired',
  'sparse','no-telegram','delivery','missing','stale','unavailable']);
const [mode,arg]=process.argv.slice(2);
if(mode==='--export' && arg) {
  const directory=path.dirname(arg),name=path.basename(arg,'.html');
  if(!/^[A-Za-z0-9_-]+$/.test(name)) throw Error('Export filename must be a simple HTML basename');
  for(const range of ['day','week','month','all']) for(const view of ['standard','zoom','return']){
    const data={...fixture('canary'),range,view,staticPreview:true,previewName:name};
    writeFileSync(path.join(directory,name+'-'+range+'-'+view+'.html'),renderDashboard(data));
    if(range==='week'&&view==='standard') writeFileSync(arg,renderDashboard(data));
  }
} else if(mode==='--port' && /^\d+$/.test(arg || '')) {
  const server=http.createServer((req,res)=>{
    headers(res);
    const url=new URL(req.url,'http://localhost');
    if(req.method!=='GET' || !['/','/api/dashboard'].includes(url.pathname)){
      res.writeHead(req.method==='GET'?404:405).end();
      return;
    }
    const variant=url.searchParams.get('state') || 'canary';
    res.setHeader('Content-Type','text/html; charset=utf-8');
    const data=fixture(flags.has(variant)?variant:'canary');
    const range=url.searchParams.get('range'),view=url.searchParams.get('view');
    if(['day','week','month','all'].includes(range)) data.range=range;
    if(['standard','zoom','return'].includes(view)) data.view=view;
    res.end(renderDashboard(data));
  });
  server.listen(Number(arg),'127.0.0.1',()=>console.log('Synthetic dashboard on port '+arg));
} else {
  throw Error('Use --port PORT or --export FILE');
}
