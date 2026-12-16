export function describeMessage(m) {
  if (!m) return 'Сообщение'
  if (m._decryptFailed) return 'Зашифрованное сообщение'
  if (m.text) return m.text
  if (m.is_voice) return 'Голосовое сообщение'
  if (m.is_video_circle) return 'Видеосообщение'
  if (m.video_url) return 'Видео'
  if (m.photo_url) return 'Фото'
  return 'Сообщение'
}

export function recordGesture(dx, dy) {
  if (dx <= -75 && -dx >= -dy) return 'cancel'
  if (dy <= -65) return 'lock'
  return 'hold'
}

export function swipeDistance(dx, dy) {
  if (-dx < 10 || -dx < Math.abs(dy) * 1.4) return 0
  return Math.min(74, -dx)
}

export function attachmentFields(media, replyId) {
  const extra = replyId ? { reply_to_id:replyId } : {}
  if (!media) return { extra }
  const { file, kind, seconds } = media
  if (kind === 'voice') {
    return { file, field:'audio_url', extra:{ ...extra, is_voice:true, duration:seconds } }
  }
  if (kind === 'video' || kind === 'circle') {
    return { file, field:'video_url', extra:{ ...extra, is_video_circle:kind === 'circle' } }
  }
  return { file, field:'photo_url', extra }
}
