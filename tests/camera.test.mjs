import test from 'node:test'
import assert from 'node:assert/strict'
import {flipCamera,circleOutput,dragPosition} from '../src/lib/camera.js'

function track(mode) {
  return {enabled:true,readyState:'live',getSettings:()=>({facingMode:mode}),
    stop(){this.readyState='ended'}}
}
function devices(t,getUserMedia) {
  const saved=Object.getOwnPropertyDescriptor(navigator,'mediaDevices')
  t.after(()=>{if(saved)Object.defineProperty(navigator,'mediaDevices',saved);else delete navigator.mediaDevices})
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia},configurable:true})
}
test('In-place flip works in both directions without replacing a track',async()=>{
  let mode='user'
  const cam={getSettings:()=>({facingMode:mode}),applyConstraints:async c=>{mode=c.facingMode.exact}}
  for (const expected of ['environment','user']) {
    assert.equal(await flipCamera({track:cam,side:mode,live:()=>true}),expected)
  }
})
test('Late camera after cancel is released without attaching',async t=>{
  const rear=track('environment')
  let live=true,installed=false
  devices(t,async()=>{live=false;return {getVideoTracks:()=>[rear],getTracks:()=>[rear]}})
  await assert.rejects(flipCamera({track:track('user'),side:'user',live:()=>live,replace:()=>{installed=true}}))
  assert.equal(rear.readyState,'ended')
  assert.equal(installed,false)
})
test('Refused camera does not stop the original',async t=>{
  const original=track('user')
  devices(t,async()=>{throw new DOMException('Denied','NotAllowedError')})
  await assert.rejects(flipCamera({track:original,side:'user',live:()=>true,replace:()=>{}}))
  assert.equal(original.readyState,'live')
})
test('Exclusive camera hardware retries after release, then restores front on failure',async t=>{
  const original=track('user'),restored=track('user')
  let active=original
  devices(t,async opts=>{
    if(opts.video.facingMode.exact==='environment')throw new DOMException('Busy','NotReadableError')
    return {getVideoTracks:()=>[restored]}
  })
  await assert.rejects(flipCamera({track:original,side:'user',live:()=>true,replace:next=>{active=next}}))
  assert.equal(active,restored)
  assert.equal(restored.readyState,'live')
})
test('Circle keeps a fixed square output track and the same mic across preview changes',t=>{
  const mic=track(),output=track()
  const frames=[]
  let draw,closed=false
  t.mock.method(globalThis,'setInterval',fn=>{draw=fn;return 7})
  t.mock.method(globalThis,'clearInterval',id=>{closed=id===7})
  globalThis.MediaStream=class {constructor(tracks){this.tracks=tracks}}
  globalThis.document={createElement:()=>({
    getContext:()=>({drawImage:(...args)=>frames.push(args)}),
    captureStream:()=>({getVideoTracks:()=>[output],getTracks:()=>[output]})
  })}
  t.after(()=>{delete globalThis.MediaStream;delete globalThis.document})
  const preview={current:{readyState:3,videoWidth:640,videoHeight:480}}
  const result=circleOutput({getAudioTracks:()=>[mic]},preview)
  draw()
  preview.current={readyState:3,videoWidth:480,videoHeight:640}
  draw()
  assert.deepEqual(frames.map(f=>f.slice(1,5)),[[80,0,480,480],[0,80,480,480]])
  assert.deepEqual(result.recording.tracks,[output,mic])
  assert.equal(result.hasFrame,true)
  result.close()
  assert.ok(closed)
  assert.equal(output.readyState,'ended')
  assert.equal(mic.readyState,'live')
})
test('Dragging is relative to the touch point and clamped inside the safe area',()=>{
  const start={left:100,top:200,x:150,y:270,width:200,height:400}
  assert.deepEqual(dragPosition(start,150,270),{x:.5,y:.5})
  assert.deepEqual(dragPosition(start,-100,900),{x:0,y:1})
  assert.deepEqual(dragPosition(start,800,0),{x:1,y:0})
})

test('Actual picture controls swap on tap, suppress drag click and keep keyboard access',async()=>{
  const {readFile}=await import('node:fs/promises')
  const {runInNewContext}=await import('node:vm')
  const {transform}=await import('esbuild')
  const source=await readFile('src/components/Calls.jsx','utf8')
  const body=source.slice(source.indexOf('function Picture('),source.indexOf('export function CallScreen'))
  const {code}=await transform(body,{loader:'jsx',jsxFactory:'element'})
  const ctx={dragPosition,Feed:()=>{},useRef:current=>({current}),element:(tag,props,...children)=>({tag,props,children})}
  runInNewContext(code,ctx)
  let swaps=0,position
  const tree=ctx.Picture({small:true,local:true,position:{x:1,y:1},move:p=>{position=p},swap:()=>swaps++})
  const button=tree.children[0].children[1].props
  const event={pointerId:1,button:0,isPrimary:true,clientX:240,clientY:440,currentTarget:{
    setPointerCapture(){},getBoundingClientRect:()=>({left:200,top:400,width:100,height:140}),
    parentElement:{parentElement:{getBoundingClientRect:()=>({left:0,top:0,width:300,height:540})}}
  }}
  button.onPointerDown(event)
  button.onPointerMove({...event,clientX:242})
  button.onLostPointerCapture()
  button.onClick({detail:1})
  assert.equal(swaps,1)
  button.onPointerDown(event)
  button.onPointerMove({...event,clientX:15,clientY:20})
  button.onLostPointerCapture()
  button.onClick({detail:1})
  assert.equal(swaps,1)
  assert.deepEqual(position,{x:0,y:0})
  button.onClick({detail:0})
  assert.equal(swaps,2)
})
