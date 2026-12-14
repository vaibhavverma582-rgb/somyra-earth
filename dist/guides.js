/* Solar approximation: NOAA GML General Solar Position Calculations.
   Contours are interpolated from the displayed forecast grid, in its display units. */
const WorldGuides=(()=>{
  const contours=new WeakMap();
  let graticule;
  const intervals={temp:5,msl:4,dew:5};
  function antisolar(iso){
    const utc=new Date(iso),year=utc.getUTCFullYear(),start=Date.UTC(year,0,1);
    const days=(Date.UTC(year+1,0,1)-start)/86400000;
    const phase=2*Math.PI*((utc.getTime()-start)/86400000-.5)/days;
    const sin=Math.sin,cos=Math.cos;
    const minutes=229.18*(.000075+.001868*cos(phase)-.032077*sin(phase)-.014615*cos(2*phase)-.040849*sin(2*phase));
    const dec=.006918-.399912*cos(phase)+.070257*sin(phase)-.006758*cos(2*phase)+.000907*sin(2*phase)-.002697*cos(3*phase)+.00148*sin(3*phase);
    const hour=utc.getUTCHours()+utc.getUTCMinutes()/60+utc.getUTCSeconds()/3600;
    return [((360-15*hour-minutes/4+540)%360)-180,-dec*180/Math.PI];
  }
  // One corner-cutting pass in grid space. Keep endpoints at data gaps
  // fixed, and close rings without a sharp join.
  function rounded(points,closed){
    if(points.length<3)return points;
    const result=closed?[]:[points[0]];
    for(let i=1;i<points.length;i++){
      const [x,y]=points[i-1], [u,v]=points[i];
      result.push([.75*x+.25*u,.75*y+.25*v],[.25*x+.75*u,.25*y+.75*v]);
    }
    result.push(closed?result[0]:points.at(-1));
    return result;
  }
  function isolines(frame,key,detail,fine){
    const source=fine||frame,major=intervals[key],delta=detail?1:major;
    const cached=contours.get(source);
    if(cached?.delta===delta&&cached.key===key&&cached.base===frame)return cached;
    const {lat,lon,dxGrid}=source;
    const xs=Array.from(lon),ys=Array.from(lat),lines=[],minor=[],levels=new Map();
    const wraps=Math.abs(lon.at(-1)-lon[0])+Math.abs(dxGrid)>=359.99;
    if(wraps){
      const end=lon[0]+Math.sign(dxGrid)*360;
      if(Math.abs(end-xs.at(-1))>.001)xs.push(end);
    }
    // The regional grid extends past the viewport. Fall back to the same
    // global frame as the raster for missing regional samples.
    const row=y=>xs.map(x=>{
      const v=source.reading(y,x);
      return Number.isFinite(v)||!fine?v:frame.reading(y,x);
    });
    let top=row(ys[0]);
    for(let j=0;j<ys.length-1;j++){
      const y=ys[j],yn=ys[j+1],bottom=row(yn);
      for(let i=0;i<xs.length-1;i++){
        const a=top[i],b=top[i+1],c=bottom[i+1],d=bottom[i];
        if(!Number.isFinite(a+b+c+d))continue;
        const min=Math.min(a,b,c,d),max=Math.max(a,b,c,d);
        for(let v=delta*(Math.floor(min/delta)+1);v<=max;v+=delta){
          if(!levels.has(v))levels.set(v,new Map());
          const nodes=levels.get(v),hits=[],id=2*(j*xs.length+i);
          const x=xs[i],xn=xs[i+1];
          function hit(edge,p,q,x0,y0,x1,y1){
            if((p<v)===(q<v))return;
            if(!nodes.has(edge)){
              const t=(v-p)/(q-p);
              nodes.set(edge,{point:[x0+t*(x1-x0),y0+t*(y1-y0)],links:[]});
            }
            hits.push(nodes.get(edge));
          }
          hit(id,a,b,x,y,xn,y);
          // Share vertical edges at the cyclic grid seam.
          hit(wraps&&i===xs.length-2?2*j*xs.length+1:id+3,b,c,xn,y,xn,yn);
          hit(id+2*xs.length,d,c,x,yn,xn,yn);
          hit(id+1,a,d,x,y,x,yn);
          // Bilinear saddle decider for cells with four crossings.
          if(hits.length===4&&(a-v)*(c-v)<(b-v)*(d-v))hits.push(hits.shift());
          for(let n=0;n<hits.length;n+=2){
            const u=hits[n],w=hits[n+1];
            u.links.push(w);w.links.push(u);
          }
        }
      }
      top=bottom;
    }
    function trace(start,output){
      const points=[];
      let node=start,previous;
      while(node&&!node.seen){
        node.seen=true;
        let [x,y]=node.point;
        if(points.length)x+=360*Math.round((points.at(-1)[0]-x)/360);
        points.push([x,y]);
        const next=node.links[0]===previous?node.links[1]:node.links[0];
        previous=node;node=next;
      }
      const closed=node===start;
      if(closed){
        const [x,y]=points[0];
        points.push([x+360*Math.round((points.at(-1)[0]-x)/360),y]);
      }
      const curve=rounded(points,closed);
      for(const p of curve)p[0]=((p[0]+180)%360+360)%360-180;
      output.push(curve);
    }
    for(const [level,nodes] of levels){
      const output=level%major===0?lines:minor;
      for(const node of nodes.values())if(!node.seen&&node.links.length===1)trace(node,output);
      for(const node of nodes.values())if(!node.seen)trace(node,output);
    }
    const geometry={delta,key,base:frame,major:{type:"MultiLineString",coordinates:lines},
      minor:{type:"MultiLineString",coordinates:minor}};
    contours.set(source,geometry);
    return geometry;
  }
  function draw(path,ctx,frame,key,scale,zoom=1,fine=null){
    const checked=id=>document.getElementById(id).checked;
    if(frame&&checked("nightSide")){
      ctx.beginPath();path(d3.geoCircle().center(antisolar(frame.frame)).radius(90).precision(2)());
      ctx.fillStyle="rgba(7,15,43,.30)";ctx.fill();
    }
    if(checked("geoGrid")){
      ctx.beginPath();path(graticule??=d3.geoGraticule().step([15,15])());ctx.lineWidth=.65*scale;ctx.strokeStyle="rgba(33,58,69,.48)";ctx.stroke();
    }
    if(frame&&intervals[key]&&checked("isoLines")){
      ctx.save();
      ctx.lineJoin="round";ctx.lineCap="round";
      const curves=isolines(frame,key,zoom>=2,fine);
      if(curves.minor.coordinates.length){
        ctx.beginPath();path(curves.minor);
        ctx.lineWidth=.65*scale;ctx.strokeStyle="rgba(15,35,58,.42)";ctx.stroke();
      }
      ctx.beginPath();path(curves.major);
      ctx.lineWidth=.85*scale;ctx.strokeStyle="rgba(22,36,49,.65)";ctx.stroke();
      ctx.restore();
    }
  }
  return {draw,antisolar};
})();
