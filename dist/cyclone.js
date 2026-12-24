(() => {
  const D=CycloneData;
  const surfaceNames=new WeakMap();
  const shortCountry=name=>name.replace(/United States(?: of America)?$/,'USA');
  function surfaceName(system){
    if(surfaceNames.has(system))return surfaceNames.get(system);
    const [lon,lat]=system.point;
    const {name,sea}=offlineLocation(lat,lon);
    let label=name;
    if(sea){
      if(/^(Atlantic|Pacific) Ocean$/.test(sea))label=(lat<0?'South ':'North ')+sea;
    }else if(!name.startsWith('Near ') && !name.endsWith(', India')){
      // Use only places in the same country and within 200 km of the centre.
      let nearest='',distance=200;
      const area=shortCountry(name);
      for(const [city,y,x,country] of worldCities){
        if(Math.abs(y-lat)>2 || !country || shortCountry(country)!==area)continue;
        const km=d3.geoDistance([lon,lat],[x,y])*6371;
        if(km<distance){nearest=city;distance=km;}
      }
      if(nearest && nearest!==name)label='Near '+nearest+', '+name;
    }
    label=shortCountry(label).replace(' · ', ', ');
    surfaceNames.set(system,label);
    return label;
  }
  function displayName(s){
    if(s?.surface && !isDisturbance(s) && s.point)return surfaceName(s);
    return s?.source==='GDACS'?s.name.replace(/-(?:26|27)$/,''):s?.name;
  }
  const fc=features=>({type:'FeatureCollection',features});
  const feature=(geometry,properties={})=>({type:'Feature',geometry,properties});
  const palette={low:'#527d91',storm:'#167e67',severe:'#b86211',major:'#a33257',unknown:'#69777d'};
  function intensity(p){
    const c=String(p.classification||'').trim().toLowerCase();
    const knots=p.wind>0?Number(p.wind):p.windKmh>0?p.windKmh/1.852:null;
    // The legend groups sustained winds at the reporting agency's original period.
    // These visual bands do not reclassify a storm on another basin's scale.
    if(knots!==null)return knots>=96?'major':knots>=64?'severe':knots>=34?'storm':'low';
    if(/super typhoon|super cyclonic|extremely severe cyclonic|very intense tropical cyclone|major hurricane|category [345]|^(sty|mh|escs|sucs)$/.test(c))return 'major';
    if(/hurricane|typhoon|very severe cyclonic|intense tropical cyclone|^tropical cyclone$|^(hu|ty|vscs)$/.test(c))return 'severe';
    if(/storm|^(ts|sts|ss|cs|scs)$/.test(c))return 'storm';
    if(/depression|disturbance|tropical low|^(td|db|sd|dd|d)$/.test(c))return 'low';
    return 'unknown';
  }
  const isDisturbance=s=>s.surface && /tropical disturbance/i.test(s.type);
  function state(s){
    if(isDisturbance(s))return Date.now()-s.issued>12*D.hour?'Stale disturbance analyses':'Analyzed disturbances';
    if((s.surface || s.source==='NOAA WPC'))return Date.now()-s.issued>12*D.hour?'Stale analyses':'Surface analyses';
    if(s.current===false)return 'Expired advisories';
    const issued=[s.data?.issued,s.issued,s.data?.analysis].find(Number.isFinite);
    const times=(s.data?.points||[]).filter(p=>p.forecast && Number.isFinite(p.t)).map(p=>p.t);
    if(times.length && Math.max(...times)<Date.now())return 'Expired advisories';
    if((!Number.isFinite(issued) || Date.now()-issued>36*D.hour) && !times.length)return 'Status unconfirmed';
    return 'Active advisories';
  }
  const phase=p=>p.forecast?'Forecast':'Analyzed';
  const indiaClock=new Intl.DateTimeFormat('en-IN',{
    timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',
    hour:'numeric',minute:'2-digit',hour12:true
  });
  const checkClock=new Intl.DateTimeFormat('en-IN',{
    timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',
    hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true
  });
  function displayTime(t){
    if(!Number.isFinite(t))return D.utc(t);
    return indiaClock.format(t).replace(/am|pm/i,part=>part.toUpperCase())+' IST · '+D.utc(t);
  }
  function categoryInfo(p){
    const numbered=/^cat(?:egory)?\.?\s*[-:]?\s*([1-5])\b/i;
    const match=numbered.exec(p?.gdacsStatus) || numbered.exec(p?.classification);
    if(match)return {label:'Category '+match[1]};
    // Compare the point wind only. Regional wind periods are not interchangeable.
    const kmh=p?.gdacsWindKmh || p?.windKmh;
    const value=kmh || Number(p?.wind);
    const limits=kmh?[119,154,178,209,252]:[64,83,96,113,137];
    const band=Number.isFinite(value)?limits.filter(min=>value>=min).length:0;
    if(!band)return {label:p?.classification || p?.gdacsStatus};
    const source=p.gdacsWindKmh?'GDACS':p.period || 'Reported wind';
    return {label:'Category '+band,comparison:source+' · '+Number(value.toFixed(1))+(kmh?' km/h':' kt')+' · Saffir–Simpson wind range only'};
  }
  function fields(p){
    const {label,comparison}=categoryInfo(p);
    const a=[...new Set([comparison?label+' wind band':label,comparison,p.classification])];
    if(p.windKmh>0)a.push('Sustained wind '+p.windKmh+' km/h');
    for(const [k,label,unit] of [['wind','Maximum sustained wind','kt'],['pressure','Central pressure','hPa'],['movement','Movement','kt']]){
      if(p[k]!=null && Number.isFinite(+p[k]) && (k==='movement'?+p[k]>=0:+p[k]>0))a.push(label+' '+p[k]+' '+unit);
    }
    return a.filter(Boolean);
  }
  function unwrap(path,origin){
    return path.map(([x,y])=>{origin=D.near(x,origin);return [origin,y];});
  }
  function coneGeometry(g,origin){
    const polys=g.type==='Polygon'?[g.coordinates]:g.coordinates;
    return {type:'MultiPolygon',coordinates:polys.map(poly=>poly.map(ring=>unwrap(ring,origin)))};
  }
  window.renderCyclone=function(container){
    const icon=(id)=>'<svg class="cy-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+({
      storm:'<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M22 8C17 2 10 4 8 7c8-4 15 5 9 11-4 5-12 4-16-2 5 5 12 4 15 1C7 21 0 12 7 5 11 1 19 2 22 8ZM15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0"/>',
      high:'<circle cx="12" cy="12" r="9"/><path d="M9 8v8m6-8v8m-6-4h6"/>',
      low:'<circle cx="12" cy="12" r="9"/><path d="M9.5 8v8H15"/>',
      refresh:'<path d="M21 4v6h-6M21 10l-3-3a8 8 0 1 0 1.75 8" stroke-width="2.2"/>',
      globe:'<circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12h20"/>',
      fit:'<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M3 3l6 6m6 6 6 6M3 21l6-6m6-6 6-6"/>',
      wind:'<path d="M2 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h9a3 3 0 1 1-3 3"/>',
      pressure:'<path d="M4 19a10 10 0 1 1 16 0H4Zm8-5 5-6M5 12h1m12 0h1m-7-7v1"/>'
    })[id]+'</svg>';
    container.innerHTML=`
      <div class="cy-toolbar">
        <fieldset data-category><legend>Category</legend>
          <div class="cy-options">
          <label><input name="cy-category" type="radio" value="storms" checked><span>${icon('storm')}Cyclones</span></label>
          <label><input name="cy-category" type="radio" value="lows"><span>${icon('low')}Surface lows</span></label>
          <label><input name="cy-category" type="radio" value="highs"><span>${icon('high')}Surface highs</span></label>
          </div>
        </fieldset>
        <label class="cy-picker" hidden><span data-pickerlabel>Cyclone advisory</span><select data-select disabled></select></label>
        <button data-refresh type="button">${icon('refresh')}Refresh data</button>
      </div>
      <p data-status role="status"></p>
      <div class="cy-layout">
        <div class="cy-cartography">
          <div class="cy-stage"><div class="cy-map" aria-label="Interactive cyclone track map"></div><svg data-fallback hidden role="img" aria-label="Geographic overview" viewBox="0 0 640 360"></svg></div>
          <div class="cy-maptools" data-maptools hidden><button type="button" data-world>${icon('globe')}World view</button><button type="button" data-reset>${icon('fit')}Fit system</button>
            <details><summary>Cyclone overlays</summary><div data-layers>
              <label><input type="checkbox" value="grid" checked>Coordinate grid</label>
              <label><input type="checkbox" value="labels" checked>Geographic and forecast labels</label>
              <label><input type="checkbox" value="position" checked>Cyclone position and name</label>
              <label><input type="checkbox" value="observed" checked>Historical trajectory</label>
              <label><input type="checkbox" value="forecast" checked>Forecast trajectory</label>
              <label><input type="checkbox" value="cone" checked>Official cone of uncertainty</label>
            </div></details>
            <label class="cy-opacity">Opacity <input type="range" data-opacity min="0" max="100" value="100"><output data-percent>100%</output></label>
          </div>
          <div data-weather hidden></div>
          <small data-mapstatus role="status"></small>
          <div class="cy-legend"><strong>Track</strong><span><i class="cy-solid"></i>Observed</span><span><i class="cy-dash"></i>Forecast</span><span><i class="cy-direction"></i>Movement</span><span><i class="cy-cone"></i>Official cone</span><span><b class="cy-swirl">🌀︎</b>Latest cyclone fix</span></div>
          <div class="cy-keys"><strong>Intensity</strong></div>
        </div>
        <aside class="cy-sidebar">
          <div class="cy-roster" hidden data-roster><h3 data-rosterheading></h3><div data-cards></div></div>
          <div class="cy-info">
          <div class="cy-title"><span data-symbol></span><h3 data-name>Loading advisories</h3><span data-state hidden></span></div>
          <p data-meta></p>
          <div data-details hidden>
          <h4>Cyclone Details</h4>
          <div data-metrics hidden>
            <div class="cy-class"> <strong data-class-label></strong><b data-class></b></div>
            <div class="cy-pair"><div>${icon('wind')}<span data-wind-label>Max sustained wind</span><b data-wind></b></div><div>${icon('pressure')}<span data-pressure-label>Min pressure</span><b data-pressure></b></div></div>
          </div>
          <dl data-facts></dl>
          <h4>Observation &amp; Forecast</h4>
          <dl data-times></dl>
          <p data-note></p>
          <div class="cy-checked"><span>Last checked</span><span data-checked></span></div>
          </div>
          </div>
        </aside>
      </div>
      <details class="cy-feeds"><summary>Source coverage and update times</summary>
        <p>Cyclone advisories and satellite imagery are checked every 5 minutes. Surface analyses are checked every 15 minutes. Observation times follow the reporting agencies.</p><ul data-feeds></ul>
      </details>`;
    const q=k=>container.querySelector('[data-'+k+']'),select=q('select');
    let selectedIndex=-1;
    const heading=container.closest('#cyclones')?.querySelector('h2');
    if(heading){
      const info=document.createElement('button');
      info.type='button';info.className='cy-help';info.textContent='i';
      info.setAttribute('aria-label','Show sources and update times');
      info.onclick=()=>{
        const feeds=container.querySelector('.cy-feeds');
        feeds.open=true;feeds.querySelector('summary').focus();feeds.scrollIntoView({block:'nearest'});
      };
      heading.querySelector('.cy-help')?.remove();heading.append(info);
    }
    let setImageryPosition,map,ready=false,systems=[],chosen,markers=[],selection=0,drawn,ordered=[],sources=new Map(),popup;
    for(const [key,label] of Object.entries({low:'Depression',storm:'Storm',severe:'Hurricane strength',major:'Major hurricane strength',unknown:'Intensity unspecified'})){
      const span=document.createElement('span'),dot=document.createElement('i');
      dot.style.background=palette[key];span.append(dot,label);container.querySelector('.cy-keys').append(span);
    }
    const C=StormCartography, visible={position:true,observed:true,grid:true,labels:true,forecast:true,cone:true};
    let latest, bounds, annotate, imageTime=null, displayedFix, trackFeatures=[];
    let supplemental=[],playbackTrack=null,cursor=null,frameMarker=null;
    // The visual cursor never changes reported fixes or extrapolates past the track.
    function positionCursor(time,fixes){
      displayedFix=time===null?latest:fixes.findLast(p=>p.t<=time);
      frameMarker=displayedFix;
      if(cursor)cursor.fix=null;
      if(!displayedFix || time===null || time<=displayedFix.t || isSurface(chosen))return;
      let start=displayedFix,next=fixes.find(p=>p.t>time);
      if(!next && visible.forecast){
        for(const point of ordered){
          if(!point.forecast || !Number.isFinite(point.t) || point.t<=start.t)continue;
          if(point.t>=time){next=point;break;}
          start=point;
        }
      }
      if(!next)return;
      const a=start.pt,b=next.pt,f=(time-start.t)/(next.t-start.t);
      const pt=[C.wrap(a[0]+f*(D.near(b[0],a[0])-a[0])),a[1]+f*(b[1]-a[1])];
      if(!cursor){
        const el=document.createElement('span');
        el.className='cy-dot';
        cursor=new maplibregl.Marker({element:el,subpixelPositioning:true}).setLngLat(pt).addTo(map);
        markers.push(cursor);
      }
      const el=cursor.getElement();
      el.classList.toggle('cy-north',pt[1]>0);
      el.style.background=next.forecast?'#d55b08':'#133a49';
      el.style.outlineColor=next.forecast?'#ffad56':'';
      el.title=(next.forecast?'Forecast track':'Observed track')+' · Playback cursor · '+displayTime(time);
      cursor.setLngLat(pt);
      frameMarker=cursor.fix={pt,t:time,forecast:next.forecast,interpolated:time!==next.t};
    }
    function publishTrack(){
      let geo=trackFeatures;
      if(supplemental.length){
        const fixes=ordered.concat(supplemental).filter(p=>!p.forecast && Number.isFinite(p.t)).sort((a,b)=>a.t-b.t);
        const path=unwrap(fixes.map(p=>p.pt),fixes[0].pt[0]);
        geo=geo.filter(f=>f.properties.kind!=='observed');
        geo.push(feature({type:'MultiLineString',coordinates:C.split(path)},{kind:'observed'}));
      }
      map.getSource('storm').setData(fc(geo));
    }
    function syncObservation(time){
      imageTime=time;
      if(!ready)return;
      if(time!==null && drawn && chosen && !isSurface(chosen) && playbackTrack!==drawn){
        const track=playbackTrack=drawn;
        D.playbackFixes(chosen,ordered).then(points=>{
          if(!ready || !points.length || track!==drawn || track!==playbackTrack)return;
          supplemental=points;
          for(const p of points){
            const el=document.createElement('button');
            el.type='button';el.className='cy-dot';el.hidden=true;
            el.classList.toggle('cy-north',p.pt[1]>0);
            el.style.background=palette.unknown;
            const title=[p.agency,D.utc(p.t),D.coords(p.pt),...fields(p)].join(' · ');
            el.title=title;el.setAttribute('aria-label',title);
            const m=new maplibregl.Marker({element:el}).setLngLat(p.pt).addTo(map);
            m.fix=p;markers.push(m);
            bounds.extend([D.near(p.pt[0],latest.pt[0]),p.pt[1]]);
            el.onclick=e=>{e.stopPropagation();popup?.remove();popup=new maplibregl.Popup({offset:10}).setLngLat(p.pt).setText(title).addTo(map);};
          }
          publishTrack();
          syncObservation(imageTime);
          if(fitted)fit();
        }).catch(()=>{/* The advisory track remains available. */});
      }
      const fixes=ordered.concat(supplemental).filter(p=>!p.forecast && Number.isFinite(p.t)).sort((a,b)=>a.t-b.t);
      positionCursor(time,fixes);
      if(chosen && drawn)observationRows(ordered[selectedIndex]);
      layoutMarkers();annotate?.();
      const note=container.querySelector('.cy-fix-time');
      if(note)note.textContent=time===null || !chosen?'':displayedFix?'Last reported position · '+displayTime(displayedFix.t)+' · '+(displayedFix.agency || chosen.source):'No timed position reported at or before this frame.';
      if(note && frameMarker!==displayedFix)note.prepend(frameMarker.forecast?
        (frameMarker.interpolated?'Interpolated forecast position · ':'Forecast position · '):'Interpolated playback cursor · ');
      const legend=container.querySelector('.cy-swirl');
      if(legend)legend.nextSibling.textContent=time===null?'Latest cyclone fix':frameMarker?.forecast?'Forecast position':'Playback position';
    }
    let fitted=false;
    function fit(){
      fitted=true;
      if(!ready || !bounds || bounds.isEmpty())return;
      const padding=Math.max(24,Math.min(66,map.getContainer().clientWidth*0.13));
      map.fitBounds(bounds,{padding,maxZoom:4.8,duration:0,bearing:0,pitch:0});
    }
    function layoutMarkers(){
      const boxes=[];
      const priority=m=>m.fix===frameMarker && m.fix?0:m.fix && m.forecast?1:m.fix?2:3;
      for(const marker of [...markers].sort((a,b)=>priority(a)-priority(b))){
        const current=marker.fix && marker.fix===frameMarker;
        if(marker===cursor && !current){marker.getElement().hidden=true;marker.getElement().classList.remove('cy-latest');continue;}
        const el=marker.getElement(),p=map.project(marker.getLngLat()),r=current?12:6;
        const box=[p.x-r,p.y-r,p.x+r,p.y+r];
        const enabled=current?visible.position:marker.forecast?visible.forecast:visible.observed;
        el.hidden=!enabled || boxes.some(b=>b[0]<box[2] && box[0]<b[2] && b[1]<box[3] && box[1]<b[3]);
        if(!el.hidden)boxes.push(box);
        if(marker.fix)el.classList.toggle('cy-latest',Boolean(current && chosen && !isSurface(chosen)));
      }
      return boxes;
    }
    function layers(){
      if(!ready)return;
      for(const id of ['grid','observed','forecast','cone'])map.setLayoutProperty(id,'visibility',visible[id]?'visible':'none');
      layoutMarkers();
      map.setLayoutProperty('cone-halo','visibility',visible.cone?'visible':'none');
      map.setLayoutProperty('cone-outline','visibility',visible.cone?'visible':'none');
      annotate?.();map.triggerRepaint();
    }
    q('layers').onchange=e=>{
      visible[e.target.value]=e.target.checked;
      if(e.target.value==='forecast' && imageTime!==null)syncObservation(imageTime);
      layers();
    };
    q('reset').onclick=fit;
    q('world').onclick=()=>{fitted=false;map.fitBounds([[-179,-60],[179,75]],{padding:12,duration:0,bearing:0,pitch:0});};
    const category=()=>q('category').querySelector(':checked').value;
    const isSurface=s=>Boolean(s.surface || s.source==='NOAA WPC') && !isDisturbance(s);
    const savedSelection={};
    function fallback(){
      const svg=q('fallback');
      svg.hidden=false;svg.removeAttribute('hidden');
      q('mapstatus').textContent='Geographic overview · Interactive rendering unavailable';
      const ns='http://www.w3.org/2000/svg';
      const element=(tag,attrs)=>{const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);svg.append(e);return e;};
      svg.replaceChildren();
      const origin=ordered[0]?.pt[0]||0;
      const pts=ordered.map(p=>[D.near(p.pt[0],origin),p.pt[1]]);
      const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
      const x=pts.length?(Math.min(...xs)+Math.max(...xs))/2:0,y=pts.length?(Math.min(...ys)+Math.max(...ys))/2:0;
      const scale=pts.length?Math.min(560/Math.max(24,Math.max(...xs)-Math.min(...xs)),280/Math.max(14,Math.max(...ys)-Math.min(...ys))):1.75;
      const projection=d3.geoEquirectangular().rotate([-x,0]).center([0,y]).scale(scale*180/Math.PI).translate([320,180]).clipExtent([[0,0],[640,360]]);
      const path=d3.geoPath(projection);
      for(const g of worldVectors.geometries){const d=path(g);if(d)element('path',{d,fill:'#f1eedc'});}
      for(const g of [worldCoast,worldBorders])element('path',{d:path(g),fill:'none',stroke:'#778e84','stroke-width':0.8,'stroke-linejoin':'round','stroke-linecap':'round'});
      element('path',{d:path(d3.geoGraticule10())||'',fill:'none',stroke:'#9bb1ae','stroke-width':0.6});
      for(const g of drawn?.cones||[])element('path',{d:path(g)||'',fill:'#8079ac',opacity:0.45});
      for(const l of drawn?.lines||[])element('path',{d:path({type:'LineString',coordinates:l.path})||'',fill:'none',stroke:l.forecast?'#d55b08':'#085ca6','stroke-width':3,'stroke-dasharray':l.forecast?'6 4':'none'});
      ordered.forEach((p,i)=>{const [cx,cy]=projection(p.pt);const circle=element('circle',{cx,cy,r:i===selectedIndex?6:4,fill:palette[intensity(p)],stroke:'white'});
        const title=document.createElementNS(ns,'title');title.textContent=phase(p)+' · '+D.utc(p.t)+' · '+D.coords(p.pt);circle.append(title);circle.onclick=()=>readout(i);});
    }
    function clear(){
      supplemental=[];playbackTrack=null;cursor=null;frameMarker=null;
      trackFeatures=[];displayedFix=null;bounds=null;latest=null;popup?.remove();markers.forEach(m=>m.remove());markers=[];
      if(ready){map.getSource('storm').setData(fc([]));annotate?.();}
    }
    function initMap(){
      const land=fc(worldVectors.geometries.map(g=>feature({type:g.type,coordinates:g.coordinates})));
      const constrained=navigator.deviceMemory<=4||navigator.hardwareConcurrency<=4;
      map=new maplibregl.Map({
        pixelRatio:Math.min(devicePixelRatio||1,constrained?1.5:2),
        maxTileCacheSize:constrained?96:256,
        container:container.querySelector('.cy-map'),center:[0,12],zoom:0.75,minZoom:0,maxZoom:9,
        renderWorldCopies:false,dragRotate:false,pitchWithRotate:false,maxPitch:0,attributionControl:false,
        style:{version:8,sources:{land:{type:'geojson',data:land},detail:{type:'geojson',data:location.protocol==="file:"?baseGeography():"storm-geography.json?v=mesh4",tolerance:0.25},
          grid:{type:'geojson',data:C.grid(30)},storm:{type:'geojson',data:fc([])}},layers:[
          {id:'ocean',type:'background',paint:{'background-color':'#d5e6eb'}},
          {id:'land',type:'fill',source:'land',maxzoom:2.5,paint:{'fill-color':'#edece3'}},
          {id:'detailed-land',type:'fill',source:'detail',minzoom:2.5,filter:['==','kind','land'],paint:{'fill-color':'#edece3'}},
          {id:'shore-halo',type:'line',source:'detail',layout:{'line-join':'round','line-cap':'round'},filter:['==','kind','land'],paint:{'line-color':'#ffffff','line-opacity':.85,'line-width':['interpolate',['linear'],['zoom'],0,1.5,6,3.4]}},
          {id:'shoreline',type:'line',source:'detail',layout:{'line-join':'round','line-cap':'round'},filter:['==','kind','land'],paint:{'line-color':'#254453','line-width':['interpolate',['linear'],['zoom'],0,.7,6,1.5]}},
          {id:'border-halo',type:'line',source:'detail',layout:{'line-join':'round','line-cap':'round'},filter:['==','kind','border'],paint:{'line-color':'#ffffff','line-opacity':.85,'line-width':['interpolate',['linear'],['zoom'],0,1.2,6,2.8]}},
          {id:'boundaries',type:'line',source:'detail',layout:{'line-join':'round','line-cap':'round'},filter:['==','kind','border'],paint:{'line-color':'#374955','line-width':['interpolate',['linear'],['zoom'],0,.6,6,1.3]}},
          {id:'ut-halo',type:'line',source:'detail',layout:{'line-join':'round','line-cap':'round'},minzoom:4,filter:['==','kind','territory'],paint:{'line-color':'#fff','line-opacity':.8,'line-width':2.2}},
          {id:'ut-divider',type:'line',source:'detail',layout:{'line-join':'round','line-cap':'round'},minzoom:4,filter:['==','kind','territory'],paint:{'line-color':'#374955','line-width':1}},
          {id:'grid',type:'line',source:'grid',paint:{'line-color':'#74999e','line-width':0.6,'line-opacity':0.48}},
          {id:'cone',type:'fill',source:'storm',filter:['==','kind','cone'],paint:{'fill-color':'#aa55df','fill-opacity':0.36,'fill-outline-color':'#5d578a'}},
          {id:'cone-halo',type:'line',source:'storm',filter:['==','kind','cone'],paint:{'line-color':'#ffffff','line-width':5,'line-opacity':.9}},
          {id:'cone-outline',type:'line',source:'storm',filter:['==','kind','cone'],paint:{'line-color':'#662482','line-width':2.5}},
          {id:'observed',type:'line',source:'storm',filter:['==','kind','observed'],paint:{'line-color':'#085ca6','line-width':3}},
          {id:'forecast',type:'line',source:'storm',filter:['==','kind','forecast'],paint:{'line-color':'#d55b08','line-width':3,'line-dasharray':[2,1.6]}}
        ]}});
      // A local file cannot fetch GeoJSON. Keep coastlines and country borders
      // at every zoom even when the high-resolution source is unavailable.
      function baseGeography(){
        return fc([...land.features.map(f=>({...f,properties:{kind:"land"}})),
          {type:"Feature",geometry:worldBorders,properties:{kind:"border"}}]);
      }
      let usingBase=location.protocol==="file:";
      map.on("error",event=>{
        if(event.sourceId==="detail"&&!usingBase){
          usingBase=true;
          map.getSource("detail")?.setData(baseGeography());
        }
      });
      map.touchZoomRotate.disableRotation();map.keyboard.disableRotation();
      map.addControl(new maplibregl.NavigationControl({showCompass:true,visualizePitch:false}));
      map.addControl(new maplibregl.FullscreenControl());
      map.addControl(new maplibregl.ScaleControl({unit:'metric'}),'bottom-left');
      map.addControl(new maplibregl.AttributionControl({compact:true,customAttribution:'Natural Earth'}));
      map.on('movestart',e=>{if(e.originalEvent)fitted=false;});
      new ResizeObserver(()=>{if(container.clientWidth){map.resize();if(fitted)fit();}}).observe(container.querySelector('.cy-map'));
      map.on('webglcontextlost',()=>{ready=false;fallback();});
      map.on('webglcontextrestored',()=>{q('fallback').setAttribute('hidden','');q('mapstatus').textContent='';ready=true;paint();});
      map.on('error',()=>{if(!ready)fallback();});
      // The style can accept layers before the detailed coastline finishes tiling.
      map.once('style.load',()=>{
        q('fallback').setAttribute('hidden','');q('mapstatus').textContent='';
        map.resize();
        ready=true;
        q('maptools').hidden=false;
        setImageryPosition=StormWeather.mount(map,q('weather'),chosen && !isSurface(chosen)?(latest?.pt || chosen.point):null,syncObservation);
        setImageryPosition.opacity(+q('opacity').value/100);
        annotate=C.annotations(map,()=>({markerBoxes:layoutMarkers(),points:visible.forecast?ordered:[],name:visible.position && frameMarker?displayName(chosen):null,latest:frameMarker || latest,analysis:latest,labels:visible.labels,
          graticule:visible.grid,storm:chosen && !isSurface(chosen)}));
        map.on('zoom',()=>map.getContainer().style.setProperty('--fix-size',Math.max(8,Math.min(12,7+map.getZoom()))+'px'));
        if(drawn)paint();
      });
    }
    try{initMap();}catch{fallback();}
    function detailRow(list,label,value){
      const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=label;
      if(value!=null)dd.textContent=value;
      list.append(dt,dd);
      return dd;
    }
    function timestamp(cell,t,missing='Time unavailable'){
      if(!Number.isFinite(t)){cell.textContent=missing;return;}
      const local=document.createElement('time'),utc=document.createElement('small');
      local.dateTime=new Date(t).toISOString();
      const checked=cell.hasAttribute('data-checked');
      local.textContent=(checked?checkClock:indiaClock).format(t).replace(/am|pm/i,part=>part.toUpperCase())+' IST';
      utc.textContent=checked?local.dateTime.slice(0,19).replace('T',' ')+' UTC':D.utc(t);
      cell.replaceChildren(local,utc);
    }
    function observationRows(p){
      const list=q('times');
      list.replaceChildren();
      const row=(label,value)=>detailRow(list,label,value);
      const analyzed=latest || ordered.findLast(f=>!f.forecast && Number.isFinite(f.t));
      const mapped=ready?displayedFix:analyzed;
      // Combine roles for the same fix. Keep separate reporting and validity clocks.
      const sameFix=(a,b)=>a===b || (a && b && Number.isFinite(a.t) && a.t===b.t &&
        a.pt[0]===b.pt[0] && a.pt[1]===b.pt[1]);
      if(p && !p.forecast)timestamp(row(isSurface(chosen)?'Analysis time':'Cyclone observation'),p.t);
      if(analyzed && !sameFix(analyzed,p)){
        const cell=row('Latest analysis');
        timestamp(cell,analyzed.t);
        cell.prepend(D.coords(analyzed.pt));
      }
      if(frameMarker && frameMarker!==mapped && ready){
        const label=frameMarker.forecast?'Forecast cursor':'Playback cursor';
        const cell=row(frameMarker.interpolated?label+' (interpolated)':label);
        timestamp(cell,frameMarker.t);
        cell.prepend(D.coords(frameMarker.pt));
      }else if(mapped){
        const separate=!sameFix(mapped,p) && !sameFix(mapped,analyzed);
        if(separate){
          const cell=row('Mapped position');
          timestamp(cell,mapped.t);
          cell.prepend(D.coords(mapped.pt));
        }
      }else if(imageTime!==null)row('Mapped position','No report for this frame');
      const issued=row(isSurface(chosen)?'Bulletin issued':'Advisory issued');
      timestamp(issued,chosen.source==='GDACS'?drawn.issued:chosen.source==='NOAA WPC'?NaN:chosen.issued,'Issue time unavailable');
      issued.title=chosen.source==='GDACS'?'GDACS publication time for this episode (jrc_pubdate)':'Time supplied by '+chosen.source;
      const forecasts=ordered.filter(f=>f.forecast && Number.isFinite(f.t));
      const next=forecasts.find(f=>f.t>Date.now());
      const valid=p?.forecast?p:next || forecasts.at(-1);
      const label=p?.forecast?'Selected forecast':next?'Next forecast':'Final forecast';
      timestamp(row(valid?label:'Forecast valid time'),valid?.t,valid?'Time unavailable':'No forecast time supplied');
    }
    function readout(index){
      selectedIndex=index;
      const p=ordered[index];
      const facts=q('facts');facts.replaceChildren();
      q('times').replaceChildren();
      q('metrics').hidden=!p;
      if(chosen && drawn)observationRows(p);
      if(!p){
        if(chosen && drawn)detailRow(facts,'Position','No published positions');
        return;
      }

      const wind=p.wind>0?p.wind+' kt':p.windKmh>0?Number(p.windKmh.toFixed(1))+' km/h':null;
      const {label,comparison}=categoryInfo(p);
      const category=String(label||'').trim();
      q('class-label').textContent=isSurface(chosen)?'System type':comparison?(p.forecast?'Forecast wind band':'Wind band'):p.forecast?'Forecast category':'Cyclone category';
      q('class').textContent=category || (isSurface(chosen)?chosen.type:'Not reported');
      q('wind-label').textContent=wind?'Max sustained wind':'10 m model wind';
      q('wind').textContent=wind || '…';
      q('pressure-label').textContent=isSurface(chosen)?'Central pressure':'Min pressure';
      q('pressure').textContent=p.pressure>0?p.pressure+' hPa':'N/A';
      q('pressure').title=p.pressureSource || (p.pressure>0?chosen.source:'No central pressure reported for this position');
      const factsList=[['Position',phase(p)],
        ['Classification',p.classification!==category?p.classification:null],
        ['Wind comparison',comparison],
        ['Coordinates',D.coords(p.pt)],
        ['Pressure source',p.pressureSource],
        ['Source',p.agency || (chosen.source==='GDACS' && drawn.agency?drawn.agency+' via GDACS':chosen.source)],

        ['Wind averaging period',wind && (p.period || (chosen.source==='NOAA NHC'?'1 minute':'Not specified'))],

        ['Movement',p.movement!=null && +p.movement>=0?p.movement+' kt':null]];
      for(const [key,value] of factsList)if(value)detailRow(facts,key,value);
      if(!wind){
        const cell=detailRow(facts,'Wind source','Loading…');
        const time=Number.isFinite(p.t)?p.t:!p.forecast?chosen.issued:NaN;
        D.pointWind(p.pt,time).then(sample=>{
          if(!facts.contains(cell) || ordered[selectedIndex]!==p)return;
          q('wind').textContent=sample?sample.speed+' km/h':'N/A';
          cell.textContent=sample?'Open-Meteo · 10 m model wind':'No matching model data';
          if(sample && sample.t!==p.t)timestamp(detailRow(facts,'Model wind time'),sample.t);
        });
      }
      if(drawn.summary){
        const peak=drawn.summary.replace(/^GDACS maximum sustained wind\s*·\s*/i,'');
        detailRow(facts,'Peak sustained wind',peak+' · GDACS');
      }
      if(!q('fallback').hasAttribute('hidden'))fallback();
      for(const m of markers)m.getElement().classList.toggle('cy-selected',m.fix===p);
    }
    function paint(refit=true){
      if(!ready||!drawn)return;
      clear();
      const origin=ordered.findLast(p=>!p.forecast)?.pt[0]??chosen.point?.[0]??0;
      const geo=drawn.cones.map(g=>feature(coneGeometry(g,origin),{kind:'cone'}));
      bounds=new maplibregl.LngLatBounds();
      for(const f of geo)for(const poly of f.geometry.coordinates)for(const ring of poly)for(const pt of ring)bounds.extend(pt);
      latest=ordered.findLast(p=>!p.forecast && Number.isFinite(p.t)) || ordered.find(p=>!p.forecast);
      setImageryPosition?.(!isSurface(chosen)?(latest?.pt || chosen.point):null);
      const crossing=drawn.lines.some(l=>l.path.some((p,i)=>i && Math.abs(p[0]-l.path[i-1][0])>180));
      map.setProjection({type:crossing?'globe':'mercator'});
      for(const l of drawn.lines){
        if(!l.path?.length || !l.path.every(D.valid))continue;
        const path=unwrap(l.path,origin);
        geo.push(feature({type:'MultiLineString',coordinates:C.split(path)},{kind:l.forecast?'forecast':'observed'}));
        path.forEach(pt=>bounds.extend(pt));
        const a=path.at(-2),b=path.at(-1);
        if(a && (a[0]!==b[0]||a[1]!==b[1])){
          const arrow=document.createElement('span');arrow.className='cy-arrow';arrow.textContent='▴';arrow.setAttribute('aria-hidden','true');
          const bearing=Math.atan2((b[0]-a[0])*Math.cos((b[1]+a[1])*Math.PI/360),b[1]-a[1])*180/Math.PI;
          const marker=new maplibregl.Marker({element:arrow,rotation:bearing,rotationAlignment:'map'}).setLngLat([C.wrap((a[0]+b[0])/2),(a[1]+b[1])/2]).addTo(map);
          marker.forecast=l.forecast;markers.push(marker);
        }
      }
      trackFeatures=geo;
      publishTrack();
      ordered.forEach((p,i)=>{
        const pt=[D.near(p.pt[0],origin),p.pt[1]];bounds.extend(pt);
        const el=document.createElement('button');el.type='button';el.className='cy-dot';if(p===latest && !isSurface(chosen))el.classList.add('cy-latest');el.style.background=palette[intensity(p)];
        el.classList.toggle('cy-north',p.pt[1]>0);
        if(isSurface(chosen)){
          el.classList.add('cy-pressure-centre');
          el.textContent=chosen.high?'H':'L';
          el.style.background=chosen.high?'#1462c5':'#bc303c';
        }
        const title=[phase(p),D.utc(p.t),D.coords(p.pt),...fields(p)].join(' · ');
        el.title=title;el.setAttribute('aria-label',title);
        const m=new maplibregl.Marker({element:el}).setLngLat([C.wrap(pt[0]),pt[1]]).addTo(map);
        m.fix=p;m.forecast=p.forecast;markers.push(m);
        el.onclick=e=>{e.stopPropagation();readout(i);popup?.remove();popup=new maplibregl.Popup({offset:10}).setLngLat(m.getLngLat()).setText(title).addTo(map);};
      });
      syncObservation(imageTime);layers();if(refit)fit();
      readout(selectedIndex);
    }
    const eligible=s=>isSurface(s) || ((!s.cached || Date.now()-s.checkedAt<900000) && state(s)==='Active advisories');
    const pending=new Set();
    const cycloneFeeds=['GDACS','IMD / RSMC New Delhi','NOAA NHC'];
    const checkingStorms=()=>cycloneFeeds.some(name=>pending.has(name));
    const checkingSurface=()=>[...pending].some(name=>!cycloneFeeds.includes(name));
    const surfaceOffline=()=>!checkingSurface()&&!Array.from(sources.keys()).some(name=>!cycloneFeeds.includes(name));
    function incomplete(){
      return failed.some(name=>['GDACS','NOAA NHC','IMD / RSMC New Delhi'].includes(name)) ||
        sources.get('GDACS')?.records.some(s=>s.current && s.unverified);
    }
    function roster(){
      const focused=q('cards').contains(document.activeElement);
      const storms=systems.filter(s=>!isSurface(s));
      container.querySelector('.cy-info').classList.toggle('cy-waiting',!chosen && (category()!=='storms'?checkingSurface():checkingStorms()));
      container.querySelector('.cy-picker').hidden=category()==='storms';
      q('roster').hidden=category()!=='storms' || !storms.length;
      q('rosterheading').textContent='Active Cyclones ('+storms.length+')';
      q('cards').replaceChildren(...storms.map(s=>{
        const row=document.createElement('button');
        row.type='button';row.setAttribute('aria-pressed',String(s.id===select.value));
        const fix=s.data?.points?.filter(p=>!p.forecast && Number.isFinite(p.t)).sort((a,b)=>b.t-a.t)[0];
        row.innerHTML=icon('storm')+'<span><strong></strong><small></small></span><b></b><span aria-hidden="true">›</span>';
        row.querySelector('strong').textContent=displayName(s);
        row.querySelector('small').textContent=s.type;
        const {label,comparison}=categoryInfo(fix);
        const badge=row.querySelector('b');
        badge.textContent=label || s.source;
        if(comparison){
          badge.title=comparison;
          row.querySelector('small').textContent=fix.classification || s.type;
        }
        row.onclick=()=>{if(s.id===chosen?.id){fit();return;}select.value=s.id;show();};
        return row;
      }));
      if(focused)q('cards').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    }
    function emptyLabel(){
      if(category()!=='storms')return checkingSurface()?'Loading surface analyses':surfaceOffline()?'Surface data unavailable':'No reported surface '+category();
      if(checkingStorms())return 'Loading advisories';
      return incomplete()?'Advisory data incomplete':'No active cyclone advisories';
    }
    function populate(id){
      const groups=['Active advisories','Surface analyses','Stale analyses'];
      systems=systems.filter(eligible);
      const matching=systems.filter(s=>(isSurface(s)?(s.high?'highs':'lows'):'storms')===category());
      select.replaceChildren();
      for(const name of groups){
        const group=document.createElement('optgroup');group.label=name;
        const entries=matching.filter(x=>state(x)===name);
        const labels=entries.map(s=>displayName(s));
        const seen=new Map();
        entries.forEach((s,i)=>{
          let label=labels[i];
          if(!isSurface(s))label+=' · '+s.source;
          else if(labels.indexOf(label)!==labels.lastIndexOf(label)){
            const pressure=s.data?.points?.[0]?.pressure;
            label+=' · '+(pressure>0?pressure+' hPa':s.source);
          }
          const count=(seen.get(label)||0)+1;
          seen.set(label,count);
          const option=new Option(count>1?label+' ('+count+')':label,s.id);
          option.title=label+' · '+s.source;
          group.append(option);
        });
        if(group.children.length)select.append(group);
      }
      select.disabled=!matching.length;
      if(!matching.length)select.append(new Option(emptyLabel(),''));
      if(matching.some(s=>s.id===id))select.value=id;
    }
    async function show(){
      const version=++selection;
      const previousId=chosen?.id;
      const same=previousId===select.value;
      const selectedFix=ordered[selectedIndex];
      const previousTime=same && selectedFix && (selectedFix.forecast || selectedFix!==ordered.findLast(p=>!p.forecast))?selectedFix.t:null;
      chosen=systems.find(s=>s.id===select.value);drawn=null;ordered=[];clear();
      q('layers').querySelector('[value="cone"]').disabled=true;readout(-1);if(!q('fallback').hasAttribute('hidden'))fallback();q('note').textContent='';
      q('meta').textContent='';
      q('details').hidden=!chosen;
      q('state').hidden=!chosen;
      q('symbol').innerHTML=chosen?icon(chosen.high?'high':isSurface(chosen)?'low':'storm'):'';
      q('state').textContent=chosen && isSurface(chosen)?(state(chosen)==='Stale analyses'?'Stale':'Analyzed'):'Active';
      roster();
      if(previousId!==chosen?.id)setImageryPosition?.(chosen && !isSurface(chosen)?chosen.point:null);
      if(!chosen){q('name').textContent=emptyLabel();return;}
      const s=chosen;savedSelection[category()]=s.id;
      if(s.cached)q('state').textContent=pending.has(s.source)?'Refreshing':'Cached';
      if(!same && ready && D.valid(s.point))map.jumpTo({center:s.point,zoom:4,bearing:0,pitch:0});
      q('name').textContent=displayName(s);
      q('meta').textContent=s.type;
      timestamp(q('checked'),s.checkedAt ?? sources.get(s.source)?.time);
      q('checked').title='Last successful API refresh for '+s.source;
      q('details').querySelector('h4').textContent=s.high?'Surface High Details':isSurface(s)?'Surface Low Details':'Cyclone Details';
      detailRow(q('facts'),'Source',s.source);
      detailRow(q('times'),'Positions','Loading published positions...');
      try{
        s.data=await D.load(s);
      }catch{
        if(version!==selection)return;
        const nhc=s.source==='NOAA NHC';
        s.data={points:D.valid(s.point)?[{pt:s.point,t:nhc?s.issued:NaN,forecast:false,
          ...(nhc?{wind:s.wind,pressure:s.pressure,classification:s.type,movement:s.movement}:{})}]:[],lines:[],cones:[],partial:true};
      }
      if(version!==selection)return;
      // A detailed track can reveal an earlier expiry than the feed listing.
      if(!eligible(s)){
        populate();
        updateCounts();
        return show();
      }
      drawn=s.data;
      populate(s.id);roster();
      ordered=drawn.points.filter(p=>D.valid(p.pt)).sort((a,b)=>(Number.isFinite(a.t)?a.t:Infinity)-(Number.isFinite(b.t)?b.t:Infinity));
      const start=ordered.findLastIndex(p=>!p.forecast && Number.isFinite(p.t));
      q('note').textContent=drawn.cones.length?'':drawn.partial?'Some track products are unavailable.':
        isSurface(s) && drawn.points.length===1?'Single analysis fix. The source supplies no storm identity or forecast track.':'';
      const coneOption=q('layers').querySelector('[value="cone"]');
      coneOption.disabled=!drawn.cones.length;
      const keep=previousTime==null?-1:ordered.findIndex(p=>p.t===previousTime);
      readout(keep<0?Math.max(start,0):keep);paint(!same || fitted);
    }
    q('category').onchange=()=>{
      q('pickerlabel').textContent=category()!=='storms'?'Surface analysis':'Cyclone advisory';
      populate(savedSelection[category()]);show();
    };
    select.onchange=show;
    const feeds=[['GDACS',D.gdacs],['IMD / RSMC New Delhi',D.imd],['NOAA NHC',D.nhc],['NOAA WPC',D.surface],...Object.entries({'southern-ocean':'MetService NZ','south-africa':'SAWS','south-pacific':'Fiji Met','north-atlantic':'UK Met Office','west-pacific':'JMA','australia-ne':'BoM NE','australia-se':'BoM SE'}).map(([slug,name])=>[name,()=>D.marine(slug,name)])];
    let failed=[];
    function updateCounts(){
      if(chosen?.cached)q('state').textContent=pending.has(chosen.source)?'Refreshing':'Cached';
      const tracked=systems.filter(s=>!isSurface(s)).length;
      const count=tracked+' active cyclone '+(tracked===1?'advisory':'advisories');
      const storms=!tracked && checkingStorms()?'Checking cyclone advisories':
        incomplete()&&!tracked?'Advisory data incomplete':count+(incomplete()?' (partial)':'');
      const highs=systems.filter(s=>s.high).length,lows=systems.length-tracked-highs;
      q('status').textContent=[storms,surfaceOffline()?'Surface data unavailable':lows || !checkingSurface()?lows+' surface lows':'',!surfaceOffline()&&(highs || !checkingSurface())?highs+' surface highs':'',
        systems.some(s=>s.cached)?'Last verified results':pending.size && tracked?'Updating remaining feeds':'',
        failed.length?'Unavailable feeds: '+failed.join(', '):''].filter(Boolean).join(' · ');
      q('feeds').replaceChildren(...feeds.map(([name])=>{
        const data=sources.get(name),li=document.createElement('li');
        li.textContent=name+' · '+(pending.has(name)?'Updating':failed.includes(name)?(data?'Last successful check '+D.utc(data.time):'Feed unavailable'):
          data.records.filter(eligible).length+' reports · '+D.utc(data.time));
        return li;
      }));
    }
    function checkExpiry(){
      if(systems.every(eligible))return;
      populate(select.value);
      updateCounts();
      if(chosen && !systems.includes(chosen))show();else roster();
    }
    let lastAdvisoryPoll=0,lastSurfacePoll=0;
    function tick(){
      if(document.hidden||container.closest("[hidden]"))return;
      checkExpiry();
      if(chosen && drawn)observationRows(ordered[selectedIndex]);
      if(Date.now()-lastSurfacePoll>=900000)refresh();
      else if(Date.now()-lastAdvisoryPoll>=(failed.includes('GDACS') ||
        sources.get('GDACS')?.records.some(s=>s.current && (s.cached || s.unverified || s.data?.partial))?60000:300000))refresh(true);
    }
    let clock=setInterval(tick,30000);
    function syncClock(){
      clearInterval(clock);
      if(document.hidden||container.closest("[hidden]")){
        map?.stop();
        return;
      }
      tick();clock=setInterval(tick,30000);
    }
    document.addEventListener('visibilitychange',syncClock);
    document.addEventListener('atlas-route',syncClock);
    function publish(){
      systems=[...sources.values()].flatMap(x=>x.records);
      populate(select.value || savedSelection[category()]);
      const next=systems.find(s=>s.id===select.value);
      // A late surface bulletin must not reset the map or selected position.
      if(next!==chosen || (next?.data && next.data!==drawn))show();
      else{
        roster();
        if(!chosen)q('name').textContent=emptyLabel();
      }
      updateCounts();
    }
    // Reuse only verified, dated episodes during a reload in the same tab.
    // Recheck membership as soon as RSS arrives and expire at the refresh interval.
    const cacheKey='somyra:gdacs:episodes:2';
    function restoreTracks(){
      try{
        const records=JSON.parse(sessionStorage.getItem(cacheKey) || '[]')
          .filter(s=>s.source==='GDACS' && s.current && s.data?.points?.length &&
            Number.isFinite(s.checkedAt) && Date.now()>=s.checkedAt && Date.now()-s.checkedAt<900000 &&
            s.url?.startsWith('https://www.gdacs.org/report.aspx?') && eligible(s));
        if(records.length)sources.set('GDACS',{time:Math.max(...records.map(s=>s.checkedAt)),records:records.map(s=>({...s,cached:true}))});
      }catch{/* Storage is optional. */}
    }
    function saveTracks(records){
      try{
        sessionStorage.setItem(cacheKey,JSON.stringify(records.filter(s=>s.current && s.data && !s.data.partial && !s.unverified && eligible(s))));
      }catch{/* Storage quota or private browsing. */}
    }
    let publishFrame=0;
    async function refreshFeed(name,load){
      try{
        const records=await load();
        const previous=sources.get(name);
        if(name==='GDACS'){
          // Keep only previously verified, still-listed episodes during refresh.
          const interim=records.filter(s=>s.current).map(s=>previous?.records.find(old=>
            old.id===s.id && old.data)).filter(Boolean);
          const batch={records:interim,time:previous?.time};
          sources.set(name,batch);
          publish();
          await Promise.all(records.filter(s=>s.current).map(async s=>{
            const old=interim.find(x=>x.id===s.id && x.episode===s.episode);
            const accept=data=>{
              if(!data || s.data===data)return;
              if(data.partial && old?.data && !old.data.partial && Date.now()-old.checkedAt<900000){
                s.cached=true;s.checkedAt=old.checkedAt;s.data=old.data;
                return;
              }
              s.data=data;
              s.checkedAt=Date.now();
              batch.records=batch.records.filter(x=>x.id!==s.id).concat(s);
              saveTracks(batch.records);
              publish();
            };
            try{accept(await D.load(s,accept));}
            catch{
              s.unverified=true;
              if(old?.data && Date.now()-old.checkedAt<900000){
                s.cached=true;s.data=old.data;s.checkedAt=old.checkedAt;
              }
            }
          }));
          saveTracks(records);
        }
        sources.set(name,{records,time:Date.now()});
      }catch{failed.push(name);}
      finally{
        pending.delete(name);
        if(!publishFrame)publishFrame=requestAnimationFrame(()=>{publishFrame=0;publish();});
      }
    }
    async function refresh(stormsOnly=false,manual=false){
      const button=q('refresh');
      if(button.disabled)return;
      button.disabled=true;
      lastAdvisoryPoll=Date.now();
      if(!stormsOnly)lastSurfacePoll=lastAdvisoryPoll;
      const checks=stormsOnly?feeds.filter(([name])=>cycloneFeeds.includes(name)):feeds;
      failed=failed.filter(name=>!checks.some(([key])=>key===name));
      try{
        for(const [name] of checks)pending.add(name);
        publish();
        const queue=checks.slice().sort(([a],[b])=>Number(cycloneFeeds.includes(b))-Number(cycloneFeeds.includes(a)));
        const jobs=Array.from({length:Math.min(queue.length,5)},async()=>{
          while(queue.length)await refreshFeed(...queue.shift());
        });
        if(manual)jobs.push(setImageryPosition?.refresh());
        await Promise.allSettled(jobs);
      }finally{button.disabled=false;}
    }
    q('opacity').oninput=()=>{
      q('percent').textContent=q('opacity').value+'%';
      setImageryPosition?.opacity(+q('opacity').value/100);
    };
    restoreTracks();
    q('refresh').onclick=()=>refresh(false,true);refresh();
  };
})();
