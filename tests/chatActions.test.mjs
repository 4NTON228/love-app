import test from 'node:test'
import assert from 'node:assert/strict'
import { attachmentFields, describeMessage, recordGesture, swipeDistance } from '../src/lib/chatActions.js'

test('Left swipes work for either author without treating vertical scroll as a reply', () => {
  assert.equal(swipeDistance(-77,6),74)
  assert.equal(swipeDistance(-70,80),0)
  assert.equal(swipeDistance(75,2),0)
  assert.equal(swipeDistance(-3,0),0)
})

test('Recording distinguishes cancel, lock and ordinary hand movement', () => {
  assert.equal(recordGesture(-80,-10),'cancel')
  assert.equal(recordGesture(-12,-70),'lock')
  assert.equal(recordGesture(-85,-120),'lock')
  assert.equal(recordGesture(-26,12),'hold')
})

test('Replies retain the original id for every type of media and videos keep their shape', () => {
  const file = new Blob(['mock'])
  for (const kind of ['photo','video','voice','circle']) {
    const data = attachmentFields({file,kind,seconds:4},'m1')
    assert.equal(data.extra.reply_to_id,'m1')
    assert.equal(data.file,file)
    if (kind === 'voice') assert.deepEqual(data.extra,{reply_to_id:'m1',duration:4,is_voice:true})
    if (kind === 'video' || kind === 'circle') {
      assert.equal(data.field,'video_url')
      assert.equal(data.extra.is_video_circle,kind === 'circle')
    }
  }
  assert.deepEqual(attachmentFields(null,null),{extra:{}})
})

test('Quoted and pinned messages have a readable label even without a caption', () => {
  assert.equal(describeMessage({photo_url:'photo',text:'Подпись'}),'Подпись')
  assert.equal(describeMessage({video_url:'video'}),'Видео')
  assert.equal(describeMessage({video_url:'video',is_video_circle:true}),'Видеосообщение')
  assert.equal(describeMessage({is_voice:true}),'Голосовое сообщение')
  assert.equal(describeMessage({_decryptFailed:true,text:'hidden'}),'Зашифрованное сообщение')
})
