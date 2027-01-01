// Optional browser checks. Run against dashboard_preview.js with Playwright and axe-core available.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright');
const source=require.resolve(process.env.DASHBOARD_AXE_MODULE || 'axe-core/axe.min.js');
const root=process.env.DASHBOARD_PREVIEW_URL || 'http://127.0.0.1:3000/api/dashboard';
const out=process.env.DASHBOARD_SCREENSHOTS;
const presets=[[2560,1440,3],[1920,1080,3],[1440,900,3],[1280,900,3],[1024,768,2],
  [768,1024,2],[430,932,1],[390,844,1],[375,812,1],[320,760,1]];
const axeSource=fs.readFileSync(source,'utf8');

async function audit(page) {
  await page.evaluate(axeSource);
  const violations=await page.evaluate(async ()=>(await window.axe.run({runOnly:{type:'tag',
    values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations.map(v=>({
    rule:v.id,nodes:v.nodes.map(n=>n.target)
  })));
  assert.deepEqual(violations,[]);
}
async function overflow(page) {
  const size=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(size.scroll<=size.width,'Page overflows at '+size.width+': '+size.scroll);
}
async function run() {
  const browser=await chromium.launch({executablePath:process.env.DASHBOARD_CHROMIUM || undefined});
  try {
    const page=await browser.newPage({deviceScaleFactor:1});
    for(const [width,height,columns] of presets){
      await page.setViewportSize({width,height});
      await page.goto(root);
      assert.equal(await page.locator('h1').innerText(),'Portfolio overview');
      assert.ok(await page.getByText('Autonomous · Armed · Full',{exact:true}).isVisible());
      await overflow(page);
      assert.equal(await page.locator('.workspace-grid').evaluate(node=>
        getComputedStyle(node).gridTemplateColumns.split(' ').length),columns);
      const status=await page.locator('.status-list').boundingBox();
      assert.ok(status.y+status.height<height);
      await audit(page);

      if(out && [1920,390].includes(width)) {
        await page.screenshot({path:path.join(out,width===1920?'desktop.png':'mobile.png'),fullPage:true});
        if(width===390) await page.screenshot({path:path.join(out,'mobile-overview.png')});
      }
      await page.keyboard.press('Tab');
      assert.equal(await page.locator(':focus').innerText(),'Skip to dashboard');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator(':focus').getAttribute('id'),'main');
      const nav=page.getByRole('navigation',{name:'Dashboard sections'});
      await nav.getByRole('link',{name:'Performance',exact:true}).focus();
      await page.keyboard.press('Enter');
      assert.ok(page.url().endsWith('#performance'));
      const sticky=await nav.boundingBox();
      assert.ok(sticky.y<=1);
      const benchmark=page.locator('#performance-detail summary');
      await benchmark.focus();
      await page.keyboard.press('Space');
      assert.equal(await benchmark.locator('..').getAttribute('open'),'');
      assert.ok(await page.getByRole('img',{name:/Matched post-close cumulative returns/}).filter({visible:true}).isVisible());
      const research=page.locator('#research-detail summary');
      await research.click();
      const researchBox=await page.locator('#research-detail').boundingBox();
      const cardBox=await page.locator('#portfolio').boundingBox();
      if(width>=1280) assert.ok(researchBox.width>cardBox.width*1.35,'Expanded research needs full width');
      for(const summary of await page.locator('main summary').all())
        if(await summary.locator('..').getAttribute('open')===null) await summary.click();
      await overflow(page);
      await audit(page);
      if(out && width===1440) {
        for(const summary of await page.locator('main summary').all())
          if(!(await summary.textContent()).includes('Performance comparison') &&
            (await summary.locator('..').getAttribute('open'))!==null) await summary.click();
        await page.locator('#performance-detail').screenshot({path:path.join(out,'performance-expanded.png')});
        await research.click();
        await page.locator('#research-detail').screenshot({path:path.join(out,'research-expanded.png')});
        await page.locator('#risk-detail summary').click();
        await page.locator('#risk-detail').screenshot({path:path.join(out,'risk-diagnostics.png')});
      }
      console.log(width+'px: '+columns+' columns, no page overflow, keyboard and accessibility checks passed');
    }
    if(out) {
      await page.setViewportSize({width:1920,height:1080});
      await page.goto(root+'?state=normal');
      await page.screenshot({path:path.join(out,'after-comparison.png'),fullPage:true});
    }
    const variantExpectations={canary:'5.99%',neutral:'90.00%',bear:'Bear',crash:'Crash',
      gain:'+$40.20',loss:'−$10.01',sell:'SELL',halt:'Persistent halt',
      expired:'Authorization expired',sparse:'3 observations',
      'no-telegram':'Telegram V1.1 delivery',missing:'At least two valid observations',
      stale:'Broker snapshot stale',unavailable:'Broker account unavailable'};
    for(const [variant,expected] of Object.entries(variantExpectations)){
      await page.goto(root+'?state='+variant);
      if(variant==='no-telegram') await page.locator('#risk-detail summary').click();
      await overflow(page);
      assert.ok(await page.getByText(expected,{exact:false}).first().isVisible());
      await audit(page);
      console.log(variant+': state, reflow and accessibility checks passed');
    }
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
