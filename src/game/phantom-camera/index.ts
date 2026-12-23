export type Vec2 = { x:number; y:number };
export type Vec3 = { x:number; y:number; z:number };
export type Bounds2 = { min:Vec2; max:Vec2 };
const v2=(x:number,y:number):Vec2=>({x,y});
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
export interface Camera2DOptions { smoothing?:number; deadZone?:Vec2; limits?:Bounds2; offset?:Vec2 }
export class PhantomCamera2D {
 position:Vec2={x:0,y:0}; zoom=1; enabled=true; priority=0;
 readonly smoothing:number; readonly deadZone:Vec2; readonly limits?:Bounds2; readonly offset:Vec2;
 constructor(options:Camera2DOptions={}) { this.smoothing=clamp(options.smoothing??12,0,60); this.deadZone=options.deadZone??v2(0,0); this.limits=options.limits; this.offset=options.offset??v2(0,0); }
 update(target:Vec2,dt:number):Vec2 { if(!this.enabled)return this.position; const desired={x:target.x+this.offset.x,y:target.y+this.offset.y}; const dx=desired.x-this.position.x,dy=desired.y-this.position.y; const dz=this.deadZone; const goal={x:Math.abs(dx)<=dz.x/2?this.position.x:desired.x-Math.sign(dx)*dz.x/2,y:Math.abs(dy)<=dz.y/2?this.position.y:desired.y-Math.sign(dy)*dz.y/2}; const t=this.smoothing===0?1:1-Math.exp(-this.smoothing*Math.max(0,dt)); this.position={x:lerp(this.position.x,goal.x,t),y:lerp(this.position.y,goal.y,t)}; if(this.limits)this.position={x:clamp(this.position.x,this.limits.min.x,this.limits.max.x),y:clamp(this.position.y,this.limits.min.y,this.limits.max.y)}; return {...this.position}; }
}
export class PhantomCamera3D {
 position:Vec3={x:0,y:0,z:0}; enabled=true; priority=0; smoothing=8;
 update(target:Vec3,dt:number):Vec3 { if(!this.enabled)return this.position; const t=this.smoothing<=0?1:1-Math.exp(-this.smoothing*Math.max(0,dt)); this.position={x:lerp(this.position.x,target.x,t),y:lerp(this.position.y,target.y,t),z:lerp(this.position.z,target.z,t)}; return {...this.position}; }
}
export class CameraManager { private cameras:(PhantomCamera2D|PhantomCamera3D)[]=[]; active?:PhantomCamera2D|PhantomCamera3D; add(camera:PhantomCamera2D|PhantomCamera3D){if(!this.cameras.includes(camera))this.cameras.push(camera);this.select();} remove(camera:PhantomCamera2D|PhantomCamera3D){this.cameras=this.cameras.filter(c=>c!==camera);this.select();} select(){this.active=this.cameras.filter(c=>c.enabled).sort((a,b)=>b.priority-a.priority)[0];return this.active;} }
