import test from 'node:test';
import assert from 'node:assert/strict';
import {refreshSnapshot, fetchGoogleData, readLatestReport, SITE, DIMENSIONS} from '../assets/seo-data.mjs';
import {embedSnapshot,validateManifest} from '../assets/seo-embed.mjs';
const base={id:'test-dashboard',queries:Object.fromEntries(['seo_overview','period_comparison','monthly_performance','page_performance','query_performance','country_performance','device_performance','technical_health','links_health'].map(id=>[id,{rows:id==='seo_overview'?[{indexedPages:null}]:[],source:{label:'old',metricDefinitions:[]}}]))};
base.queries.technical_health.rows=[{reportDate:'2026-10-28'}];
const window={startDate:'2026-09-10',endDate:'2026-12-08'};
const row=(key,clicks=2,impressions=10,position=5)=>({keys:[key],clicks,impressions,ctr:clicks/impressions,position});
function fixture(){return Object.fromEntries(DIMENSIONS.map(d=>[d,{siteUrl:SITE,...window,rows:[row(d==='date'?'2026-12-08':d==='page'?SITE:d==='country'?'nld':d==='device'?'MOBILE':'test')]}]));}
const timestamp='2026-12-11T12:00:00Z';
test('the most recent final Google day sets all five windows, even near midnight',async()=>{
  const calls=[];
  const updated=await readLatestReport('test',base,{now:new Date('2026-12-12T03:30:00Z'),fetchImpl:async(url,params)=>{
    const request=JSON.parse(params.body);calls.push(request);
    const rows=calls.length===1?[row('2026-12-08'),row('2026-12-06')]:fixture()[request.dimensions[0]].rows;
    return {ok:true,json:async()=>({rows})};
  }});
  assert.equal(calls[0].endDate,'2026-12-11');
  assert.equal(calls.length,6);
  for(const request of calls.slice(1)){assert.equal(request.startDate,window.startDate);assert.equal(request.endDate,window.endDate);}
  assert.equal(updated.queries.seo_overview.rows[0].periodEnd,'2026-12-08');
});
test('missing latest day or missing response cannot overwrite a good snapshot',async()=>{
  for(const body of [{rows:[]},{},{rows:[row('2026-12-07')]}]){
    const saved=structuredClone(base);saved.queries.seo_overview.rows[0].periodEnd='2026-12-08';
    await assert.rejects(readLatestReport('test',saved,{now:new Date(timestamp),fetchImpl:async()=>({ok:true,json:async()=>body})}));
  }
});
test('totals, weighted position, 28-day periods and partial months',()=>{
  const data=fixture();data.date.rows=[row('2026-11-10',1,4,10),row('2026-12-08',1,6,5)];
  const updated=refreshSnapshot(base,data,window,timestamp);
  assert.equal(updated.queries.seo_overview.rows[0].averagePosition,7);
  assert.deepEqual(updated.queries.period_comparison.rows.map(r=>r.impressions),[4,6]);
  assert.deepEqual(updated.queries.monthly_performance.rows.map(r=>r.completeMonth),[false,true,true,false]);
  assert.equal(updated.queries.seo_overview.source.executedAt,timestamp);
  assert.deepEqual(updated.queries.technical_health,base.queries.technical_health);
  assert.equal(base.queries.seo_overview.source.label,'old');
  assert.equal(updated.id,base.id);
});
test('no-data is zero counts and unavailable position',()=>{
  const data=fixture();for(const d of DIMENSIONS)data[d].rows=[];
  const overview=refreshSnapshot(base,data,window,timestamp).queries.seo_overview.rows[0];
  assert.equal(overview.clicks,0);assert.equal(overview.ctr,0);assert.equal(overview.averagePosition,null);
});
test('partial, malformed and different-property results cannot replace saved data',()=>{
  for(const mutate of [d=>delete d.device,d=>d.date.hasMore=true,d=>d.date.siteUrl='https://other.example/',d=>d.date.rows.push(d.date.rows[0]),d=>d.date.rows[0].clicks=NaN,d=>d.date.rows[0].keys=['2027-01-01'],d=>d.device.rows[0].impressions=20]){
    const data=fixture();mutate(data);assert.throws(()=>refreshSnapshot(base,data,window,timestamp));
  }
});
test('page and anonymized query counts are not used as headline totals',()=>{
  const data=fixture();data.query.rows=[];data.page.rows=[row(SITE,12,100)];
  assert.equal(refreshSnapshot(base,data,window,timestamp).queries.seo_overview.rows[0].impressions,10);
});
test('Google requests are final, pinned to property, and token stays in header',async()=>{
  const requests=[];
  await fetchGoogleData('fake-test-token',window,{fetchImpl:async(url,options)=>{requests.push({url,options});return {ok:true,json:async()=>({rows:[]})};}});
  assert.equal(requests.length,5);
  for(const {url,options} of requests){assert.ok(url.includes(encodeURIComponent(SITE)));assert.ok(!url.includes('fake-test-token'));assert.equal(options.headers.Authorization,'Bearer fake-test-token');assert.equal(JSON.parse(options.body).dataState,'final');}
});
test('Google API errors reject refresh rather than becoming zero data',async()=>{
  for(const status of [401,403,429,500]) await assert.rejects(fetchGoogleData('test',window,{fetchImpl:async()=>({ok:false,status})}),error=>error.status===status);
});
test('pagination reads the next page and stops only at a short page',async()=>{
  const offsets=[];
  const result=await fetchGoogleData('test',window,{fetchImpl:async(url,options)=>{
    const body=JSON.parse(options.body);if(body.dimensions[0]!=='query')return {ok:true,json:async()=>({rows:[]})};
    offsets.push(body.startRow);return {ok:true,json:async()=>({rows:body.startRow===0?Array.from({length:25000},(_,i)=>row(String(i))):[row('last')]})};
  }});
  assert.deepEqual(offsets,[0,25000]);assert.equal(result.query.rows.length,25001);
});
test('snapshot embedding preserves literal replacement tokens and blocks script escape',()=>{
  const html='<html><head><meta name="data-app-local-snapshot" content="snapshot.json"></head><body><script type="application/json" id="data-app-reviewed-snapshot">{}</script></body></html>';
  const data={text:'$& $1 </script><script>alert(1)</script><!--'};
  const output=embedSnapshot(html,data);
  const embedded=output.match(/id="data-app-reviewed-snapshot">(.*?)<\/script>/s)[1];
  assert.deepEqual(JSON.parse(embedded),data);assert.ok(!embedded.includes('<'));
  assert.ok(!output.includes('data-app-local-snapshot'));assert.ok(output.includes('pushState'));
});
test('manifest paths cannot escape the private bucket root',()=>{
  const m={kind:'separate-data-v1',version:1,html:{path:'index.html',sha256:'a'.repeat(64)},snapshot:{path:'snapshot.a.json',sha256:'b'.repeat(64)}};
  assert.equal(validateManifest(m),m);
  for(const path of [undefined,'.','..','../other','https://evil.example/x','nested/file'])assert.throws(()=>validateManifest({...m,html:{...m.html,path}}));
});
