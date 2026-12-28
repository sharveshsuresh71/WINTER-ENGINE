/** Deterministic glTF-style skeletal animation runtime. Times are seconds; quaternions are xyzw. */
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];
export type Pose = { translation: V3; rotation: Q4; scale: V3 };
export type TrackPath = 'translation' | 'rotation' | 'scale';
export interface AnimationTrack { node: number; path: TrackPath; times: Float32Array; values: Float32Array; interpolation?: 'LINEAR' | 'STEP' | 'CUBICSPLINE'; /** true: node indexes Skeleton.rootChain instead of joints */ ancestor?: boolean }
export interface AnimationClip { name: string; duration: number; tracks: AnimationTrack[]; /** False for glTF clips intended to clamp at their final keyframe. */ loop?: boolean }
export interface SkeletonNode { name?: string; parent: number; bindPose: Pose }
/** rootChain: static-or-animated nodes above the skeleton roots, top to nearest. Their poses follow the joint poses in a pose array. */
export interface Skeleton { nodes: SkeletonNode[]; inverseBindMatrices?: Float32Array[]; rootChain?: SkeletonNode[] }
const v3=(x=0,y=0,z=0):V3=>[x,y,z];
const q4=():Q4=>[0,0,0,1];
export function identityPose():Pose{return{translation:v3(),rotation:q4(),scale:[1,1,1]};}
function normQ(q:Q4):Q4{const l=Math.hypot(...q)||1;return[q[0]/l,q[1]/l,q[2]/l,q[3]/l];}
export function slerp(a:Q4,b:Q4,t:number):Q4{let d=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3],bb=b;if(d<0){d=-d;bb=[-b[0],-b[1],-b[2],-b[3]];}if(d>0.9995)return normQ([a[0]+t*(bb[0]-a[0]),a[1]+t*(bb[1]-a[1]),a[2]+t*(bb[2]-a[2]),a[3]+t*(bb[3]-a[3])]);const th=Math.acos(Math.max(-1,Math.min(1,d))),s=Math.sin(th);const x=Math.sin((1-t)*th)/s,y=Math.sin(t*th)/s;return normQ([a[0]*x+bb[0]*y,a[1]*x+bb[1]*y,a[2]*x+bb[2]*y,a[3]*x+bb[3]*y]);}
function sample(track:AnimationTrack,time:number):number[]{
 const n=track.path==='rotation'?4:3,count=track.times.length;
 if(!count)return track.path==='rotation'?[0,0,0,1]:[0,0,0];
 const stride=track.interpolation==='CUBICSPLINE'?n*3:n;
 const valueAt=(key:number,part:number)=>Array.from(track.values.slice(key*stride+(track.interpolation==='CUBICSPLINE'?part*n:0),key*stride+(track.interpolation==='CUBICSPLINE'?(part+1)*n:n)));
 if(count===1||time<=track.times[0]!)return valueAt(0,track.interpolation==='CUBICSPLINE'?1:0);
 if(time>=track.times[count-1]!)return valueAt(count-1,track.interpolation==='CUBICSPLINE'?1:0);
 let hi=1;while(hi<count&&track.times[hi]!<time)hi++;const lo=hi-1,dt=track.times[hi]!-track.times[lo]!,u=(time-track.times[lo]!)/(dt||1);
 const a=valueAt(lo,track.interpolation==='CUBICSPLINE'?1:0),b=valueAt(hi,track.interpolation==='CUBICSPLINE'?1:0);
 if(track.interpolation==='STEP')return a;
 if(track.interpolation==='CUBICSPLINE'){
  const outTangent=valueAt(lo,2),inTangent=valueAt(hi,0),u2=u*u,u3=u2*u;
  const h00=2*u3-3*u2+1,h10=u3-2*u2+u,h01=-2*u3+3*u2,h11=u3-u2;
  const result=a.map((v,i)=>h00*v+h10*dt*outTangent[i]!+h01*b[i]!+h11*dt*inTangent[i]!);
  return track.path==='rotation'?normQ(result as Q4):result;
 }
 if(track.path==='rotation')return slerp(a as Q4,b as Q4,u);
 return a.map((v,i)=>v+(b[i]!-v)*u);
}
export function sampleClip(skeleton:Skeleton,clip:AnimationClip,time:number):Pose[]{const t=clip.duration>0?(clip.loop===false?Math.max(0,Math.min(clip.duration,time)):((time%clip.duration)+clip.duration)%clip.duration):0;const pose=[...skeleton.nodes,...(skeleton.rootChain??[])].map(n=>({translation:[...n.bindPose.translation] as V3,rotation:[...n.bindPose.rotation] as Q4,scale:[...n.bindPose.scale] as V3}));for(const track of clip.tracks){const p=pose[track.ancestor?skeleton.nodes.length+track.node:track.node];if(!p)throw new RangeError(`Animation track references missing node ${track.node}`);const val=sample(track,t);(p as any)[track.path]=val;}return pose;}
export function blendPoses(a:Pose[],b:Pose[],weight:number):Pose[]{if(a.length!==b.length)throw new RangeError('Pose sizes differ');const t=Math.max(0,Math.min(1,weight));return a.map((p,i)=>{const q=b[i]!;return{translation:p.translation.map((v,j)=>v+(q.translation[j]!-v)*t) as V3,rotation:slerp(p.rotation,q.rotation,t),scale:p.scale.map((v,j)=>v+(q.scale[j]!-v)*t) as V3};});}
export function poseMatrices(skeleton:Skeleton,jointPose:Pose[]):Float32Array[]{const chain=skeleton.rootChain??[];// A joint-only pose means the ancestors stay at their bind pose.
const pose=jointPose.length===skeleton.nodes.length&&chain.length?[...jointPose,...chain.map(c=>c.bindPose)]:jointPose;if(pose.length!==skeleton.nodes.length+chain.length)throw new RangeError('Pose does not match skeleton');const local=(p:Pose)=>{const [x,y,z,w]=p.rotation,[sx,sy,sz]=p.scale;return new Float32Array([ (1-2*(y*y+z*z))*sx,2*(x*y+z*w)*sx,2*(x*z-y*w)*sx,0, 2*(x*y-z*w)*sy,(1-2*(x*x+z*z))*sy,2*(y*z+x*w)*sy,0, 2*(x*z+y*w)*sz,2*(y*z-x*w)*sz,(1-2*(x*x+y*y))*sz,0,p.translation[0],p.translation[1],p.translation[2],1 ]);};
// Ancestor chain: world of each chain node, then the product top-to-nearest is the root transform for every root joint.
let chainRoot:Float32Array|undefined;for(let k=0;k<chain.length;k++){const m=local(pose[skeleton.nodes.length+k]!);chainRoot=chainRoot?mul4(chainRoot,m):m;}
const world:Float32Array[]=[];for(let i=0;i<skeleton.nodes.length;i++){const n=skeleton.nodes[i]!,l=local(pose[i]!);if(n.parent<0)world[i]=chainRoot?mul4(chainRoot,l):l;else{const parent=world[n.parent];if(!parent)throw new Error('Skeleton nodes must be parent-before-child');world[i]=mul4(parent,l);}}return world;}
function mul4(a:Float32Array,b:Float32Array):Float32Array{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]!*b[c*4+k]!;return o;}
export class AnimationMixer { private time=0; private nextTime=0; private current?:AnimationClip; private next?:AnimationClip; private fade=0; private fadeDuration=0; constructor(readonly skeleton:Skeleton){} play(clip:AnimationClip,fadeSeconds=0){if(!this.current||fadeSeconds<=0){this.current=clip;this.next=undefined;this.fade=0;this.fadeDuration=0;this.time=0;}else{this.next=clip;this.fade=0;this.fadeDuration=fadeSeconds;this.nextTime=0;}} update(dt:number):Pose[]{if(!this.current)return [...this.skeleton.nodes,...(this.skeleton.rootChain??[])].map(n=>n.bindPose);const step=Math.max(0,dt);this.time+=step;const a=sampleClip(this.skeleton,this.current,this.time);if(!this.next)return a;this.nextTime+=step;this.fade+=step;const b=sampleClip(this.skeleton,this.next,this.nextTime);const out=blendPoses(a,b,this.fade/Math.max(this.fadeDuration,1e-6));if(this.fade>=this.fadeDuration){this.current=this.next;this.time=this.nextTime;this.next=undefined;this.nextTime=0;}return out;} }
/** Produces the joint palette expected by the renderer: joint world matrix × inverse bind matrix. */
export function buildSkinPalette(skeleton:Skeleton,pose:Pose[]):Float32Array[]{const worlds=poseMatrices(skeleton,pose);return worlds.map((world,i)=>skeleton.inverseBindMatrices?.[i]?mul4(world,skeleton.inverseBindMatrices[i]!):world);}
