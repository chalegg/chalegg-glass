import {stepSpring} from './navigation-bar.js'

// Same response as the navigation capsule: fast extension, slower relaxation,
// and compression from the difference between recent momentum and finger speed.
export function createGestureFlex(){
 const stretch={value:0,velocity:0},brake={value:0,velocity:0}
 let sample=0,frame=0,width=1,x=0,y=0,vx=0,vy=0,speed=0,momentum=0,ux=1,uy=0
 const output={x:1,y:1,moving:false}
 const reset=()=>{stretch.value=stretch.velocity=brake.value=brake.velocity=0;speed=momentum=vx=vy=0;output.x=output.y=1;output.moving=false}
 return {
  start(px,py,w,now=performance.now()){
   reset();x=px;y=py;width=Math.max(24,w);frame=sample=now
  },
  move(px,py,now=performance.now()){
   const dt=Math.min(46,Math.max(8,now-sample))/1000
   if(px!==x||py!==y){
    vx=(px-x)/dt/width;vy=(py-y)/dt/width
    x=px;y=py;sample=now
   }
  },
  step(now,held){
   const dt=Math.max(0,Math.min(.04,(now-frame)/1000));frame=now
   const fresh=held?Math.exp(-Math.max(0,now-sample-26)/24):0
   const magnitude=Math.hypot(vx,vy)
   const drive=magnitude*fresh
   let projection=drive
   if(drive>.09){
    projection=(vx*ux+vy*uy)*fresh
    // An opposite movement brakes the prior direction before extending anew.
    if(projection>=0||drive>speed){
     ux=vx/magnitude;uy=vy/magnitude
    }
   }
   speed+=(drive-speed)*-Math.expm1(-40*dt)
   momentum+=(speed-momentum)*-Math.expm1(-14*dt)
   const compression=Math.tanh(Math.max(0,momentum-(projection<0?projection:speed))*.30)
   const extension=held?Math.tanh(speed/1.65):0
   const compressing=compression>brake.value&&brake.velocity>=0
   const extending=extension>stretch.value
   if(dt>0){
    stepSpring(brake,compression,dt,compressing?16:7.5,compressing?28:10.5)
    stepSpring(stretch,extension,dt,extending?20:9,extending?27:13)
   }
   const squeeze=Math.max(-.3,Math.min(1,brake.value))
   const flex=Math.max(0,stretch.value)*(1-.68*Math.max(0,squeeze))
   const along=1+.16*flex-.19*squeeze,across=1-.075*flex+.21*squeeze
   output.x=along*ux*ux+across*uy*uy
   output.y=across*ux*ux+along*uy*uy
   output.moving=drive>.01||speed>.015||momentum>.015||Math.abs(flex)>.001||Math.abs(squeeze)>.003||
    Math.abs(stretch.velocity)>.025||Math.abs(brake.velocity)>.07
   if(!output.moving)reset()
   return output
  },
  reset
 }
}
