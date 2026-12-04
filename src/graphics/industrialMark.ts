import * as THREE from 'three';

/** A painted lifting-capacity plate on the service shoulder, with a stencilled machine number. */
export function industrialMark(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas=document.createElement('canvas');
  canvas.width=384; canvas.height=160;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#39433f'; ctx.fillRect(0,0,384,160);
  ctx.strokeStyle='#9c9e89';ctx.lineWidth=4;ctx.strokeRect(5,5,374,150);
  ctx.fillStyle='#ecdcac';ctx.font='bold 89px Arial';ctx.fillText('S-04',25,100);
  ctx.font='bold 24px Arial';ctx.fillText('CARGA  /  85 t',30,136);
  ctx.fillStyle='#39433f';ctx.fillRect(60,27,4,74);ctx.fillRect(155,27,4,74);
  ctx.fillStyle='#cbb477';ctx.fillRect(271,19,88,119);
  ctx.save();ctx.beginPath();ctx.rect(271,19,88,119);ctx.clip();
  ctx.strokeStyle='#41443d';ctx.lineWidth=11;
  for(let i=-3;i<7;i++){ctx.beginPath();ctx.moveTo(252+i*23,143);ctx.lineTo(320+i*23,17);ctx.stroke();}
  ctx.restore();
  let seed=8349;
  const rand=()=>((seed=seed*16807%2147483647)-1)/2147483646;
  for(let i=0;i<240;i++){
    ctx.fillStyle=i%3?'#695f4f':'#b5ad97';
    ctx.fillRect(rand()*384,rand()*160,1+rand()*4,.6+rand()*1.3);
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  return texture;
}
