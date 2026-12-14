/* Source adapters preserve advisory, analysis and forecast valid times separately. */
const CycloneData = (() => {
  const relay = location.protocol === 'file:' ? 'http://127.0.0.1:8767' : '';
  const nhcService = 'https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather/MapServer';
  const hour = 3600000;
  const wrapped = x => ((x + 180) % 360 + 360) % 360 - 180;
  const near = (x, origin) => origin + wrapped(x - origin);
  const valid = pt => Array.isArray(pt) && pt.length >= 2 && pt.slice(0,2).every(Number.isFinite) && Math.abs(pt[1]) <= 90;
  const utc = t => Number.isFinite(t) ? new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC' : 'Time unavailable';
  const coords = ([x,y]) => Math.abs(y).toFixed(2)+'°'+(y<0?'S':'N')+' · '+Math.abs(wrapped(x)).toFixed(2)+'°'+(wrapped(x)<0?'W':'E');
  async function read(url, json=true) {
    const response=await fetch(url,{cache:'no-cache',signal:AbortSignal.timeout(22000)});
    if (!response.ok) throw Error('Source unavailable');
    return json ? response.json() : response.text();
  }
  const positive=value=>Number.isFinite(Number(value)) && Number(value)>0?Number(value):null;
  const endpoint = path => relay+'/observations/'+path;
  async function gdacs() {
    const original=endpoint('cyclones');
    if (relay) return read(original,false).then(parseFeed);
    // Start the original RSS route on failure or after six seconds of waiting.
    const controller=new AbortController();
    async function attempt(url){
      const response=await fetch(url,{cache:'no-cache',signal:controller.signal});
      if(!response.ok)throw Error('GDACS unavailable');
      return parseFeed(await response.text());
    }
    let startBackup;
    const backup=new Promise(resolve=>{startBackup=resolve;}).then(()=>attempt(original));
    const delay=setTimeout(startBackup,6000);
    const primary=attempt('/api/gdacs').catch(error=>{startBackup();throw error;});
    const timeout=setTimeout(()=>controller.abort(),28000);
    try{return await Promise.any([primary,backup]);}
    finally{clearTimeout(delay);clearTimeout(timeout);controller.abort();}
  }
  function parseFeed(xml) {
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    if (doc.querySelector('parsererror') || !doc.querySelector('rss > channel') ||
        (!doc.getElementsByTagNameNS('http://www.gdacs.org','eventtype').length &&
         !doc.documentElement.hasAttribute('data-cyclone-only'))) throw Error('Invalid GDACS feed');
    return [...doc.querySelectorAll('item')].flatMap(item=>{
      const field=k=>item.getElementsByTagNameNS('http://www.gdacs.org',k)[0]?.textContent.trim();
      if(field('eventtype')!=='TC') return [];
      const event=field('eventid'), episode=field('episodeid');
      const point=item.getElementsByTagNameNS('http://www.georss.org/georss','point')[0]?.textContent.trim().split(/\s+/).map(Number).reverse();
      return [{id:'gdacs-'+event,event,episode,name:field('eventname')||'Unnamed cyclone',source:'GDACS',type:'Tropical cyclone',
        issued:NaN,current:field('iscurrent')==='true',point,
        url:'https://www.gdacs.org/report.aspx?'+new URLSearchParams({eventtype:'TC',eventid:event,episodeid:episode}),
        geometry:endpoint('cyclone-geometry/'+event+'/'+episode)}];
    });
  }
  // Resolve MMDDHH against the bulletin year, including December–January tracks.
  function dateKey(key,reference) {
    if(!/^\d{8}$/.test(key)||!Number.isFinite(reference))return NaN;
    const year=new Date(reference).getUTCFullYear();
    return [year-1,year,year+1].map(y=>Date.UTC(y,+key.slice(0,2)-1,+key.slice(2,4),+key.slice(4,6),+key.slice(6,8)))
      .sort((a,b)=>Math.abs(a-reference)-Math.abs(b-reference))[0];
  }
  function gdacsTrack(collection,storm) {
    const lines=[],cones=[],points=new Map(),dates=[];
    const matches=p=>String(p?.eventid)===storm.event && String(p?.episodeid)===storm.episode;
    const center=collection.features.find(f=>f.geometry?.type==='Point' && matches(f.properties));
    if(!center)throw Error('Episode geometry mismatch');
    const analysis=Date.parse((center?.properties.todate||'').replace(/Z?$/,'Z'));
    for(const {geometry:g,properties:p} of collection.features){
      if(!matches(p))continue;
      if(p.featuretype==='PointRadii' && g?.type==='Polygon' && g.coordinates[0]?.length){
        const ring=g.coordinates[0],origin=ring[0][0],xs=ring.map(pt=>near(pt[0],origin)),ys=ring.map(pt=>pt[1]);
        dates.push({x:(Math.max(...xs)+Math.min(...xs))/2,y:(Math.max(...ys)+Math.min(...ys))/2,t:dateKey(p.key,analysis || storm.issued)});
      }
      // GDACS labels its published cone separately from its three wind footprints.
      const isCone=p.Class==='Poly_Cones' || /^uncertainty cones?$/i.test(p.polygonlabel||'') ||
        /^(forecastcone|uncertaintycone)$/i.test(p.featuretype||'');
      if(isCone && ['Polygon','MultiPolygon'].includes(g?.type))cones.push(g);
      if(g?.type==='LineString' && typeof p.forecast==='boolean' && g.coordinates.length>=2 && g.coordinates.every(valid)){
        lines.push({path:g.coordinates,forecast:p.forecast});
      }
    }
    for(const line of lines){
      for(const pt of [line.path[0],line.path.at(-1)]){
        const key=pt.join(','),existing=points.get(key);
        const time=dates.find(d=>Math.abs(wrapped(d.x-pt[0]))<0.02 && Math.abs(d.y-pt[1])<0.02)?.t;
        const onAnalysis=valid(storm.point)&&Math.abs(wrapped(pt[0]-storm.point[0]))<.005 && Math.abs(pt[1]-storm.point[1])<.005;
        const forecast=!onAnalysis && line.forecast && existing?.forecast!==false;
        points.set(key,{pt,t:time??(onAnalysis?analysis:NaN),forecast});
      }
    }
    if(!points.size && valid(storm.point))points.set('centre',{pt:storm.point,t:analysis,forecast:false});
    return {analysis,points:[...points.values()],lines,cones,coneSource:'GDACS',coneUrl:cones.length?center.properties.url?.geometry:null,summary:center?.properties.severitydata?.severitytext};
  }
  function episodeRows(html,storm,analysis){
    const doc=new DOMParser().parseFromString(html,'text/html');
    const file='/TC/'+storm.event+'/geojson_'+storm.event+'_'+storm.episode+'.geojson';
    if(![...doc.querySelectorAll('a[href]')].some(a=>a.getAttribute('href').endsWith(file)))return null;
    const clean=cell=>cell?.textContent.replace(/\s+/g,' ').trim()||'';
    const agencyCell=[...doc.querySelectorAll('td')].find(td=>/^Meteorological source$/i.test(clean(td)));
    const agency=clean(agencyCell?.nextElementSibling);
    for(const table of doc.querySelectorAll('table')){
      const rows=[...table.rows];if(!rows.length)continue;
      const headers=[...rows[0].cells].map(c=>clean(c).toLowerCase());
      const wind=headers.findIndex(h=>h.includes('winds') && h.includes('(km/h)') && h.includes('wmo/rsmc'));
      const category=headers.findIndex(h=>h.includes('category') && h.includes('wmo/rsmc'));
      const position=headers.indexOf('location (lat, lon)'),time=headers.indexOf('date (utc)');
      if(Math.min(wind,category,position,time)<0)continue;
      const points=[];
      for(const row of rows.slice(1)){
        const value=i=>clean(row.cells[i]),xy=value(position).match(/^(-?[\d.]+),\s*(-?[\d.]+)$/);
        const t=Date.parse(value(time)+' GMT');
        if(!xy || !Number.isFinite(t))continue;
        const pt=[+xy[2],+xy[1]];
        if(!valid(pt)||Math.abs(pt[0])>180)continue;
        const raw=value(wind),label=value(category);
        points.push({pt,t,forecast:t>analysis,windKmh:/^\d+(?:\.\d+)?$/.test(raw)&&+raw>0?+raw:null,
          classification:/[a-z]/i.test(label)&&!/^n\.?a\.?$/i.test(label)?label:null});
      }
      return {agency,points};
    }
    return null;
  }
  const vitalsCache=new Map();
  async function vital(storm,t){
    const name=storm.name.toUpperCase().replace(/-\d{2,4}$/,'').trim();
    if(!name || /^(UNNAMED|INVEST|NONAME)$/.test(name))return;
    const date=new Date(t).toISOString(),day=date.slice(0,10).replaceAll('-',''),hh=date.slice(11,13);
    const url='https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.'+day+'/'+hh+'/atmos/gfs.t'+hh+'z.syndata.tcvitals.tm00';
    for(const [key,entry] of vitalsCache)if(Date.now()-entry.at>300000)vitalsCache.delete(key);
    if(!vitalsCache.has(url)){
      const task=fetch(url,{signal:AbortSignal.timeout(6500),cache:'no-cache'}).then(r=>r.ok?r.text():'').catch(()=>'');
      vitalsCache.set(url,{at:Date.now(),task});
    }
    const records=await vitalsCache.get(url).task;
    // NOAA TCVITALS fixed columns. Position and pressure flags are independent.
    for(const line of records.split(/\r?\n/)){
      const agency=line.slice(0,4).trim();
      if(!['JTWC','NHC','CPHC'].includes(agency) || line.slice(9,18).trim()!==name ||
        line.slice(19,32)!==day+' '+hh+'00' || line[32]!==' ' || line[37]!==' ')continue;
      const coords=/^(\d{3})([NS]) (\d{4})([EW])$/.exec(line.slice(33,43));
      if(!coords)continue;
      const lat=Number(coords[1])*(coords[2]==='S'?-.1:.1),lon=Number(coords[3])*(coords[4]==='W'?-.1:.1);
      if(Math.abs(lat)>90 || Math.abs(lon)>180)continue;
      const pressure=Number(line.slice(52,56));
      const record={t,pt:[lon,lat],forecast:false,agency:agency+' via NOAA TCVITALS',stormId:line.slice(5,8)};
      if(line[51]===' ' && pressure>=800 && pressure<=1100){
        record.pressure=pressure;record.pressureSource=record.agency;
      }
      return record;
    }
  }
  const sameCentre=(a,b)=>b && Math.abs(a.pt[1]-b.pt[1])<=.050001 && Math.abs(wrapped(a.pt[0]-b.pt[0]))<=.050001;
  async function pressureFix(storm,track){
    const t=track.analysis;
    const fix=track.points.find(p=>!p.forecast && p.t===t);
    if(!fix || fix.pressure>0 || !Number.isFinite(t) || t%(6*hour)!==0 || !valid(fix.pt))return;
    const record=await vital(storm,t);
    if(sameCentre(fix,record) && record.pressure)return {t,pressure:record.pressure,pressureSource:record.pressureSource};
  }
  async function playbackFixes(storm,points){
    const step=6*hour,now=Date.now();
    const observed=points.filter(p=>!p.forecast && Number.isFinite(p.t));
    const anchor=observed.findLast(p=>p.t%step===0 && /^(JTWC|NHC|CPHC)\b/.test(p.agency||''));
    if(!anchor || storm.source!=='GDACS')return [];
    const match=await vital(storm,anchor.t);
    if(!sameCentre(anchor,match) || !anchor.agency.startsWith(match.agency.split(' ')[0]) || !/^\d\d[A-Z]$/.test(match.stormId))return [];
    const requests=[];
    for(let t=Math.floor(now/step)*step;t>=Math.max(now-30*hour,observed[0].t);t-=step){
      if(!observed.some(p=>p.t===t))requests.push(vital(storm,t));
    }
    return (await Promise.all(requests)).filter(p=>p && p.stormId===match.stormId && p.agency===match.agency);
  }
  function withPressure(track,fix){
    if(!fix)return track;
    return {...track,points:track.points.map(p=>p.t===fix.t && !p.forecast && !p.pressure?{...p,...fix}:p)};
  }
  async function loadEpisode(storm,onTrack){
    const key=storm.event+'/'+storm.episode;
    // The episode file includes dated fixes and official cone polygons. Do not
    // gate those on the slower geometry service or supplementary intensity table.
    const report=read(endpoint('cyclone-report/'+key),false).catch(()=>null);
    const path=endpoint('cyclone-metadata/'+storm.event+'/geojson_'+storm.event+'_'+storm.episode+'.geojson');
    async function episode(url){
      const meta=await read(url);
      const track=episodeData(storm,null,meta,null);
      return {meta,track};
    }
    let result;
    try{result=await episode(path);}catch{
      const query=new URLSearchParams({event:storm.event,episode:storm.episode});
      result=await episode(relay?path:'/api/episode?'+query).catch(()=>null);
    }
    let {meta,track}=result || {};
    if(track){
      onTrack?.(track);
      const [html,fix]=await Promise.all([report,pressureFix(storm,track).catch(()=>null).then(fix=>{
        if(fix)onTrack?.(withPressure(track,fix));
        return fix;
      })]);
      if(html)try{track=episodeData(storm,null,meta,html);}catch{/* Keep verified episode. */}
      return withPressure(track,fix);
    }
    const geometry=await read(storm.geometry);
    track=episodeData(storm,geometry,meta,await report);
    track.partial=true;
    return withPressure(track,await pressureFix(storm,track).catch(()=>null));
  }
  function episodeData(storm,geometry,meta,report){
    let data;
    if(geometry?.features){
      try{data=gdacsTrack(geometry,storm);}catch{/* Validate independent episode below. */}
    }
    const m=meta?.metadata;
    if(String(m?.eventid)!==storm.event || String(m?.episodeid)!==storm.episode || !Number.isFinite(Date.parse(m.todate+' GMT'))){
      if(data){
        const table=report && episodeRows(report,storm,data.analysis);
        for(const fix of data.points){
          const row=table?.points.find(r=>r.t===fix.t && sameCentre(fix,r));
          if(row)Object.assign(fix,{windKmh:row.windKmh,classification:row.classification,agency:table.agency || 'GDACS'});
        }
        return data;
      }
      throw Error('No verified episode');
    }
    data ||= {points:[],lines:[],cones:[]};
    if(!data.cones.length){
      data.cones=(meta.features||[]).filter(f=>f.properties?.Class==='Poly_Cones' &&
        ['Polygon','MultiPolygon'].includes(f.geometry?.type)).map(f=>f.geometry);
      if(data.cones.length){data.coneSource='GDACS';data.coneUrl=storm.url;}
    }
    data.issued=Date.parse(m.jrc_pubdate+' GMT');
    const analysis=Date.parse(m.todate+' GMT'),center=[Number(m.longitude),Number(m.latitude)];
    const official=report && episodeRows(report,storm,analysis);
    // Read intensity from individual fixes in the episode product. Its event summary
    // also contains a maximum over the whole storm, which has a different meaning.
    const track=[];
    for(const {geometry:g,properties:p} of meta.features||[]){
      const date=/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(p?.trackdate||'');
      if(g?.type!=='Point'||!valid(g.coordinates)||!date)continue;
      const t=Date.UTC(+date[3],date[2]-1,+date[1],+date[4],+date[5],+date[6]);
      const pt=g.coordinates, agency=m.source || 'GDACS';
      // Regional winds in the WMO/RSMC table may differ from GDACS standardized winds.
      // The table rounds coordinates. Require both valid time and position to match.
      const row=official?.points.find(r=>r.t===t && Math.abs(wrapped(r.pt[0]-pt[0]))<=.051 && Math.abs(r.pt[1]-pt[1])<=.051);
      const regional=row?.windKmh>0;
      const source=regional && official.agency && official.agency!=='GDACS'?official.agency:agency;
      const period=/JTWC|NHC|CPHC/i.test(source)?'1 minute':regional && /IMD|New Delhi/i.test(source)?'3 minutes':
        regional && /union|nadi|fiji|tokyo|JMA|australi|wellington/i.test(source)?'10 minutes':null;
      track.push({pt,t,forecast:t>analysis,agency:source+' via GDACS',period,
        windKmh:regional?row.windKmh:positive(p.windspeed),pressure:positive(p.pressure),
        gdacsWindKmh:positive(p.windspeed),gdacsStatus:p.stormstatus,classification:row?.classification || p.stormstatus || null});
    }
    if(track.length)data.points=track;
    else if(official?.points.length)data.points=official.points;
    data.agency=official?.agency && official.agency!=='GDACS'?official.agency:m.source;
    const current=data.points.find(p=>p.t===analysis && valid(center) &&
      Math.abs(wrapped(p.pt[0]-center[0]))<.005 && Math.abs(p.pt[1]-center[1])<.005);
    if(current && m.current_stormstatus){
      current.gdacsStatus=m.current_stormstatus;
      current.classification ||= m.current_stormstatus;
    }
    if(current && !current.windKmh && positive(m.current_windspeed)){
      current.windKmh=positive(m.current_windspeed);
      current.classification ||= m.current_stormstatus;
      current.agency=(m.source || 'Episode metadata')+' via GDACS';
      current.period=/JTWC/i.test(m.source)?'1 minute':null;
    }
    if(!data.points.length && valid(center) && positive(m.current_windspeed)){
      data.points.push({pt:center,t:analysis,forecast:false,windKmh:positive(m.current_windspeed),classification:m.current_stormstatus,agency:m.source});
    }
    if(!data.points.length)throw Error('Missing episode positions');
    if(!data.lines.length){
      const fixes=data.points.filter(p=>Number.isFinite(p.t) && valid(p.pt)).sort((a,b)=>a.t-b.t);
      const history=fixes.filter(p=>!p.forecast);
      const forecast=fixes.filter(p=>p.forecast);
      if(history.length>1)data.lines.push({forecast:false,path:history.map(p=>p.pt)});
      if(history.length && forecast.length)forecast.unshift(history.at(-1));
      if(forecast.length>1)data.lines.push({forecast:true,path:forecast.map(p=>p.pt)});
    }
    data.analysis=analysis;
    data.summary=Number(m.overall_windspeed)>0?'GDACS maximum sustained wind · '+Math.round(+m.overall_windspeed)+' km/h':null;
    return data;
  }
  // IMD publishes aout (track uncertainty) and separate aout27/34/50/64 wind radii.
  async function imd(){
    const manifest=await read(endpoint('imd-products'));
    if(!manifest.fpoint)return [];
    const archive='/dwr_img/GIS/Cyclone/archive/marine/';
    function file(kind){
      const raw=manifest[kind];
      if(typeof raw!=='string')return '';
      const url=new URL(raw,'https://dss.imd.gov.in');
      const name=url.pathname.slice(archive.length);
      if(url.origin!=='https://dss.imd.gov.in'||!url.pathname.startsWith(archive)||
        !/^[A-Za-z0-9_.-]+\.geojson$/.test(name)||!name.endsWith('_'+kind+'.geojson'))return '';
      return name;
    }
    const forecastFile=file('fpoint');
    if(!forecastFile)throw Error('Unrecognized IMD forecast product');
    const stem=forecastFile.slice(0,-'_fpoint.geojson'.length);
    async function product(kind){
      if(file(kind)!==stem+'_'+kind+'.geojson')return null;
      return read(endpoint('imd/'+file(kind)));
    }
    const [forecast,history,area]=await Promise.all([product('fpoint'),product('point').catch(()=>null),product('aout').catch(()=>null)]);
    function fixes(collection){
      return (collection?.features||[]).flatMap(f=>{
        const p=f.properties||{},pt=f.geometry?.coordinates;
        const m=String(p.Date_Time).match(/^(\d{2})\.(\d{2})\.(\d{2})\/(\d{2})(\d{2})$/);
        if(!m||f.geometry?.type!=='Point'||!valid(pt)||Math.abs(pt[0])>180)return [];
        const t=Date.UTC(2000+Number(m[3]),Number(m[2])-1,Number(m[1]),Number(m[4]),Number(m[5]));
        return [{pt,t,wind:positive(p['MSW (kt)']),agency:'IMD / RSMC New Delhi',period:'3 minutes',classification:({D:'Depression',DD:'Deep depression',CS:'Cyclonic storm',SCS:'Severe cyclonic storm',VSCS:'Very severe cyclonic storm',ESCS:'Extremely severe cyclonic storm',SUCS:'Super cyclonic storm'})[String(p.Category).toUpperCase()] || p.Category,name:p.CYCLONE_NAME,lead:p.Hour}];
      });
    }
    const future=fixes(forecast),base=future.find(p=>p.lead!=null && Number(p.lead)===0);
    if(!base)throw Error('IMD analysis time unavailable');
    const observed=fixes(history).filter(p=>p.name===base.name && p.t<base.t).sort((a,b)=>a.t-b.t);
    observed.push(base);
    const predicted=future.filter(p=>p.name===base.name && p.t>base.t).sort((a,b)=>a.t-b.t);
    const points=[...observed.map(p=>({...p,forecast:false})),...predicted.map(p=>({...p,forecast:true}))];
    const lines=[];
    for(let i=1;i<points.length;i++)lines.push({path:[points[i-1].pt,points[i].pt],forecast:points[i].forecast});
    const cones=[];
    for(const g of area?.type==='FeatureCollection'?area.features.map(f=>f.geometry):[area?.geometry||area]){
      const polygons=g?.type==='MultiPolygon'?g.coordinates:g?.type==='Polygon'?[g.coordinates]:[];
      if(polygons.length && polygons.every(poly=>poly.length && poly.every(ring=>ring.length>=4 &&
        ring.every(pt=>valid(pt)&&Math.abs(pt[0])<=180) && ring[0][0]===ring.at(-1)[0] && ring[0][1]===ring.at(-1)[1])))cones.push(g);
    }
    const name=base.name==='D'?'Depression':base.name||'Cyclonic system';
    return [{id:'imd-'+stem,source:'IMD / RSMC New Delhi',name,type:'IMD cyclone bulletin',point:base.pt,issued:NaN,current:true,
      url:'https://dss.imd.gov.in/dwr_img/GIS/marine.php',data:{analysis:base.t,points,lines,cones,
      coneSource:'IMD / RSMC New Delhi',coneUrl:cones.length?'https://dss.imd.gov.in'+archive+file('aout'):null}}];
  }
  async function surface(){
    const text=await read(endpoint('surface-lows'),false),header=text.match(/VALID\s+(\d{6})Z/);
    if(!header)throw Error('Invalid WPC analysis');
    const date=text.slice(0,header.index).match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(\d{1,2})\s+(20\d{2})/i);
    const reference=date?Date.parse(date[1]+' '+date[2]+', '+date[3]+' 12:00 UTC'):Date.now();
    const issued=dateKey(header[1]+'00',reference);
    const records=[];
    for(const [,section,body] of text.matchAll(/\b(HIGHS|LOWS)\s+([\d\s]+)/g)){
      const high=section==='HIGHS',label=high?'High':'Low';
      for(const [,pressure,y,x] of body.matchAll(/\b(\d{3,4})\s+(\d{3})(\d{4})\b/g)){
        const pt=[wrapped(-Number(x)/10),Number(y)/10];
        if(!valid(pt))continue;
        records.push({id:'wpc-'+section+'-'+issued+'-'+x+y,name:label+' \u00b7 '+coords(pt),source:'NOAA WPC',surface:true,high,
          type:'Analyzed surface '+label.toLowerCase(),issued,point:pt,url:'https://www.wpc.ncep.noaa.gov/discussions/codsus_hr',
          data:{points:[{pt,t:issued,forecast:false,pressure:+pressure}],lines:[],cones:[]}});
      }
    }
    return records;
  }
  async function nhc(){
    const {activeStorms}=await read(endpoint('nhc'));
    return activeStorms.map(s=>({id:'nhc-'+s.id,name:s.name || s.id,source:'NOAA NHC',type:s.classification || 'Advisory system',
      bin:s.binNumber,stormId:s.id,issued:Date.parse(s.lastUpdate),current:true,point:[s.longitudeNumeric,s.latitudeNumeric],
      pressure:s.pressure,wind:s.intensity,movement:s.movementSpeed,url:'https://www.nhc.noaa.gov/?'+encodeURIComponent(s.id)}));
  }
  async function nhcTrack(s){
    const catalog=await read(nhcService+'?f=json');
    const kinds=['Forecast Points','Past Points','Forecast Track','Past Track','Forecast Cone'];
    const lists=await Promise.allSettled(kinds.map(async kind=>{
      const layer=catalog.layers.find(l=>l.name.toUpperCase()===(s.bin+' '+kind).toUpperCase());
      if(!layer)throw Error('Missing layer');
      const q=new URLSearchParams({where:'1=1',outFields:'*',outSR:'4326',f:'geojson'});
      const data=await read(nhcService+'/'+layer.id+'/query?'+q);
      return data.features.filter(f=>String(f.properties.stormname).toUpperCase()===String(s.name).toUpperCase()
        && (!f.properties.stormnum || String(f.properties.stormnum).toLowerCase()===s.stormId.toLowerCase() || Number(f.properties.stormnum)===Number(s.stormId.slice(2,4))));
    }));
    const lines=[],points=[],cones=[];
    lists.forEach((result,i)=>{
      if(result.status!=='fulfilled')return;
      for(const {properties:p,geometry:g} of result.value){
        if(!g)continue;
        if(i===4 && ['Polygon','MultiPolygon'].includes(g.type))cones.push(g);
        if(i===2||i===3)for(const path of g.type==='LineString'?[g.coordinates]:g.type==='MultiLineString'?g.coordinates:[])lines.push({path,forecast:i===2});
        if(i<2 && valid(g.coordinates)){
          const raw=p.validtime||p.dtg, dt=String(raw||'');
          const compact=dt.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)?$/);
          const dayHour=dt.match(/^(\d{2})\/(\d{2})(\d{2})Z?$/);
          let t=compact?Date.UTC(+compact[1],+compact[2]-1,+compact[3],+compact[4],+(compact[5]||0)):NaN;
          if(!Number.isFinite(t) && dayHour && Number.isFinite(s.issued)){
            const ref=new Date(s.issued);
            t=[-1,0,1].map(k=>Date.UTC(ref.getUTCFullYear(),ref.getUTCMonth()+k,+dayHour[1],+dayHour[2],+dayHour[3]))
              .sort((a,b)=>Math.abs(a-s.issued)-Math.abs(b-s.issued))[0];
          }
          if(!Number.isFinite(t))t=typeof raw==='number' && raw>1e12?raw:/^\d{4}-\d{2}-\d{2}/.test(dt)?Date.parse(dt):NaN;
          points.push({pt:g.coordinates,t,forecast:i===0 && +p.tau>0,wind:p.maxwind??p.intensity,pressure:p.mslp,movement:p.tcspd,classification:(Number(p.ssnum??p.ss)>=1 && Number(p.ssnum??p.ss)<=5?'Category '+Number(p.ssnum??p.ss)+' hurricane':p.dvlbl||p.tcdvlp||p.stormtype)});
        }
      }
    });
    if(!points.some(p=>!p.forecast) && valid(s.point))points.push({pt:s.point,t:s.issued,wind:s.wind,pressure:s.pressure,movement:s.movement,classification:s.type,forecast:false});
    return {points,lines,cones,partial:lists.some(r=>r.status==='rejected')};
  }
  // Model wind is a separate point sample, never a storm intensity measurement.
  const windCache=new Map();
  async function pointWind(pt,time){
    if(!valid(pt) || !Number.isFinite(time))return null;
    const t=Math.round(time/hour)*hour,day=new Date(t).toISOString().slice(0,10);
    const key=[pt[0],pt[1],day].join('/');
    for(const [k,item] of windCache)if(Date.now()-item.at>=900000)windCache.delete(k);
    if(!windCache.has(key)){
      const params=new URLSearchParams({latitude:pt[1],longitude:wrapped(pt[0]),cell_selection:'nearest',
        hourly:'wind_speed_10m',wind_speed_unit:'kmh',timezone:'GMT',timeformat:'unixtime',start_date:day,end_date:day});
      const task=fetch('https://api.open-meteo.com/v1/forecast?'+params,{signal:AbortSignal.timeout(9000)})
        .then(r=>{if(!r.ok)throw Error('Wind data unavailable');return r.json();})
        .catch(()=>{windCache.delete(key);return null;});
      windCache.set(key,{at:Date.now(),task});
    }
    const data=await windCache.get(key).task;
    const index=data?.hourly?.time?.indexOf(t/1000);
    const speed=data?.hourly?.wind_speed_10m?.[index];
    return data?.hourly_units?.wind_speed_10m==='km/h' && Number.isFinite(speed) && speed>=0?{speed,t}:null;
  }
  return {gdacs,imd,surface,nhc,utc,coords,near,valid,hour,pointWind,playbackFixes,load:(s,onTrack)=>s.data || (s.source==='GDACS'?loadEpisode(s,onTrack):nhcTrack(s))};
})();
// Decode explicit pressure-centre reports only within the analyzed synopsis.
CycloneData.marine = async function(slug,source){
  const response=await fetch((location.protocol==='file:'?'http://127.0.0.1:8767':'')+'/observations/'+slug,{signal:AbortSignal.timeout(20000),cache:'no-cache'});
  if(!response.ok)throw Error('Bulletin unavailable');
  const text=await response.text();
  const header=text.match(/^(?:FQ|WW)\w+\s+\w+\s+(\d{2})(\d{2})(\d{2})/m);
  if(!header)throw Error('Invalid marine bulletin');
  const fetchTime=Date.parse(response.headers.get('Last-Modified'))||Date.now(),ref=new Date(fetchTime);
  function stamp(day,hh,mm){
    return [-1,0,1].map(k=>Date.UTC(ref.getUTCFullYear(),ref.getUTCMonth()+k,+day,+hh,+mm)).sort((a,b)=>Math.abs(a-fetchTime)-Math.abs(b-fetchTime))[0];
  }
  const issued=stamp(...header.slice(1)),records=[];
  const ids={'west-pacific':'wwjp27.rjtd','australia-ne':'fqau20.ammc','australia-se':'fqau22.ammc','southern-ocean':'fqps46.nzkl','south-pacific':'fqps01.nffn','south-africa':'fqza31.fapr','north-atlantic':'fqnt21.egrr'};
  const url='https://tgftp.nws.noaa.gov/data/raw/'+ids[slug].slice(0,2)+'/'+ids[slug]+'..txt';
  function append(y,ns,x,ew,pressure,t,movement,description='Analyzed surface low'){
    const pt=[+x*(ew.toUpperCase().startsWith('W')?-1:1),+y*(ns.toUpperCase().startsWith('S')?-1:1)];
    if(!CycloneData.valid(pt)||Math.abs(pt[0])>180)return;
    const high=description==='Analyzed surface high';
    records.push({id:slug+(high?'-high-':'-')+issued+'-'+pt,source,surface:true,high,name:description+' · '+CycloneData.coords(pt),type:description,issued,url,point:pt,
      data:{points:[{pt,t,forecast:false,pressure:+pressure,movement:movement?+movement:null,classification:/tropical disturbance/i.test(description)?'Tropical disturbance':null}],lines:[],cones:[]}});
  }
  const highType='Analyzed surface high';
  if(slug==='west-pacific'){
    for(const m of text.matchAll(/^HIGH\s+(\d+)\s+HPA\s+(?:AT\s+)?([\d.]+)([NS])\s+([\d.]+)([EW])([^.]*)/gim))
      append(m[2],m[3],m[4],m[5],m[1],issued,m[6].match(/\b(\d+)\s+(?:KT|KNOTS)\b/i)?.[1],highType);
    for(const m of text.matchAll(/^(?:(DEVELOPED|DEVELOPING) )?LOW\s+(\d+)\s+HPA\s+(?:AT\s+)?(\d+(?:\.\d+)?)([NS])\s+(\d+(?:\.\d+)?)([EW])([^.]*)/gim)){
      append(m[3],m[4],m[5],m[6],m[2],issued,m[7].match(/MOVING\s+[A-Z]+\s+(\d+)\s+KNOTS/i)?.[1],m[1]?m[1].toLowerCase()+' low':'Analyzed surface low');
    }
  }else if(slug.startsWith('australia-')){
    const time=text.match(/Situation at (\d\d)(\d\d)(\d\d)\s*UTC/i);
    const part=text.split(/Part 2 Situation/i)[1]?.split(/Part 3 Forecast/i)[0]||'';
    const centre=/\b(?:low|high)\s+(\d+)\s*hPa\s+near\s+([\d.]+)([NS])\s*([\d.]+)([EW])/gi;
    for(const paragraph of part.split(/\n\s*\n/)){
      const [analysis,...projections]=paragraph.split(/\.\s+Forecast\b/i),fixes=[...analysis.matchAll(centre)];
      const before=records.length;
      for(const m of fixes)append(m[2],m[3],m[4],m[5],m[1],time?stamp(...time.slice(1)):NaN,null,/^high/i.test(m[0])?highType:undefined);
      if(records.length===before)continue;
      if(fixes.length!==1 || !records.length)continue;
      const data=records.at(-1).data;
      for(const chunk of projections){
        const next=[...chunk.matchAll(centre)],until=chunk.match(/\bat\s+(\d\d)(\d\d)(\d\d)\s*UTC/i);
        if(next.length!==1 || !until || /^high/i.test(next[0][0])!==records.at(-1).high)continue;
        const m=next[0],pt=[+m[4]*(m[5].toUpperCase()==='W'?-1:1),+m[2]*(m[3].toUpperCase()==='S'?-1:1)];
        if(!CycloneData.valid(pt))continue;
        data.lines.push({path:[data.points.at(-1).pt,pt],forecast:true});
        data.points.push({pt,t:stamp(...until.slice(1)),pressure:+m[1],forecast:true});
      }
    }
  }else if(slug==='southern-ocean'){
    const time=text.match(/Situation analysis at (\d\d)(\d\d)(\d\d)UTC/i);
    const part=text.split(/Part 2 -/i)[1]?.split(/Part 3 -/i)[0]||'';
    for(const m of part.matchAll(/^(?:Low|High) \w+ (\d+)hPa near ([\d.]+)([NS]) ([\d.]+)([EW])([^\n]*)/gim))
      append(m[2],m[3],m[4],m[5],m[1],time?stamp(...time.slice(1)):NaN,m[6].match(/moving\s+[a-z-]+\s+(\d+)kt/i)?.[1],/^high/i.test(m[0])?highType:undefined);
  }else if(slug==='south-africa'){
    const time=text.match(/SYNOPTIC CHART\s+(\d\d):(\d\d)Z/i);
    const part=text.split(/SYNOPTIC CHART/i)[1]?.split(/AREA FORECAST/i)[0]||'';
    for(const m of part.matchAll(/\b(?:Low|High)\s+(\d+)\s*hPa\s+([\d.]+)([NS])\s*([\d.]+)([EW])/gim))
      append(m[2],m[3],m[4],m[5],m[1],time?stamp(header[1],time[1],time[2]):NaN,null,/^high/i.test(m[0])?highType:undefined);
  }else if(slug==='north-atlantic'){
    const part=text.split(/GENERAL SYNOPSIS/i)[1]?.split(/AREA FORECAST/i)[0]||'';
    const time=part.match(/AT (\d\d)(\d\d)(\d\d)\s*UTC/i);
    for(const m of part.matchAll(/\b(?:LOW|HIGH)\s+(\d+) (NORTH|SOUTH) (\d+) (WEST|EAST) (\d{3,4})\b/gi))
      append(m[1],m[2],m[3],m[4],m[5],time?stamp(...time.slice(1)):NaN,null,/^high/i.test(m[0])?highType:undefined);
  }else{
    const part=text.split(/PARTS 2 AND 3/i)[1]||'';
    for(const m of part.matchAll(/(?:^|\n)\s*(LOW PRESSURE[^\n]*?|TROPICAL DISTURBANCE[^\]]*?\]?)\s+CENT(?:ER|RE)\s+\[?(\d+)\s*HPA\]?\s+WAS\s+(?:ANALYSED|LOCATED)\s+NEAR\s+([\d.]+)([NS])\s+([\d.]+)([EW])\s+AT\s+(\d\d)(\d\d)(\d\d)UTC/gi))
      append(m[3],m[4],m[5],m[6],m[2],stamp(...m.slice(7,10)),null,m[1].startsWith('TROPICAL')?'Tropical disturbance':'Analyzed surface low');
  }
  return records;
};
