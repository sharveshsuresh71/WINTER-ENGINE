import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnimationMixer, blendPoses, buildSkinPalette, identityPose, poseMatrices, sampleClip } from '../dist/game/runtime/animation.js';
import { ParticleEmitter } from '../dist/game/runtime/particles.js';
import { selectLod, LodHysteresis } from '../dist/game/runtime/lod.js';

test('animation samples translation and rotation, and wraps clip time',()=>{
 const skeleton={nodes:[{parent:-1,bindPose:identityPose()}]};
 const clip={name:'move',duration:2,tracks:[{node:0,path:'translation',times:new Float32Array([0,1,2]),values:new Float32Array([0,0,0,2,0,0,4,0,0])},{node:0,path:'rotation',times:new Float32Array([0,1]),values:new Float32Array([0,0,0,1,0,1,0,0])}]};
 const p=sampleClip(skeleton,clip,0.5);assert.ok(Math.abs(p[0].translation[0]-1)<1e-6);assert.ok(Math.abs(Math.hypot(...p[0].rotation)-1)<1e-6);assert.equal(sampleClip(skeleton,clip,2.5)[0].translation[0],1);
});
test('animation mixer cross-fades clips and builds hierarchical matrices',()=>{
 const root=identityPose(),child=identityPose();child.translation=[0,1,0];
 const skeleton={nodes:[{parent:-1,bindPose:root},{parent:0,bindPose:child}]};
 const clip=(name,x)=>({name,duration:1,tracks:[{node:0,path:'translation',times:new Float32Array([0,1]),values:new Float32Array([x,0,0,x,0,0])}]});
 const mixer=new AnimationMixer(skeleton);mixer.play(clip('a',0));mixer.update(.2);mixer.play(clip('b',4),1);const pose=mixer.update(.5);assert.ok(Math.abs(pose[0].translation[0]-2)<1e-5);const mats=poseMatrices(skeleton,pose);assert.equal(mats.length,2);assert.equal(mats[1][13],1);const inverse=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,-1,0,1]);const palette=buildSkinPalette({...skeleton,inverseBindMatrices:[new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),inverse]},pose);assert.equal(palette[1][13],0);
});
test('pose blending clamps weight and interpolates transforms',()=>{const a=[identityPose()],b=[identityPose()];b[0].translation=[10,0,0];assert.equal(blendPoses(a,b,0.25)[0].translation[0],2.5);assert.equal(blendPoses(a,b,2)[0].translation[0],10);});
test('particle emitter is deterministic, bounded and expires particles',()=>{const opts={rate:20,lifetime:[0.3,0.3],speed:[1,1],seed:7,maxParticles:4};const a=new ParticleEmitter(opts),b=new ParticleEmitter(opts);a.update(.2);b.update(.2);assert.equal(a.particles.length,4);assert.deepEqual(a.particles,b.particles);a.options.rate=0;a.update(.2);a.update(.2);assert.equal(a.particles.length,0);});
test('LOD selection and hysteresis avoid threshold flicker',()=>{const levels=[{distance:0,asset:'high'},{distance:20,asset:'mid'},{distance:50,asset:'low'}];assert.equal(selectLod(levels,32),'mid');assert.equal(selectLod(levels,80),'low');const lod=new LodHysteresis(levels,.1);assert.equal(lod.select(19),'high');assert.equal(lod.select(21),'high');assert.equal(lod.select(23),'mid');assert.equal(lod.select(19),'mid');assert.equal(lod.select(17),'high');});

test('CPU skinning blends four joint matrices and normalizes weights',async()=>{
 const {skinPositions}=await import('../dist/game/runtime/skinning.js');
 const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
 const shifted=identity.slice();shifted[12]=2;
 const out=skinPositions({positions:new Float32Array([1,0,0]),joints:new Uint16Array([0,1,0,0]),weights:new Float32Array([0.25,0.25,0,0])},[identity,shifted]);
 assert.equal(out[0],2);
});
test('character motor walks on a walkable slope and steps onto a low ledge',async()=>{
 const {CharacterMotor}=await import('../dist/game/runtime/character-motor.js');
 const motor=new CharacterMotor({radius:.3,height:1.8,maxSlopeDegrees:45,stepHeight:.4,snapDistance:.2});
 const slope=motor.move([0,0,0],[1,0,0],{sweep:()=>null,ground:()=>({point:[1,.1,0],normal:[0,.98,.2],distance:.1})});
 assert.equal(slope.grounded,true);assert.equal(slope.position[1],.1);
 let calls=0;const step=motor.move([0,0,0],[1,0,0],{sweep:(from,to)=>{calls++;if(from[1]===0&&to[1]===0)return{fraction:.4,normal:[-1,0,0]};return null;},ground:()=>({point:[1,.3,0],normal:[0,1,0],distance:.1})});
 assert.equal(calls,3);assert.equal(step.blocked,false);assert.equal(step.position[1],.3);
});
test('editor command history supports undo, redo and redo invalidation',async()=>{
 const {CommandHistory,ValueCommand}=await import('../dist/game/runtime/editor.js');let value=1;const history=new CommandHistory(3);history.execute(new ValueCommand('set value',()=>value,v=>value=v,4));assert.equal(value,4);assert.equal(history.undo(),true);assert.equal(value,1);assert.equal(history.redo(),true);assert.equal(value,4);history.undo();history.execute(new ValueCommand('new value',()=>value,v=>value=v,8));assert.equal(history.canRedo,false);assert.equal(value,8);
});
test('audio manager decodes, plays, tracks and stops voices with a Web Audio adapter',async()=>{
 const {AudioEngine}=await import('../dist/game/runtime/audio.js');
 const makeNode=()=>({gain:{value:1},connect(){},disconnect(){},playbackRate:{value:1},loop:false,onended:null,start(){this.started=true;},stop(){this.stopped=true;this.onended?.();}});
 const ctx={state:'running',destination:{},createGain:makeNode,createBufferSource:makeNode,async decodeAudioData(){return{duration:1};},async resume(){},async close(){}};
 const audio=new AudioEngine(ctx);await audio.load('beep',new ArrayBuffer(8));const voice=audio.play('beep',{volume:.5,loop:true});assert.equal(voice.started,true);assert.equal(voice.loop,true);audio.stopAll();assert.equal(voice.stopped,true);audio.dispose();
});
test('editor selection supports additive selection and toggling',async()=>{
 const {SelectionModel}=await import('../dist/game/runtime/editor.js');const selection=new SelectionModel();selection.select('a');selection.select('b',true);assert.deepEqual(selection.snapshot().entityIds,['a','b']);selection.toggle('a');assert.deepEqual(selection.snapshot().entityIds,['b']);selection.clear();assert.deepEqual(selection.snapshot().entityIds,[]);
});
