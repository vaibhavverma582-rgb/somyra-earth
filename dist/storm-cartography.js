/* Scientific annotations are laid out in screen space after MapLibre projects each fix. */
const StormCartography=(()=>{
  const oceans=[
    ['North Atlantic Ocean',-39,32],['South Atlantic Ocean',-22,-31],
    ['North Pacific Ocean',-152,27],['South Pacific Ocean',-133,-26],['Pacific Ocean',154,8],
    ['Indian Ocean',81,-15],['Southern Ocean',40,-61],['Arctic Ocean',45,78],
    ['Arabian Sea',65,14],['Bay of Bengal',88,14],['Coral Sea',154,-17],
    ['Philippine Sea',134,17],['Caribbean Sea',-74,15],['Tasman Sea',160,-42]
  ];
  const spacing=z=>z<1.8?30:z<3?15:z<4.5?10:5;
  const wrap=x=>((x+180)%360+360)%360-180;
  const degree=(n,lat)=>Math.abs(n)+'°'+(n===0||Math.abs(n)===180?'':lat?(n<0?'S':'N'):(n<0?'W':'E'));
  function grid(step){
    const lines=[];
    for(let x=-180;x<180;x+=step)lines.push([[x,-85],[x,85]]);
    for(let y=-Math.floor(80/step)*step;y<=80;y+=step)
      lines.push(Array.from({length:73},(_,i)=>[-180+i*5,y]));
    return {type:'Feature',properties:{},geometry:{type:'MultiLineString',coordinates:lines}};
  }
  function split(path){
    const parts=[[[wrap(path[0][0]),path[0][1]]]];
    for(const coord of path.slice(1)){
      const b=[wrap(coord[0]),coord[1]],part=parts.at(-1),a=part.at(-1);
      if(Math.abs(b[0]-a[0])>180){
        const edge=b[0]<a[0]?180:-180,dx=b[0]+2*edge-a[0];
        const y=dx?a[1]+(b[1]-a[1])*(edge-a[0])/dx:a[1];
        part.push([edge,y]);parts.push([[-edge,y]]);
      }
      parts.at(-1).push(b);
    }
    return parts;
  }
  function annotations(map,getState){
    const canvas=document.createElement('canvas');canvas.className='cy-annotations';canvas.setAttribute('aria-hidden','true');
    map.getCanvasContainer().append(canvas);
    const ctx=canvas.getContext('2d');
    let lastStep;
    function draw(){
      const {points,name,latest,analysis,labels,graticule,storm,markerBoxes}=getState();
      const w=map.getContainer().clientWidth,h=map.getContainer().clientHeight,z=map.getZoom(),step=spacing(z);
      if(!w||!h)return;
      if(lastStep!==step){lastStep=step;map.getSource('grid')?.setData(grid(step));}
      const dpr=Math.min(2,window.devicePixelRatio||1);
      if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
        canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
      // Reserve map controls, attribution and the scale bar before placing text.
      const occupied=[[w-48,0,w,155],[0,h-36,126,h],...markerBoxes];
      function text(label,x,y,font,color){
        ctx.font=font;
        const box=[x-3,y-12,x+ctx.measureText(label).width+4,y+4];
        if(box[0]<0||box[1]<0||box[2]>w||box[3]>h||occupied.some(r=>r[0]<box[2]&&box[0]<r[2]&&r[1]<box[3]&&box[1]<r[3]))return;
        occupied.push(box);ctx.lineWidth=3;ctx.strokeStyle='rgba(250,253,252,.95)';ctx.strokeText(label,x,y);ctx.fillStyle=color;ctx.fillText(label,x,y);
      }
      if(latest){
        const p=map.project(latest.pt);
        if(name)text(name,p.x+17,p.y-8,'bold 12px sans-serif','#1b3c48');
        if(labels && storm)for(const fix of points){
          if(!fix.forecast||!Number.isFinite(fix.t)||!Number.isFinite(analysis?.t))continue;
          const lead=(fix.t-analysis.t)/3600000;
          if(lead<0)continue;
          const q=map.project(fix.pt);text('+'+Number(lead.toFixed(1))+' h',q.x+11,q.y+12,'11px sans-serif','#245865');
        }
      }
      if(graticule){
        const top=map.unproject([0,20]).lat,left=map.unproject([8,h/2]).lng;
        for(let x=-180;x<180;x+=step){const q=map.project([x,top]);text(degree(x,false),q.x+3,19,'10px sans-serif','#476471');}
        for(let y=-Math.floor(80/step)*step;y<=80;y+=step){const q=map.project([left,y]);text(degree(y,true),8,q.y-3,'10px sans-serif','#476471');}
      }
      if(labels&&z>=5){
        const font='600 11px sans-serif';
        for(const [label,lon,lat] of [['Ladakh',77.6,34.85],['Jammu & Kashmir',74.82,33.65]]){
          const p=map.project([lon,lat]);ctx.font=font;
          text(label,p.x-ctx.measureText(label).width/2,p.y+4,font,'#243f50');
        }
      }
      if(labels)for(const [name,x,y] of oceans){
        const q=map.project([x,y]);text(name,q.x-24,q.y,'italic 12px Georgia','#486f81');
      }
    }
    map.on('render',draw);
    return draw;
  }
  return {grid,spacing,split,annotations,wrap};
})();
