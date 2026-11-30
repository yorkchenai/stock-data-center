import { chartTime } from "./data.mjs?v=theme-1";

export function bindTopTimeAxis(element, scale, rows, format, select) {
  const ticks=element.querySelector(".top-axis-ticks");
  const badge=element.querySelector(".top-axis-date");
  let time=null, drag=null, frame;

  function show(timeValue) {
    time=timeValue;
    const x=time==null ? null : scale.timeToCoordinate(time);
    const width=scale.width();
    badge.hidden=x==null || x<0 || x>width;
    if (badge.hidden) return;
    badge.textContent=format(time);
    const half=badge.offsetWidth/2;
    badge.style.left=`${Math.max(half,Math.min(width-half,x))}px`;
  }

  function render() {
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      const range=scale.getVisibleLogicalRange();
      const data=rows(), width=scale.width();
      element.style.width=`${width}px`;
      ticks.replaceChildren();
      if (range && width>0 && data.length) {
        const slots=Math.max(1,Math.floor(width/100));
        const first=Math.max(0,Math.ceil(range.from)), last=Math.min(data.length-1,Math.floor(range.to));
        const step=Math.max(1,Math.ceil((range.to-range.from)/slots));
        for (let i=first+Math.floor(step/2);i<=last;i+=step) {
          const date=chartTime(data[i]), x=scale.timeToCoordinate(date);
          if (x==null || x<36 || x>width-36) continue;
          const tick=document.createElement("span");
          tick.textContent=format(date);
          tick.style.left=`${x}px`;
          ticks.append(tick);
        }
      }
      show(time);
    });
  }

  const xAt=(event)=>event.clientX-element.getBoundingClientRect().left;
  function selectAt(event) {
    const x=xAt(event);
    const index=scale.coordinateToLogical(x);
    const row=index==null || x<0 || x>scale.width() ? null : rows()[Math.round(index)];
    if (row) select(row);
  }

  element.addEventListener("pointerdown",(event)=>{
    if(event.button!==0) return;
    const range=scale.getVisibleLogicalRange();
    if (!range) return;
    drag={id:event.pointerId,x:event.clientX,range};
    element.setPointerCapture(event.pointerId);
    selectAt(event);
  });
  element.addEventListener("pointermove",(event)=>{
    if (drag?.id===event.pointerId && scale.width()>0) {
      const length=drag.range.to-drag.range.from;
      const shift=(drag.x-event.clientX)*length/scale.width();
      const from=Math.max(-length/2,Math.min(rows().length-length/2,drag.range.from+shift));
      scale.setVisibleLogicalRange({from,to:from+length});
    }
    selectAt(event);
  });
  element.addEventListener("lostpointercapture",()=>{drag=null;});
  element.addEventListener("pointerleave",()=>{if (!drag) show(null);});
  element.addEventListener("wheel",(event)=>{
    const range=scale.getVisibleLogicalRange();
    const anchor=scale.coordinateToLogical(xAt(event));
    if (!range || anchor==null || !event.deltaY) return;
    event.preventDefault();
    const span=range.to-range.from;
    const scaleBy=Math.exp(Math.max(-100,Math.min(100,event.deltaY))*0.003);
    const size=Math.max(2,Math.min(Math.max(2,rows().length*1.25),span*scaleBy));
    const from=anchor-(anchor-range.from)*size/span;
    scale.setVisibleLogicalRange({from,to:from+size});
    selectAt(event);
  },{passive:false});
  return {show,render};
}
