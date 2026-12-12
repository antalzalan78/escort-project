// Shared by the private dashboard's Google refresh and the snapshot build.
export const SITE = 'https://meetmilan.nl/';
export const DIMENSIONS = ['date', 'page', 'query', 'country', 'device'];
const DAY = 86400000;
export const shiftDate = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
const localDay = (now, timeZone) => new Intl.DateTimeFormat('en-CA', {timeZone, year:'numeric', month:'2-digit', day:'2-digit'}).format(now);
export const reportWindow = endDate => ({startDate:shiftDate(endDate, -89), endDate});
const label = date => new Intl.DateTimeFormat('hu-HU', {month:'short', day:'numeric', timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z'));
const rangeLabel = (start, end) => `${label(start)} – ${label(end)}`;
const round = value => Math.round(value * 10) / 10;
function aggregate(rows) {
  const clicks = rows.reduce((sum, r) => sum + r.clicks, 0);
  const impressions = rows.reduce((sum, r) => sum + r.impressions, 0);
  return {clicks, impressions, ctr:impressions ? clicks / impressions : 0,
    averagePosition:impressions ? round(rows.reduce((sum, r) => sum + r.position * r.impressions, 0) / impressions) : null};
}
const countryNames = {nld:'Netherlands', aus:'Australia', gbr:'United Kingdom', pol:'Poland', bel:'Belgium', usa:'United States'};
const deviceNames = {MOBILE:'Mobile', DESKTOP:'Desktop', TABLET:'Tablet'};

export function validateRows(rows, dimension, window) {
  if (!Array.isArray(rows)) throw Error('A Google válasza hiányos. A korábbi adatok megmaradtak.');
  const keys = new Set();
  for (const row of rows) {
    const key = row.keys?.[0];
    if (typeof key !== 'string' || row.keys.length !== 1 || keys.has(key) ||
        !Number.isInteger(row.clicks) || row.clicks < 0 || !Number.isInteger(row.impressions) || row.impressions < 0 ||
        !Number.isFinite(row.position) || row.position < 0 || !Number.isFinite(row.ctr) || row.ctr < 0 || row.ctr > 1) {
      throw Error('A Google válaszában érvénytelen vagy ismétlődő adatsor van.');
    }
    if (dimension === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < window.startDate || key > window.endDate || shiftDate(key,0)!==key)) {
      throw Error('A Google válasza más időszakra vonatkozik.');
    }
    keys.add(key);
  }
  return rows;
}

export function refreshSnapshot(base, datasets, window, completedAt, provider = 'google') {
  if (!base?.id || !base.queries?.seo_overview || !Number.isFinite(Date.parse(completedAt))) throw Error('Érvénytelen dashboard-adatcsomag.');
  const snapshot = structuredClone(base);
  const q = snapshot.queries;
  for (const dimension of DIMENSIONS) {
    const result = datasets[dimension];
    if (!result || result.hasMore === true || (result.siteUrl && result.siteUrl !== SITE) ||
        (result.startDate && result.startDate !== window.startDate) || (result.endDate && result.endDate !== window.endDate)) {
      throw Error('Nem teljes vagy eltérő webhelyhez tartozó Search Console-adatok.');
    }
    validateRows(result.rows, dimension, window);
  }
  const daily = datasets.date.rows;
  const totals = aggregate(daily);
  // Country/device rows are disjoint property-level groups. Page/query totals need not reconcile.
  for (const dimension of ['country','device']) {
    const total = aggregate(datasets[dimension].rows);
    if (total.clicks !== totals.clicks || total.impressions !== totals.impressions) throw Error('Az adatbontások nem egyeznek az összesítéssel. Próbáld újra később.');
  }
  q.seo_overview.rows = [{...q.seo_overview.rows[0], ...totals, periodStart:window.startDate,
    periodEnd:window.endDate, snapshotDate:localDay(new Date(completedAt),'Europe/Amsterdam')}];
  const periods = [[shiftDate(window.endDate,-55),shiftDate(window.endDate,-28)], [shiftDate(window.endDate,-27),window.endDate]];
  q.period_comparison.rows = periods.map(([start,end],i) => {
    const {clicks,impressions,ctr} = aggregate(daily.filter(r => r.keys[0] >= start && r.keys[0] <= end));
    return {period:rangeLabel(start,end),periodOrder:i+1,clicks,impressions,ctr};
  });
  const months = new Map();
  for (let date=window.startDate; date<=window.endDate; date=shiftDate(date,1)) {
    const month=date.slice(0,7);
    if (!months.has(month)) months.set(month, {start:date,end:date});
    months.get(month).end=date;
  }
  q.monthly_performance.rows = [...months].map(([month,range],i) => {
    const {clicks,impressions,ctr}=aggregate(daily.filter(r => r.keys[0].startsWith(month)));
    return {period:rangeLabel(range.start,range.end),periodOrder:i+1,clicks,impressions,ctr,
      completeMonth:range.start.endsWith('-01') && shiftDate(range.end,1).endsWith('-01')};
  });
  const pages = new Map(q.page_performance.rows.map(r => [r.page,r.pageLabel]));
  for (const dimension of ['page','query','country','device']) {
    q[`${dimension}_performance`].rows = datasets[dimension].rows.map(r => {
      const key=r.keys[0];
      return {[dimension]:dimension==='country' ? countryNames[key] || key : dimension==='device' ? deviceNames[key] || key : key,
        ...(dimension==='page' ? {pageLabel:pages.get(key) || key.replace(SITE,'/')} : {}),
        clicks:r.clicks,impressions:r.impressions,ctr:r.ctr,averagePosition:r.impressions ? r.position : null};
    });
  }
  const bindings={seo_overview:'date',period_comparison:'date',monthly_performance:'date',page_performance:'page',query_performance:'query',country_performance:'country',device_performance:'device'};
  for (const [id,dimension] of Object.entries(bindings)) {
    const query=q[id];
    query.source={...query.source,
      label:`Google Search Console — Meet Milan (${provider==='google' ? 'Google API' : 'OpenSEO connector'})`,
      executedAt:datasets[dimension].completedAt || completedAt,coverage:{...window},
      links:[{label:'Google Search Console',url:'https://search.google.com/search-console'}],
      filters:[`Property: ${SITE}`, 'Search type: Web','Data state: final',`Reporting period: ${window.startDate}–${window.endDate} (Search Console Pacific Time)`],
      evidenceFlow:[{title:provider==='google' ? 'Google Search Console / searchAnalytics.query' : 'OpenSEO / get_search_console_performance',
        detail:JSON.stringify(provider==='google' ? {siteUrl:SITE,...window,dimensions:[dimension],type:'web',dataState:'final',rowLimit:25000,pagination:'startRow; until a short page; maximum 100000 rows'} : datasets[dimension].request)},
        {title:'Rolling reporting window',detail:'90 calendar days inclusive, ending on the latest returned final date. Google daily dates are Pacific Time. Requests use final data only; source availability can lag.'},
        ...(datasets.date.probe ? [{title:'Latest final date / ' + (provider==='google' ? 'searchAnalytics.query' : 'get_search_console_performance'),detail:JSON.stringify(datasets.date.probe)}] : [])]
    };
    query.source.caveats=['Small counts; interpret period changes cautiously. No-data days contribute zero clicks/impressions; average position is unavailable with zero impressions.'];
  }
  q.seo_overview.methods=[{language:'calculation',code:'clicks=sum(daily.clicks); impressions=sum(daily.impressions); ctr=clicks/impressions (0 when no impressions); averagePosition=round(sum(daily.position*daily.impressions)/impressions,1), null when no impressions. Rounded upstream daily positions may introduce rounding differences.'}];
  q.period_comparison.methods=[{language:'calculation',code:`Use inclusive windows ${JSON.stringify(periods)}; sum daily clicks and impressions separately for each; CTR=clicks/impressions (0 when no impressions).`}];
  q.monthly_performance.methods=[{language:'calculation',code:'Group daily rows by YYYY-MM within coverage; sum clicks and impressions, calculate CTR from totals. A month is complete only if the coverage includes its first and last day. Missing daily rows contribute zero counts.'}];
  q.monthly_performance.source.metricDefinitions=(q.monthly_performance.source.metricDefinitions || []).map(definition=>({...definition,definition:'Daily Search Console impressions summed by calendar month within coverage; completeMonth identifies full months. Partial months must not be compared directly to full months.'}));
  for (const dimension of ['page','query','country','device']) q[`${dimension}_performance`].methods=[{language:'calculation',code:'Map keys[0] to the named dimension; position to averagePosition; keep source clicks, impressions and CTR. Retain known page labels, map known country/device codes to readable names; keep other codes unchanged.'}];
  q.query_performance.source.caveats.push('Google omits some low-volume queries for privacy. Query rows do not represent all property traffic.');
  q.page_performance.source.caveats.push('Page-level counts use different aggregation from property totals and must not be summed to reproduce the headline.');
  q.seo_overview.source.caveats.push('Sitewide indexed-page and sitemap totals were not refreshed. Technical and link reports retain their original individual dates.');
  snapshot.generatedAt=completedAt;
  snapshot.buildStatus='complete';
  return snapshot;
}

async function fetchDimension(accessToken, window, dimension, {fetchImpl=fetch, signal}={}) {
    const rows=[];
    for (let startRow=0; startRow<100000; startRow+=25000) {
      const response=await fetchImpl(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SITE)}/searchAnalytics/query`, {
        method:'POST',headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'},
        body:JSON.stringify({...window,dimensions:[dimension],type:'web',dataState:'final',rowLimit:25000,startRow}),signal,cache:'no-store'
      });
      if (!response.ok) {
        const error=Error(response.status===401 ? 'A Google-kapcsolat lejárt. Kattints újra a frissítésre.' : response.status===403 ? 'A Google-fióknak nincs hozzáférése ehhez a Search Console-webhelyhez, vagy a Search Console API nincs engedélyezve.' : response.status===429 ? 'A Google átmenetileg korlátozza a lekéréseket. Próbáld újra később.' : 'A Google-adatlekérés nem sikerült. A korábbi adatok megmaradtak.');
        error.status=response.status; throw error;
      }
      const body=await response.json();
      if (!Array.isArray(body?.rows) && !(body?.rows===undefined && ['byProperty','byPage'].includes(body?.responseAggregationType))) throw Error('Érvénytelen Google-válasz.');
      const page=body.rows || [];
      rows.push(...page);
      if (page.length<25000) return {rows,siteUrl:SITE,...window,hasMore:false,completedAt:new Date().toISOString()};
    }
    throw Error('A lekérés túl sok sort adott vissza. A dashboard nem mutat hiányos összesítést.');
}

export async function fetchGoogleData(accessToken, window, options={}) {
  const results=await Promise.all(DIMENSIONS.map(async dimension =>
    [dimension,await fetchDimension(accessToken,window,dimension,options)]));
  return Object.fromEntries(results);
}

export async function readLatestReport(accessToken, base, options={}) {
  const today=localDay(options.now ?? new Date(),'America/Los_Angeles');
  const probe={startDate:shiftDate(today,-13),endDate:today};
  const recent=await fetchDimension(accessToken,probe,'date',options);
  const dates=validateRows(recent.rows,'date',probe).map(row=>row.keys[0]);
  const last=dates.sort().at(-1);
  if (!last || last < base.queries.seo_overview.rows[0].periodEnd) {
    throw Error('A Google nem adott vissza az eddiginél legalább olyan friss, lezárt napot. A korábbi adatok láthatók.');
  }
  const window=reportWindow(last);
  const datasets=await fetchGoogleData(accessToken,window,options);
  if (!datasets.date.rows.some(row=>row.keys?.[0]===last)) throw Error('A legutóbbi lezárt nap hiányzik az összesítésből. Próbáld újra később.');
  datasets.date.probe={siteUrl:SITE,...probe,dimensions:['date'],type:'web',dataState:'final',rowLimit:25000,startRow:0};
  return refreshSnapshot(base,datasets,window,new Date().toISOString());
}
