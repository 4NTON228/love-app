import { createPortal } from 'react-dom'
import { useLayoutEffect } from 'react'
import { Lock, Search, Plus, Mic, Image as PhotoIcon, Video, Film, ArrowUp, Mail, X } from 'lucide-react'
import { fetchHistory, upsertMessage } from '../lib/chatHistory'
import './Chat.css'
import { useChatMedia } from '../hooks/useMedia'
import { deleteWithMedia, isPrivate, removeMedia, uploadChatFile } from '../lib/mediaUtils'
import { useState, useEffect, useRef, memo, useMemo, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'
import { useCrypto } from '../hooks/useCrypto'
import { messageFields, encryptMessage, safeDecryptWithKeys, isMessageEncrypted } from '../lib/crypto'

const REACTIONS = ['❤️','🔥','😍','😂','👍','💔']
const VALID_REACTIONS = new Set(REACTIONS)
const GROUP_DIFF_SECONDS = 121
const GRAD = 'var(--bubble-mine, linear-gradient(135deg, #C8334A, #8B1A2C))'
const WAVE_H = [
  3,5,8,6,4,7,11,15,19,22,17,13,8,5,7,12,18,24,28,24,19,14,9,
  6,4,8,13,19,25,30,26,21,16,11,7,5,9,15,21,27,30,25,19,13,8,
  5,8,13,18,22,26,22,17,12,7,4,6,10,14,18,13,8,5
]

/* ─────────────────────────────────────────────────────────────────────────────
 * UTILS
 * ──────────────────────────────────────────────────────────────────────────── */
function pad(n) { return String(n).padStart(2,'0') }

function fmtTime(d) {
  const dt = new Date(d)
  return `${pad(dt.getHours())}:${pad(dt.getMinutes())}`
}

function fmtDateSep(d) {
  const dt = new Date(d)
  const now = new Date()
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (dt.toDateString() === now.toDateString()) return 'Сегодня'
  if (dt.toDateString() === yesterday.toDateString()) return 'Вчера'
  return dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}

function diffDate(a, b) {
  return new Date(a).toDateString() !== new Date(b).toDateString()
}

function fmtDuration(sec) {
  if (!sec) return '0:00'
  const mins = Math.floor(sec / 60)
  const secs = sec % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

function _fmtRecordTime(sec) {
  const mins = Math.floor(sec / 60)
  const secs = sec % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

function fmtLastSeen(ts) {
  if (!ts) return 'не в сети'
  const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000)
  if (diff < 60) return 'в сети'
  if (diff < 3600) return `был(а) ${Math.floor(diff / 60)} мин. назад`
  if (diff < 86400) return `был(а) ${Math.floor(diff / 3600)} ч. назад`
  return 'был(а) давно'
}

function isOnline(ts) {
  if (!ts) return false
  return (Date.now() - new Date(ts).getTime()) < 120000
}

function isSameGroup(msg1, msg2) {
  if (!msg1 || !msg2) return false
  if (msg1.user_id !== msg2.user_id) return false
  const diff = Math.abs(new Date(msg2.created_at) - new Date(msg1.created_at)) / 1000
  return diff <= GROUP_DIFF_SECONDS
}

function isLastInGroup(msg, nextMsg) {
  return !isSameGroup(msg, nextMsg)
}

function isFirstInGroup(msg, prevMsg) {
  return !isSameGroup(prevMsg, msg)
}

function needAvatar(msg, nextMsg, uid) {
  if (msg.user_id === uid) return false
  if (!nextMsg) return true
  if (nextMsg.user_id !== msg.user_id) return true
  if (diffDate(msg.created_at, nextMsg.created_at)) return true
  return false
}

function _shouldShowAvatar(msg, nextMsg) {
  if (!nextMsg) return true
  if (nextMsg.user_id !== msg.user_id) return true
  if (diffDate(msg.created_at, nextMsg.created_at)) return true
  return false
}

function hasValidReactions(reactions) {
  if (!reactions) return false
  const validKeys = Object.keys(reactions).filter(k => VALID_REACTIONS.has(k))
  return validKeys.length > 0
}

// Render user content as React text nodes, including labels and highlighted matches.
function parseText(text) {
  const tokens = /(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>]+|\*\*[^*\n]+\*\*|\*[^*\n]+\*|__[^_\n]+__|~~[^~\n]+~~|\x60[^\x60\n]+\x60|^> [^\n]+)/gm
  return text.split(tokens).map((part, i) => {
    if (i % 2 === 0) return part
    const link = part.match(/^\[([^\]]+)\]\((.+)\)$/)
    if (link || /^https?:\/\//.test(part)) {
      return <a key={i} href={link ? link[2] : part} target="_blank" rel="noopener noreferrer"
        style={{ color: 'inherit', textDecoration: 'underline' }}>{link ? link[1] : part}</a>
    }
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2,-2)}</strong>
    if (part.startsWith('*')) return <em key={i}>{part.slice(1,-1)}</em>
    if (part.startsWith('__')) return <u key={i}>{part.slice(2,-2)}</u>
    if (part.startsWith('~~')) return <s key={i}>{part.slice(2,-2)}</s>
    if (part.startsWith('> ')) return <span key={i} style={{ borderLeft: '3px solid currentColor', paddingLeft: 8 }}>{part.slice(2)}</span>
    return <code key={i}>{part.slice(1,-1)}</code>
  })
}

async function compressImage(file) {
  return new Promise((resolve,reject) => {
    const img = new Image()
    const objectUrl = URL.createObjectURL(file)
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Invalid image')) }
    img.src = objectUrl
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const canvas = document.createElement('canvas')
      const maxSize = 1280
      let width = img.width
      let height = img.height
      if (width > height && width > maxSize) {
        height = Math.round((height * maxSize) / width)
        width = maxSize
      } else if (height > maxSize) {
        width = Math.round((width * maxSize) / height)
        height = maxSize
      }
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, width, height)
      canvas.toBlob(resolve, 'image/jpeg', 0.85)
    }
  })
}

/* ─────────────────────────────────────────────────────────────────────────────
 * COMPONENTS
 * ──────────────────────────────────────────────────────────────────────────── */

function Avatar({ url, size }) {
  const [err, setErr] = useState(false)
  const s = size || 40
  return (
    <div style={{
      width: s, height: s, borderRadius: '50%', overflow: 'hidden', flexShrink: 0,
      background: GRAD, display: 'flex', alignItems: 'center', justifyContent: 'center'
    }}>
      {url && !err
        ? <img src={url} onError={() => setErr(true)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : <svg viewBox="0 0 40 40" width={s} height={s} fill="none">
            <circle cx="20" cy="15" r="7" fill="rgba(255,255,255,.85)" />
            <path d="M5 37c0-8.3 6.7-15 15-15s15 6.7 15 15" fill="rgba(255,255,255,.65)" />
          </svg>
      }
    </div>
  )
}

const VideoCircle = memo(function VideoCircle({ url, isMine, time, readAt }) {
  const [playing, setPlaying] = useState(false)
  const [ended, setEnded]     = useState(false)
  const videoRef      = useRef(null)
  const touchStart    = useRef(0)

  function toggle() {
    const v = videoRef.current
    if (!v) return
    if (playing) {
      v.pause()
      setPlaying(false)
    } else {
      if (ended) { v.currentTime = 0; setEnded(false) }
      v.play().catch(() => {})
      setPlaying(true)
    }
  }

  useEffect(() => () => videoRef.current?.pause(), [])

  const showOverlay = !playing

  return (
    <div
      onTouchStart={_e => { touchStart.current = Date.now() }}
      onTouchEnd={e => {
        const dur = Date.now() - touchStart.current
        if (dur < 400) { e.stopPropagation(); toggle() }
        // долгое нажатие — не перехватываем, родитель откроет контекстное меню
      }}
      onMouseDown={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); toggle() }}
      style={{
        position: 'relative', display: 'inline-block',
        cursor: 'pointer', userSelect: 'none', WebkitUserSelect: 'none',
        WebkitTapHighlightColor: 'transparent'
      }}
    >
      {/* круг */}
      <div style={{
        width: 180, height: 180, borderRadius: '50%', overflow: 'hidden',
        border: `2.5px solid ${isMine ? '#C8334A' : 'rgba(200,51,74,0.35)'}`,
        boxShadow: '0 2px 16px rgba(0,0,0,0.22)'
      }}>
        <video
          ref={videoRef}
          src={url}
          playsInline
          preload="metadata"
          onEnded={() => { setPlaying(false); setEnded(true) }}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </div>

      {/* overlay: play / replay */}
      {showOverlay && (
        <div style={{
          position: 'absolute', inset: 0, borderRadius: '50%',
          background: 'rgba(0,0,0,0.32)',
          display: 'flex', alignItems: 'center', justifyContent: 'center'
        }}>
          <div style={{
            width: 56, height: 56, borderRadius: '50%',
            background: 'rgba(0,0,0,0.55)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 0 0 2px rgba(255,255,255,0.18)'
          }}>
            {ended
              ? /* replay icon */
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="1 4 1 10 7 10"/>
                    <path d="M3.51 15a9 9 0 1 0 .49-4.65"/>
                  </svg>
              : /* play icon */
                <svg viewBox="0 0 24 24" width="24" height="24" fill="white">
                    <polygon points="7,4 20,12 7,20"/>
                  </svg>
            }
          </div>
        </div>
      )}

      {/* время + галочки */}
      <div style={{
        position: 'absolute', bottom: 12, right: 14,
        background: 'rgba(0,0,0,0.55)', borderRadius: 6,
        padding: '2px 7px', fontSize: 10, color: 'white', pointerEvents: 'none',
        fontFamily: 'monospace', display: 'flex', alignItems: 'center', gap: 4
      }}>
        {time}
        {isMine && (
          readAt
            ? <svg aria-label="Прочитано" viewBox="0 0 20 9" width="18" height="8" fill="none">
                <path d="M1 4.5l3 3L11 1" stroke="#abf7ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M7 4.5l3 3L17 1" stroke="#abf7ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            : <svg aria-label="Отправлено" viewBox="0 0 20 9" width="18" height="8" fill="none">
                <path d="M1 4.5l3 3L11 1" stroke="rgba(255,255,255,0.8)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M7 4.5l3 3L17 1" stroke="rgba(255,255,255,0.4)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
        )}
      </div>
    </div>
  )
})

const VoiceMessage = memo(function VoiceMessage({ url, isMine, dark, duration, time, readAt }) {
  const [playing, setPlaying]   = useState(false)
  const [progress, setProgress] = useState(0)
  const audioRef = useRef(null)
  const MUTED_C = dark ? '#8A5060' : '#9A6070'
  const BAR_W = 2, BAR_GAP = 1, BAR_MAX_H = 28
  const svgW = WAVE_H.length * (BAR_W + BAR_GAP)

  function toggle() {
    const a = audioRef.current
    if (!a) return
    if (playing) { a.pause(); setPlaying(false) }
    else {
      a.play().catch(err => console.error('audio play error:', err))
    }
  }
  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onPlay    = () => setPlaying(true)
    const onPause   = () => setPlaying(false)
    const onEnded   = () => { setPlaying(false); setProgress(0) }
    const onTimeUpd = () => setProgress(a.currentTime / (a.duration || 1))
    a.addEventListener('play',       onPlay)
    a.addEventListener('pause',      onPause)
    a.addEventListener('ended',      onEnded)
    a.addEventListener('timeupdate', onTimeUpd)
    return () => {
      a.pause()
      a.removeEventListener('play',       onPlay)
      a.removeEventListener('pause',      onPause)
      a.removeEventListener('ended',      onEnded)
      a.removeEventListener('timeupdate', onTimeUpd)
    }
  }, [])

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10,
      padding: '8px 14px 8px 10px', borderRadius: 18, minWidth: 220,
      background: isMine ? 'var(--bubble-mine, linear-gradient(135deg, #C8334A, #8B1A2C))' : (dark ? '#1E0A10' : '#fff'),
      border: isMine ? 'none' : '0.5px solid rgba(200,51,74,0.15)' }}>
      {/* скрытый audio элемент — нужен для надёжного воспроизведения на iOS */}
      <audio ref={audioRef} src={url} preload="none" style={{ display: 'none' }} />
      <button onClick={toggle} style={{ width: 36, height: 36, borderRadius: '50%',
        border: 'none', cursor: 'pointer', flexShrink: 0,
        background: isMine ? 'rgba(255,255,255,0.22)' : 'rgba(200,51,74,0.1)',
        display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill={isMine ? 'white' : '#C8334A'}>
          {playing
            ? <><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></>
            : <polygon points="5,3 19,12 5,21"/>}
        </svg>
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <svg viewBox={`0 0 ${svgW} ${BAR_MAX_H}`} width={svgW} height={BAR_MAX_H} style={{ display: 'block', maxWidth: '100%' }}>
          {WAVE_H.map((h, i) => (
            <rect
              key={i}
              x={i * (BAR_W + BAR_GAP)}
              y={BAR_MAX_H - h}
              width={BAR_W}
              height={h}
              rx={1}
              fill={
                progress * WAVE_H.length > i
                  ? (isMine ? 'rgba(255,255,255,0.92)' : '#C8334A')
                  : (isMine ? 'rgba(255,255,255,0.30)' : 'rgba(200,51,74,0.22)')
              }
            />
          ))}
        </svg>
        <div style={{ fontSize: 10, marginTop: 3, display: 'flex', alignItems: 'center', gap: 4,
          color: isMine ? 'rgba(255,255,255,0.65)' : MUTED_C }}>
          <span>{fmtDuration(duration || 0)} · {time}</span>
          {isMine && (
            readAt
              ? <svg aria-label="Прочитано" viewBox="0 0 20 9" width="18" height="8" fill="none">
                  <path d="M1 4.5l3 3L11 1" stroke="#abf7ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                  <path d="M7 4.5l3 3L17 1" stroke="#abf7ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              : <svg aria-label="Отправлено" viewBox="0 0 20 9" width="18" height="8" fill="none">
                  <path d="M1 4.5l3 3L11 1" stroke="rgba(255,255,255,0.7)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                  <path d="M7 4.5l3 3L17 1" stroke="rgba(255,255,255,0.35)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
          )}
        </div>
      </div>
    </div>
  )
})

const ReplyPreview = memo(function ReplyPreview({ msg, isMine, dark, uid, partnerName }) {
  const MUTED_C = dark ? '#8A5060' : '#9A6070'
  return (
    <div style={{ display: 'flex', gap: 6, marginBottom: 5,
      borderLeft: '3px solid #C8334A', paddingLeft: 8, opacity: 0.82 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: '#C8334A', fontWeight: 600, marginBottom: 1 }}>
          {msg.user_id === uid ? 'Вы' : (partnerName || 'Партнёр')}
        </div>
        <div style={{ fontSize: 12, color: isMine ? 'rgba(255,255,255,0.72)' : MUTED_C,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {msg.photo_url && !msg.text ? 'Фото' : (msg.text || '')}
        </div>
      </div>
      {msg.photo_url && !isPrivate(msg.photo_url) && (
        <img src={msg.photo_url} style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}/>
      )}
    </div>
  )
})

const Reactions = memo(function Reactions({ reactions, uid, onReact, msgId, isMine, dark }) {
  const valid = Object.entries(reactions).filter(([e]) => VALID_REACTIONS.has(e))
  if (valid.length === 0) return null

  return (
    <div style={{
      display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 3,
      justifyContent: isMine ? 'flex-end' : 'flex-start'
    }}>
      {valid.map(([emoji, users]) => users.length > 0 && (
        <button
          key={emoji}
          onClick={() => onReact(msgId, emoji)}
          style={{
            background: users.includes(uid)
              ? 'rgba(200,51,74,0.2)'
              : (dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'),
            border: users.includes(uid)
              ? '1px solid rgba(200,51,74,0.5)'
              : '1px solid transparent',
            borderRadius: 999, padding: '3px 10px', fontSize: 13, cursor: 'pointer',
            display: 'flex', alignItems: 'center', gap: 4,
          }}
        >
          {emoji}
          <span style={{ fontSize: 11, color: dark ? '#C4909A' : '#9A6070' }}>
            {users.length}
          </span>
        </button>
      ))}
    </div>
  )
})

const TextBubble = memo(function TextBubble({ msg, isMine, dark, radius, bg, color, replyData, uid, partnerName, onPhotoOpen }) {
  const onlyPhoto = msg.photo_url && !msg.text && !msg._decryptFailed
  if (msg._decryptFailed) {
    return (
      <div style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '8px 12px', background: bg, borderRadius: radius,
        border: '0.5px solid rgba(200,51,74,0.3)', maxWidth: 'min(73vw,340px)',
        fontSize: 13, color: dark ? 'rgba(245,232,234,0.5)' : 'rgba(28,10,14,0.45)',
        fontStyle: 'italic',
      }}>
        🔒 Не удалось расшифровать сообщение
      </div>
    )
  }
  return (
    <div style={{
      display: 'inline-block',
      padding: onlyPhoto && !replyData ? 4 : '9px 13px 7px',
      background: bg,
      color: color,
      borderRadius: radius,
      border: isMine ? 'none' : `0.5px solid rgba(200,51,74,0.15)`,
      boxShadow: dark ? '0 1px 4px rgba(0,0,0,0.18)' : '0 1px 4px rgba(0,0,0,0.08)',
      fontSize: 15, lineHeight: 1.45,
      wordBreak: 'break-word', whiteSpace: 'pre-wrap',
      maxWidth: 'min(73vw,340px)',
      animation: 'msgIn 0.2s ease both',
    }}>
      {replyData && (
        <ReplyPreview msg={replyData} isMine={isMine} dark={dark} uid={uid} partnerName={partnerName} />
      )}
      {msg.photo_url && (
        <img
          src={msg.photo_url}
          alt=""
          loading="lazy"
          onClick={e => { e.stopPropagation(); onPhotoOpen?.(msg.photo_url) }}
          onError={e => { e.target.style.display = 'none' }}
          style={{
            maxWidth: '100%', maxHeight: 280,
            borderRadius: msg.text ? 10 : 14,
            display: 'block', marginBottom: msg.text ? 6 : 0,
            marginTop: replyData ? 6 : 0,
            cursor: 'pointer',
          }}
        />
      )}
      {msg.text && (
        <span>{parseText(msg.text)}</span>
      )}
      <div style={{
        fontSize: 11, opacity: 0.83, float:'right', margin:'6px 0 0 10px',
        display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 3
      }}>
        {msg.edited_at && <span style={{ fontSize: 10 }}>ред.</span>}
        {fmtTime(msg.created_at)}
        {isMine && (
          msg.read_at
            ? <svg aria-label="Прочитано" viewBox="0 0 20 9" width="20" height="9" fill="none">
                <path d="M1 4.5l3 3L11 1" stroke="#abf7ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M7 4.5l3 3L17 1" stroke="#abf7ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            : <svg aria-label="Отправлено" viewBox="0 0 20 9" width="20" height="9" fill="none">
                <path d="M1 4.5l3 3L11 1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M7 4.5l3 3L17 1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" opacity="0.4"/>
              </svg>
        )}
      </div>
    </div>
  )
})

const Message = memo(function Message({
  msg: raw, roomKeys, isMine, dark, uid, partnerName, partnerAvatar: _partnerAvatar,
  onLongPress, onReact, onReply, onPhotoOpen,
  isFirst: _isFirst, isLast, showAv: _showAv,
  messages,
}) {
  const readAt = raw.read_at || null
  const timerRef    = useRef(null)
  const movedRef    = useRef(false)
  const posRef      = useRef({ x: 0, y: 0 })
  const lastTap     = useRef(0)
  const bubbleRef   = useRef(null)
  const { message: msg, waiting, failed, retry } = useChatMedia(raw, roomKeys, bubbleRef)
  const swipeStartX = useRef(0)
  const swipingRef  = useRef(false)
  const isTouchRef  = useRef(false)
  const [swipeDx, setSwipeDx] = useState(0)

  const replyData = useMemo(() =>
    msg.reply_to_id ? (messages?.find(m => m.id === msg.reply_to_id) || null) : null
  , [msg.reply_to_id, messages])

  const radius = isMine
    ? (isLast ? '18px 18px 4px 18px' : '18px 18px 8px 18px')
    : (isLast ? '18px 18px 18px 4px' : '18px 18px 18px 8px')

  const bubbleBg    = isMine ? 'var(--bubble-mine, linear-gradient(135deg, #C8334A, #8B1A2C))' : (dark ? '#3b2330' : '#FFFFFF')
  const bubbleColor = isMine ? 'white' : (dark ? '#F5E8EA' : '#1C0A0E')

  function startPress(x, y) {
    movedRef.current = false
    posRef.current = { x, y }
    timerRef.current = setTimeout(() => {
      if (!movedRef.current) {
        navigator.vibrate?.(8)
        onLongPress(msg)
      }
    }, 490)
  }
  function onMovePress(e) {
    const t = e.touches?.[0] || e
    if (Math.abs(t.clientX - posRef.current.x) > 10 || Math.abs(t.clientY - posRef.current.y) > 10) {
      movedRef.current = true
      clearTimeout(timerRef.current)
    }
  }
  function endPress() { clearTimeout(timerRef.current) }
  function handleTap() {
    const now = Date.now()
    if (now - lastTap.current < 300) onReact(msg.id, '❤️')
    lastTap.current = now
  }

  // swipe to reply
  function onSwipeStart(e) {
    swipeStartX.current = e.touches[0].clientX
    swipingRef.current = true
  }
  function onSwipeMove(e) {
    if (!swipingRef.current) return
    const dx = e.touches[0].clientX - swipeStartX.current
    const rightDir = isMine ? dx < 0 : dx > 0
    if (!rightDir) return
    const clamped = Math.min(Math.abs(dx), 68) * (isMine ? -1 : 1)
    setSwipeDx(clamped)
    if (bubbleRef.current) bubbleRef.current.style.transform = `translateX(${clamped}px)`
  }
  function onSwipeEnd() {
    if (!swipingRef.current) return
    swipingRef.current = false
    if (Math.abs(swipeDx) >= 55) {
      navigator.vibrate?.(10)
      onReply?.(msg.id)
    }
    setSwipeDx(0)
    if (bubbleRef.current) {
      bubbleRef.current.style.transition = 'transform 0.2s cubic-bezier(0.25,1,0.5,1)'
      bubbleRef.current.style.transform  = 'translateX(0)'
      setTimeout(() => { if (bubbleRef.current) bubbleRef.current.style.transition = '' }, 220)
    }
  }

  return (
    <div style={{ position: 'relative', WebkitUserSelect: 'none', userSelect: 'none' }}>
      {/* reply arrow hint */}
      {Math.abs(swipeDx) > 18 && (
        <div style={{
          position: 'absolute', top: '50%', transform: 'translateY(-50%)',
          [isMine ? 'right' : 'left']: Math.abs(swipeDx) + 6,
          width: 26, height: 26, borderRadius: '50%',
          background: 'rgba(200,51,74,0.18)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          opacity: Math.min(Math.abs(swipeDx) / 55, 1),
          pointerEvents: 'none', zIndex: 1,
        }}>
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="#C8334A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 17 4 12 9 7"/><line x1="20" y1="12" x2="4" y2="12"/>
          </svg>
        </div>
      )}

      <div
        ref={bubbleRef}
        onTouchStart={e => { isTouchRef.current = true; const t = e.touches[0]; startPress(t.clientX, t.clientY); onSwipeStart(e) }}
        onTouchMove={e => { onMovePress(e); onSwipeMove(e) }}
        onTouchEnd={() => { endPress(); handleTap(); onSwipeEnd(); setTimeout(() => { isTouchRef.current = false }, 500) }}
        onTouchCancel={() => { endPress(); onSwipeEnd(); setTimeout(() => { isTouchRef.current = false }, 500) }}
        onMouseDown={e => { if (!isTouchRef.current) startPress(e.clientX, e.clientY) }}
        onMouseMove={e => { if (!isTouchRef.current) onMovePress(e) }}
        onMouseUp={() => { if (!isTouchRef.current) { endPress(); handleTap() } }}
        onMouseLeave={endPress}
        onContextMenu={e => { e.preventDefault(); onLongPress(msg) }}
      >
        {waiting ? (
          <button type="button" disabled={!failed} onClick={retry}
            style={{ border: 0, borderRadius: 16, padding: 14, color: bubbleColor, background: bubbleBg }}>
            {failed ? 'Вложение недоступно · Повторить' : 'Открываем вложение…'}
          </button>
        ) : msg.is_video_circle && msg.video_url ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: isMine ? 'flex-end' : 'flex-start' }}>
            {replyData && (
              <div style={{
                padding: '7px 12px', borderRadius: 14, maxWidth: 220,
                background: isMine ? 'linear-gradient(135deg,#C8334A,#8B1A2C)' : (dark ? '#1E0A10' : '#fff'),
                border: isMine ? 'none' : '0.5px solid rgba(200,51,74,0.15)',
              }}>
                <ReplyPreview msg={replyData} isMine={isMine} dark={dark} uid={uid} partnerName={partnerName} />
              </div>
            )}
            <VideoCircle url={msg.video_url} isMine={isMine} time={fmtTime(msg.created_at)} readAt={readAt} />
          </div>
        ) : msg.is_voice && msg.audio_url ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {replyData && (
              <div style={{
                padding: '7px 12px', borderRadius: 14, maxWidth: 240,
                background: isMine ? 'linear-gradient(135deg,#C8334A,#8B1A2C)' : (dark ? '#1E0A10' : '#fff'),
                border: isMine ? 'none' : '0.5px solid rgba(200,51,74,0.15)',
              }}>
                <ReplyPreview msg={replyData} isMine={isMine} dark={dark} uid={uid} partnerName={partnerName} />
              </div>
            )}
            <VoiceMessage url={msg.audio_url} isMine={isMine} duration={msg.duration} time={fmtTime(msg.created_at)} dark={dark} readAt={readAt} />
          </div>
        ) : (
          <TextBubble
            msg={msg} isMine={isMine} dark={dark} radius={radius} bg={bubbleBg} color={bubbleColor}
            replyData={replyData} uid={uid} partnerName={partnerName} onPhotoOpen={onPhotoOpen}
          />
        )}

        {hasValidReactions(msg.reactions) && (
          <Reactions reactions={msg.reactions} uid={uid} onReact={onReact} msgId={msg.id} isMine={isMine} dark={dark} />
        )}
      </div>
    </div>
  )
})

const PhotoLightbox = memo(function PhotoLightbox({ url, onClose }) {
  useEffect(() => {
    const fn = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [onClose])
  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, zIndex: 500,
      background: 'rgba(0,0,0,0.93)', backdropFilter: 'blur(12px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center'
    }}>
      <img
        src={url}
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: '96vw', maxHeight: '88dvh', borderRadius: 12, objectFit: 'contain' }}
      />
      <button onClick={onClose} style={{
        position: 'absolute', top: 'max(16px, env(safe-area-inset-top, 16px))', right: 16,
        width: 36, height: 36, borderRadius: '50%',
        background: 'rgba(255,255,255,0.14)', border: 'none', cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center'
      }}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="white" strokeWidth="2.2">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>
  )
})

const ContextMenu = memo(function ContextMenu({ menu, favorite, onFavorite, dark, onClose, onEdit, onDelete, onPin, onCopy: _onCopy, onReply, onReact }) {
  if (!menu) return null

  const menuBg    = dark ? '#1E0A10' : '#fff'
  const menuColor = dark ? '#F5E8EA' : '#1C0A0E'
  const divColor  = dark ? 'rgba(232,85,106,0.1)' : 'rgba(200,51,74,0.08)'

  const btnStyle = {
    width: '100%', padding: '13px 18px',
    display: 'flex', alignItems: 'center', gap: 13,
    background: 'none', border: 'none', borderBottom: `0.5px solid ${divColor}`,
    cursor: 'pointer', fontSize: 15, color: menuColor,
    textAlign: 'left', fontFamily: 'inherit',
  }

  const Icon = ({ d, stroke }) => (
    <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke={stroke || '#C8334A'} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )

  return (
    <>
      <div
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(8px)' }}
      />
      <div style={{
        position: 'fixed', top: '50%', left: '50%',
        transform: 'translate(-50%, -50%)',
        zIndex: 301,
        background: menuBg,
        borderRadius: 22,
        overflowY: 'auto', maxHeight:'85dvh',
        minWidth: 252,
        maxWidth: 'calc(100vw - 48px)',
        boxShadow: dark
          ? '0 16px 56px rgba(0,0,0,0.6), 0 0 0 0.5px rgba(232,85,106,0.18)'
          : '0 16px 56px rgba(0,0,0,0.18), 0 0 0 0.5px rgba(200,51,74,0.12)',
        animation: 'ctxIn 0.18s cubic-bezier(0.34,1.56,0.64,1) both'
      }}>
        {/* Реакции */}
        <div style={{
          display: 'flex', justifyContent: 'space-around',
          padding: '12px 8px 10px',
          borderBottom: `0.5px solid ${divColor}`,
        }}>
          {REACTIONS.map(r => (
            <button
              key={r}
              onClick={() => { onReact(menu.msgId, r); onClose() }}
              style={{ fontSize: 24, padding: '4px 6px', background: 'none', border: 'none', cursor: 'pointer', borderRadius: 10, transition: 'transform 0.12s' }}
              onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.35)' }}
              onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)' }}
            >{r}</button>
          ))}
        </div>

        {/* Действия */}
        <button style={btnStyle} onClick={() => { onReply(menu.msgId); onClose() }}>
          <Icon d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
          Ответить
        </button>

        <button style={btnStyle} onClick={() => { onFavorite(menu.msgId); onClose() }}>
          <Icon d="M5 3h14v18l-7-5-7 5z" />
          {favorite ? 'Убрать из избранного' : 'В избранное'}
        </button>
        {menu.isMe && menu.text && (
          <button style={btnStyle} onClick={() => { onEdit(menu.msgId, menu.text); onClose() }}>
            <Icon d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7M18.5 2.5a2.1 2.1 0 013 3L12 15l-4 1 1-4z" />
            Редактировать
          </button>
        )}

        {menu.text && (
          <button style={btnStyle} onClick={() => { navigator.clipboard?.writeText(menu.text); onClose() }}>
            <Icon d="M8 4H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2h-2M16 2H8a2 2 0 00-2 2v0a2 2 0 002 2h8a2 2 0 002-2v0a2 2 0 00-2-2z" />
            Копировать
          </button>
        )}

        <button
          style={{ ...btnStyle, borderBottom: menu.isMe ? `0.5px solid ${divColor}` : 'none' }}
          onClick={() => { onPin(menu.msgId); onClose() }}
        >
          <Icon d="M12 17v5M5 17h14v-1.76a2 2 0 00-1.11-1.79l-1.78-.9A2 2 0 0115 10.76V6h1a2 2 0 000-4H8a2 2 0 000 4h1v4.76a2 2 0 01-1.11 1.79l-1.78.9A2 2 0 005 15.24V17z" />
          {menu.isPinned ? 'Открепить' : 'Закрепить'}
        </button>

        {menu.isMe && (
          <button
            style={{ ...btnStyle, color: '#E0404A', borderBottom: 'none' }}
            onClick={() => { onDelete(menu.msgId); onClose() }}
          >
            <Icon d="M3 6h18M19 6l-1 14H6L5 6M10 11v6M14 11v6M9 6V4h6v2" stroke="#E0404A" />
            Удалить
          </button>
        )}
      </div>
    </>
  )
})

const SearchOverlay = memo(function SearchOverlay({ messages, favorites, dark, onClose, loadMore, loadingMore, allLoaded }) {
  const [query, setQuery] = useState('')
  const [idx, setIdx]     = useState(0)
  const [savedOnly, setSavedOnly] = useState(false)

  const SURF_S  = dark ? '#1E0A10' : '#FFFFFF'
  const INK_S   = dark ? '#F5E8EA' : '#1C0A0E'
  const MUTED_S = dark ? '#8A5060' : '#9A6070'
  const BDR_S   = dark ? 'rgba(232,85,106,0.18)' : 'rgba(200,51,74,0.13)'

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q && !savedOnly) return []
    return messages.filter(m => (!savedOnly || favorites.includes(m.id)) && (!q || m.text?.toLowerCase().includes(q)))
  }, [query, messages, favorites, savedOnly])

  const goTo = useCallback((i) => {
    const msg = results[i]; if (!msg) return
    setIdx(i)
    document.querySelector(`[data-msg-id="${msg.id}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [results])

  useEffect(() => {
    const fn = e => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowUp')   { e.preventDefault(); goTo(Math.max(0, idx - 1)) }
      if (e.key === 'ArrowDown') { e.preventDefault(); goTo(Math.min(results.length - 1, idx + 1)) }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [idx, results.length, onClose, goTo])

  function highlight(text) {
    if (!text || !query.trim()) return text || ''
    const safe = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return text.split(new RegExp('(' + safe + ')', 'gi')).map((part, i) =>
      i % 2 ? <mark key={i} style={{ background: '#ffcbcf', borderRadius: 3 }}>{part}</mark> : part)
  }

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 50, background: SURF_S, display: 'flex', flexDirection: 'column' }}>
      <div style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10,
        borderBottom: `0.5px solid ${BDR_S}`, flexShrink: 0 }}>
        <button onClick={onClose} style={{ background: 'none', border: 'none',
          cursor: 'pointer', color: '#C8334A', fontSize: 22, lineHeight: 1, padding: '2px 4px' }}>←</button>
        <input autoFocus value={query} onChange={e => { setQuery(e.target.value); setIdx(0) }}
          placeholder="Поиск по сообщениям..."
          style={{ flex: 1, minWidth: 0, border: 'none', background: 'none', fontSize: 16,
            color: INK_S, outline: 'none', fontFamily: "'DM Sans',sans-serif" }}/>
        {results.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <span style={{ fontSize: 12, color: MUTED_S }}>{idx + 1}/{results.length}</span>
            <button onClick={() => goTo(Math.max(0, idx - 1))}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#C8334A', fontSize: 18 }}>↑</button>
            <button onClick={() => goTo(Math.min(results.length - 1, idx + 1))}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#C8334A', fontSize: 18 }}>↓</button>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 12px', gap: 8 }}>
        <button aria-pressed={savedOnly} onClick={() => { setSavedOnly(!savedOnly); setIdx(0) }}
          style={{ padding: '9px 14px', borderRadius: 20, color: savedOnly ? 'white' : INK_S, background: savedOnly ? GRAD : 'transparent', border: '1px solid #d94665' }}>
          ★ Избранное
        </button>
        {!allLoaded && <button onClick={loadMore} disabled={loadingMore} style={{ border: 0, color: INK_S, background: 'none' }}>
          {loadingMore ? 'Загрузка…' : 'Искать в более ранних'}
        </button>}
      </div>
      <div style={{ flex: 1, overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
        {(query || savedOnly) && results.length === 0 && (
          <div style={{ textAlign: 'center', padding: '40px 20px', color: MUTED_S, fontSize: 14 }}>
            {savedOnly ? 'В загруженной переписке нет подходящих закладок. Удерживайте сообщение, чтобы добавить его в избранное на этом устройстве.' : 'Ничего не найдено'}
          </div>
        )}
        {results.map((msg, i) => (
          <div key={msg.id} onClick={() => { goTo(i); onClose() }} style={{
            padding: '10px 16px', borderBottom: `0.5px solid ${BDR_S}`,
            background: i === idx ? 'rgba(200,51,74,0.08)' : 'none', cursor: 'pointer' }}>
            <div style={{ fontSize: 11, color: '#C8334A', marginBottom: 3 }}>{fmtDateSep(msg.created_at)}</div>
            <div style={{ fontSize: 14, color: INK_S, overflowWrap: 'anywhere' }}>
              {highlight(msg.text || (msg.photo_url ? 'Фото' : msg.is_voice ? 'Аудио' : msg.is_video_circle ? 'Видео' : 'Сообщение'))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
})

/* ─────────────────────────────────────────────────────────────────────────────
 * CHAT */
export default function Chat({ session, profile, darkMode }) {
  const [messages, setMessages] = useState([])
  const [partner, setPartner] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [allLoaded, setAllLoaded] = useState(false)

  const [newText, setNewText] = useState('')
  const [sending, setSending] = useState(false)
  const [showDown, setShowDown] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [partnerTyping, setPartnerTyping] = useState(false)
  const [partnerRecording, setPartnerRecording] = useState(null) // 'voice' | 'video' | null
  const broadcastRef = useRef(null)

  const [photoFile, setPhotoFile] = useState(null)
  const [photoPreview, setPhotoPreview] = useState(null)
  const [recording, setRecording] = useState(false)
  const [voiceRec, setVoiceRec] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)

  const [editingId, setEditingId] = useState(null)
  const [replyTo, setReplyTo] = useState(null)
  const [ctxMenu, setCtxMenu] = useState(null)
  const [lightboxUrl, setLightboxUrl] = useState(null)
  const [partnerLastSeen, setPartnerLastSeen] = useState(null)

  const listRef = useRef(null)
  const photoRef = useRef(null)
  const videoFileRef = useRef(null)
  const previewVidRef = useRef(null)
  const recorderRef = useRef(null)
  const chunksRef = useRef([])
  const streamRef = useRef(null)
  const cancelledRef = useRef(false)
  const typingTimer = useRef(null)
  const recTimer = useRef(null)
  const voiceRecRef = useRef(null)
  const voiceChunks = useRef([])
  const voiceStream = useRef(null)
  const voiceSecRef = useRef(0)
  const voiceCancelledRef = useRef(false)

  // ── E2EE ────────────────────────────────────────────────────────────────────
  const { roomKey, roomKeys, cryptoError, refreshKeys } = useCrypto(session, profile)
  const [sendError, setSendError] = useState('')
  const [loadError, setLoadError] = useState(false)
  const beforeEdit = useRef('')
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  // Enrich a raw DB message with decrypted text (mutates a copy, never original)
  const decryptMsg = useCallback(async (m) => {
    if (!isMessageEncrypted(m)) return m
    if (!roomKeys.length) return { ...m, text: null, _decryptFailed: true }
    const { ok, text } = await safeDecryptWithKeys(m.ciphertext, roomKeys)
    return ok
      ? { ...m, text, _decryptFailed: false }
      : { ...m, text: null, _decryptFailed: true }
  }, [roomKeys])

  const decryptBatch = useCallback(
    (msgs) => Promise.all((msgs || []).map(decryptMsg)),
    [decryptMsg],
  )

  // Долгоживущая realtime-подписка создаётся один раз и иначе захватила бы
  // устаревший decryptMsg (с roomKey=null). Ref всегда указывает на актуальную
  // функцию — поэтому сообщения, пришедшие до готовности ключа шифрования,
  // расшифровываются сразу, а не остаются пустыми до перезагрузки страницы.
  const decryptMsgRef = useRef(decryptMsg)
  useEffect(() => { decryptMsgRef.current = decryptMsg }, [decryptMsg])

  // Re-decrypt all messages whenever the room keys become available / change
  useEffect(() => {
    if (!roomKeys?.length || !messages.length) return
    let cancelled = false
    const encrypted = messages.filter(isMessageEncrypted)
    decryptBatch(encrypted).then(batch => {
      if (cancelled) return
      const updated = new Map(encrypted.map((m, i) => [m, batch[i]]))
      setMessages(prev => prev.map(m => updated.get(m) || m))
    })
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKeys])
  // ─────────────────────────────────────────────────────────────────────────────

  const dark = darkMode
  const BG = dark ? '#200A10' : '#FBF0F2'
  const SURF = dark ? '#1E0A10' : '#FFFFFF'
  const INK = dark ? '#F5E8EA' : '#1C0A0E'
  const MUTED = dark ? '#D8AEBB' : '#845967'
  const BDR = dark ? 'rgba(232,85,106,0.18)' : 'rgba(200,51,74,0.13)'
  const ROSE = 'var(--rose, #C8334A)'
  const GRAD = 'var(--bubble-mine, linear-gradient(135deg, #C8334A, #8B1A2C))'
  const uid = session?.user?.id
  const pid = profile?.partner_id
  const favId = ['love.saved', uid, pid].join('.')
  const [favorites, setFavorites] = useState(() => {
    try {
      const ids = JSON.parse(localStorage.getItem(favId))
      return Array.isArray(ids) ? ids : []
    } catch { return [] }
  })
  function toggleFavorite(id) {
    const next = favorites.includes(id) ? favorites.filter(x => x !== id) : [...favorites, id]
    try {
      localStorage.setItem(favId, JSON.stringify(next))
      setFavorites(next)
    } catch { setSendError('Не удалось сохранить закладку на устройстве.') }
  }

  // The draft is scoped to this pair and tab. Do not persist edits or unencrypted drafts.
  const draftId = ['love.draft', uid, pid].join('.')
  const [draftReady, setDraftReady] = useState(false)
  const draftRun = useRef(0)
  useEffect(() => {
    if (!roomKeys.length || draftReady) return
    let cancelled = false
    async function restore() {
      try {
        const saved = sessionStorage.getItem(draftId)
        if (!saved) return
        const draft = await safeDecryptWithKeys(saved, roomKeys)
        if (!cancelled && draft.ok) setNewText(value => value || draft.text)
      } finally { if (!cancelled) setDraftReady(true) }
    }
    restore().catch(() => {})
    return () => { cancelled = true }
  }, [roomKeys, draftId, draftReady])
  useEffect(() => {
    if (!draftReady || !roomKey || editingId) return
    const run = ++draftRun.current
    if (!newText.trim()) {
      try { sessionStorage.removeItem(draftId) } catch { /* disabled storage */ }
      return
    }
    encryptMessage(newText, roomKey).then(envelope => {
      if (run === draftRun.current) sessionStorage.setItem(draftId, envelope)
    }).catch(() => {})
  }, [draftReady, draftId, newText, roomKey, editingId])

  // Фильтр только своей пары (uid + partner_id)
  const history = useRef([])
  const revision = useRef(0)
  const refreshId = useRef(0)
  const retryRefresh = useRef(null)
  const mounted = useRef(true)
  const videoTimeout = useRef(null)
  const requestingMedia = useRef(false)
  const morePending = useRef(false)
  const atBottom = useRef(true)
  const anchor = useRef(null)
  const inputRef = useRef(null)
  const [attachments, setAttachments] = useState(false)
  const [visible, setVisible] = useState(!document.hidden)
  const [unseen, setUnseen] = useState(false)

  useLayoutEffect(() => {
    history.current = messages
    const list = listRef.current
    if (!list) return
    if (anchor.current) {
      const { node, y } = anchor.current
      if (node.isConnected) list.scrollTop += node.getBoundingClientRect().top - y
      anchor.current = null
    } else if (atBottom.current) list.scrollTop = list.scrollHeight
  }, [messages, loading])

  useLayoutEffect(() => {
    const field = inputRef.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = Math.min(field.scrollHeight, 120) + 'px'
  }, [newText, loading, recording, voiceRec])

  useEffect(() => {
    const viewport = window.visualViewport
    const app = listRef.current?.closest('.app')
    if (!app) return
    const adjust = () => {
      const keyboard = viewport && window.innerHeight - viewport.height > 100 && viewport.scale === 1
      app.classList.toggle('chat-keyboard', !!keyboard)
      if (keyboard) {
        app.style.setProperty('--chat-height', viewport.height + 'px')
        app.style.setProperty('--chat-top', viewport.offsetTop + 'px')
      }
      if (atBottom.current) listRef.current.scrollTop = listRef.current.scrollHeight
    }
    const observer = new ResizeObserver(adjust)
    observer.observe(listRef.current)
    viewport?.addEventListener('resize', adjust)
    viewport?.addEventListener('scroll', adjust)
    return () => {
      observer.disconnect()
      viewport?.removeEventListener('resize', adjust)
      viewport?.removeEventListener('scroll', adjust)
      app.classList.remove('chat-keyboard')
    }
  }, [loading, pid])

  function pageQuery(cursor, limit) {
    let query = supabase.from('messages').select('*').in('user_id', [uid, pid].filter(Boolean))
      .order('created_at', { ascending:false }).order('id', { ascending:false }).limit(limit)
    if (cursor) {
      const { created_at: date, id } = cursor
      query = query.or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${id})`)
    }
    return query
  }

  async function decode(rows) {
    const decrypt = decryptMsgRef.current
    const batch = await Promise.all(rows.map(decrypt))
    return decrypt === decryptMsgRef.current ? batch : decode(rows)
  }

  async function loadMessages() {
    const refresh = ++refreshId.current
    const request = ++revision.current
    try {
      const { rows, complete } = await fetchHistory(pageQuery, history.current[0])
      if (request !== revision.current) return
      const batch = await decode(rows)
      if (request !== revision.current) return
      if (!atBottom.current && batch.some(m => m.user_id === pid && !m.read_at && !history.current.some(old => old.id === m.id))) setUnseen(true)
      setMessages(batch)
      setAllLoaded(complete)
      setLoadError(false)
    } catch {
      if (request === revision.current) setLoadError(true)
    } finally {
      if (request === revision.current) setLoading(false)
      else if (mounted.current && refreshId.current === refresh) {
        clearTimeout(retryRefresh.current)
        retryRefresh.current = setTimeout(loadMessages, 350)
      }
    }
  }

  async function loadMore() {
    if (morePending.current || allLoaded || !messages.length) return
    morePending.current = true
    setLoadingMore(true)
    const request = revision.current
    try {
      const { rows, complete } = await fetchHistory(pageQuery, null, messages[0])
      const batch = await decode(rows)
      if (request !== revision.current) return
      const node = listRef.current?.querySelector('[data-msg-id]')
      if (node) anchor.current = { node, y:node.getBoundingClientRect().top }
      setMessages(prev => [...batch, ...prev])
      setAllLoaded(complete)
    } catch { setSendError('Не удалось загрузить историю. Попробуйте ещё раз.') }
    finally { morePending.current = false; setLoadingMore(false) }
  }

  async function loadPartner() {
    if (!profile?.partner_id) return
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', profile.partner_id)
      .single()
    if (!data) return
    setPartner(data)
    setPartnerLastSeen(data?.last_seen || null)
  }

  async function updateLastSeen() {
    if (!uid) return
    await supabase.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', uid)
  }

  // A receipt means the message was on screen, not just downloaded in the background.
  const reading = useRef(new Set())
  useEffect(() => {
    const list = listRef.current
    if (!list || !pid || !online || !visible || showSearch || ctxMenu || lightboxUrl) return
    const unread = new Set(messages.filter(m => m.user_id === pid && !m.read_at && !m._decryptFailed).map(m => m.id))
    if (!unread.size) return
    const observer = new IntersectionObserver(async entries => {
      if (document.hidden) return
      const ids = entries.filter(e => e.isIntersecting).map(e => e.target.dataset.msgId)
        .filter(id => !reading.current.has(id)).slice(0,200)
      if (!ids.length) return
      ids.forEach(id => reading.current.add(id))
      const { error } = await supabase.rpc('love_chat_read', { p_ids: ids })
      ids.forEach(id => reading.current.delete(id))
      if (!error) setMessages(prev => prev.map(m => ids.includes(m.id) ? { ...m, read_at:m.read_at || new Date().toISOString() } : m))
    }, { root:list })
    list.querySelectorAll('[data-msg-id]').forEach(node => {
      if (unread.has(node.dataset.msgId)) observer.observe(node)
    })
    return () => observer.disconnect()
  }, [messages, pid, online, visible, showSearch, ctxMenu, lightboxUrl])

  useEffect(() => {
    if (!uid || !pid) { setLoading(false); return }
    let connected = false
    let disposed = false
    const invalidate = () => { revision.current++ }
    const changes = new Map()
    const reconnect = () => {
      if (document.hidden || disposed) return
      loadMessages()
      loadPartner()
      updateLastSeen()
    }
    const onVisible = () => { setVisible(!document.hidden); reconnect() }
    reconnect()
    const timer = setInterval(() => {
      if (document.hidden || !navigator.onLine) return
      updateLastSeen()
      loadPartner()
      if (!connected) loadMessages()
    }, 30000)
    window.addEventListener('online', reconnect)
    window.addEventListener('focus', reconnect)
    document.addEventListener('visibilitychange', onVisible)
    const channel = supabase.channel('chat')
      .on('postgres_changes', { event:'*', schema:'public', table:'messages' }, async event => {
        if (disposed) return
        const removed = event.eventType === 'DELETE'
        const row = removed ? event.old : event.new
        if (removed ? !history.current.some(m => m.id === row.id) && !changes.has(row.id)
          : row.user_id !== uid && row.user_id !== pid) return
        const pending = changes.has(row.id)
        const token = ++revision.current
        changes.set(row.id, token)
        if (removed) setMessages(prev => prev.filter(m => m.id !== row.id))
        else {
          const [msg] = await decode([row])
          if (disposed || changes.get(row.id) !== token) return
          if (event.eventType === 'INSERT' || pending) {
            if (!atBottom.current && row.user_id === pid) setUnseen(true)
            setMessages(prev => upsertMessage(prev, msg))
          } else setMessages(prev => prev.map(old => old.id === row.id ? msg : old))
        }
        changes.delete(row.id)
      })
      .subscribe(status => {
        connected = status === 'SUBSCRIBED'
        if (connected && !disposed) loadMessages()
      })
    return () => {
      disposed = true
      invalidate()
      clearTimeout(retryRefresh.current)
      supabase.removeChannel(channel)
      clearInterval(timer)
      window.removeEventListener('online', reconnect)
      window.removeEventListener('focus', reconnect)
      document.removeEventListener('visibilitychange', onVisible)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, pid])

  useEffect(() => {
    if (!partner?.id) return


    const typingChannel = supabase.channel(`typing-${partner.id}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'typing_status',
        filter: `user_id=eq.${partner.id}`
      }, p => setPartnerTyping(p.new?.is_typing ?? false))
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'profiles',
        filter: `id=eq.${partner.id}`
      }, p => setPartnerLastSeen(p.new.last_seen))
      .subscribe()

    // Broadcast канал для typing + записи (без задержки DB)
    let typingExpiry
    const bcChannel = supabase.channel('activity:' + [uid, partner.id].sort().join(':'))
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload.userId !== partner.id) return
        setPartnerTyping(!!payload.value)
        clearTimeout(typingExpiry)
        typingExpiry = setTimeout(() => setPartnerTyping(false), 5000)
      })
      .on('broadcast', { event: 'recording' }, ({ payload }) => {
        if (payload.userId === partner.id) setPartnerRecording(payload.kind || null)
      })
      .subscribe()
    broadcastRef.current = bcChannel

    return () => {
      clearTimeout(typingExpiry)
      bcChannel.send({ type:'broadcast', event:'recording', payload:{ userId:uid, kind:null } })
      supabase.removeChannel(typingChannel)
      supabase.removeChannel(bcChannel)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partner?.id])

  // подключаем стрим к превью-видео ПОСЛЕ того как recording=true и элемент отрендерился
  useEffect(() => {
    if (recording && streamRef.current && previewVidRef.current) {
      previewVidRef.current.srcObject = streamRef.current
      previewVidRef.current.muted = true
      previewVidRef.current.play().catch(() => {})
    }
  }, [recording])

  function scrollToBottom() {
    atBottom.current = true
    setUnseen(false)
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior:'smooth' })
  }

  function handleScroll() {
    const el = listRef.current
    if (!el) return
    const distToEnd = el.scrollHeight - el.scrollTop - el.clientHeight
    atBottom.current = distToEnd < 60
    if (atBottom.current) setUnseen(false)
    setShowDown(!atBottom.current)
    if (el.scrollTop < 100 && !loadingMore && !allLoaded) {
      loadMore()
    }
  }

  async function saveMessage({ text, file, field = 'photo_url', extra = {}, edit = null }) {
    if (!roomKey || !pid) throw new Error('Нет ключа переписки')
    const fields = text ? await messageFields(text, roomKey) : {}
    if (edit && (!text || file)) throw new Error('Правка доступна только для текста')
    if (file) {
      const { ref, meta } = await uploadChatFile(file, uid, pid, roomKey)
      fields[field] = ref
      fields.photo_enc_meta = meta
    }
    const table = supabase.from('messages')
    const query = edit
      ? table.update({ ...fields, edited_at: new Date().toISOString() }).eq('id', edit).eq('user_id', uid)
      : table.insert({ user_id: uid, ...fields, ...extra })
    const { data, error } = await query.select().single()
    if (error || !data) {
      // Only remove uploads on definite rejections. An interrupted response may have committed.
      if (file && error?.code?.match(/^(22|23|42)/)) await removeMedia(uid, [fields[field]])
      throw error || new Error('Изменения не подтверждены')
    }
    const local = text ? { ...data, text } : data
    revision.current++
    setMessages(prev => upsertMessage(prev, local))
    if (!edit) {
      atBottom.current = true
      setUnseen(false)
      sendPushNotification('💬 ' + (profile?.name || 'Сообщение'), 'Новое сообщение', pid)
    }
  }

  async function handleSend() {
    if (sending || !roomKey || !online || (!newText.trim() && !photoFile)) return
    if (editingId && photoFile) return setSendError('Во время правки можно изменить только текст. Уберите вложение или отмените правку.')
    clearTimeout(typingTimer.current)
    sendTyping(false)
    setSending(true)
    setSendError('')
    try {
      await saveMessage({ text: newText.trim(), file: photoFile, edit: editingId,
        extra: replyTo ? { reply_to_id: replyTo.id } : {} })
      setReplyTo(null)
      setEditingId(null)
      setNewText(editingId ? beforeEdit.current : '')
      beforeEdit.current = ''
      cancelPhoto()
    } catch {
      setSendError(editingId ? 'Правка не сохранена. Попробуйте ещё раз.' : 'Отправка не подтверждена. Проверьте чат и повторите.')
    } finally { setSending(false) }
  }

  function cancelEdit() {
    setEditingId(null)
    setNewText(beforeEdit.current)
    beforeEdit.current = ''
    setSendError('')
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      handleSend()
    }
    if (e.key === 'Escape') {
      if (editingId) return cancelEdit()
      setReplyTo(null)
      setAttachments(false)
    }
  }

  async function onPhotoChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setSending(true)
    try {
      const compressed = await compressImage(file)
      if (!compressed) throw new Error()
      setPhotoFile(new File([compressed], file.name, { type: 'image/jpeg' }))
      setPhotoPreview(URL.createObjectURL(compressed))
    } catch { setSendError('Не удалось открыть фото. Выберите другое изображение.') }
    finally { setSending(false) }
  }

  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview) }, [photoPreview])

  function cancelPhoto() {
    setPhotoFile(null)
    setPhotoPreview(null)
  }

  async function onVideoFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setSending(true)
    try {
      await saveMessage({ file, field: 'video_url', extra: { is_video_circle: true } })
    } catch { setSendError('Не удалось отправить видео. Проверьте соединение и размер файла (до 48 МБ).') }
    setSending(false)
    if (videoFileRef.current) videoFileRef.current.value = ''
  }

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(typingTimer.current)
      clearTimeout(videoTimeout.current)
      clearInterval(recTimer.current)
      for (const rec of [recorderRef.current, voiceRecRef.current]) {
        if (!rec) continue
        rec.onstop = null
        rec.ondataavailable = null
        if (rec.state !== 'inactive') rec.stop()
      }
      for (const stream of [streamRef.current, voiceStream.current]) {
        stream?.getTracks().forEach(track => track.stop())
      }
    }
  }, [])

  function endActivity() {
    broadcastRef.current?.send({ type:'broadcast', event:'recording', payload:{ userId:uid, kind:null } })
  }

  // ── video circle recording ────────────────────────────────────────────────
  async function startRecord() {
    if (!roomKey || !online) return setSendError('Для записи дождитесь подключения и обмена ключами.')
    if (requestingMedia.current || recording || voiceRec) return
    requestingMedia.current = true
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 300, height: 300 }, audio: true
      })
      if (!mounted.current) return stream.getTracks().forEach(track => track.stop())
      streamRef.current = stream
      // srcObject присваивается в useEffect после setRecording(true)
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9' : MediaRecorder.isTypeSupported('video/mp4') ? 'video/mp4' : 'video/webm'
      const rec = new MediaRecorder(stream, { mimeType: mime })
      recorderRef.current = rec
      chunksRef.current = []
      rec.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data) }
      rec.onstop = async () => {
        endActivity()
        clearTimeout(videoTimeout.current)
        stream.getTracks().forEach(t => t.stop())
        if (previewVidRef.current) previewVidRef.current.srcObject = null
        streamRef.current = null
        clearInterval(recTimer.current)
        if (cancelledRef.current) { cancelledRef.current = false; setRecording(false); setRecordSeconds(0); return }
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mime })
        if (blob.size < 1000) { setRecording(false); setRecordSeconds(0); return }
        const file = blob
        setSending(true)
        try {
          await saveMessage({ file, field: 'video_url', extra: { is_video_circle: true } })
        } catch { setSendError('Не удалось отправить запись. Проверьте соединение.') }
        setSending(false)
        setRecording(false)
        setRecordSeconds(0)
      }
      rec.start()
      setRecording(true)
      broadcastRef.current?.send({ type: 'broadcast', event: 'recording', payload: { userId: uid, kind: 'video' } })
      setRecordSeconds(0)
      clearInterval(recTimer.current)
      recTimer.current = setInterval(() => setRecordSeconds(s => s + 1), 1000)
      videoTimeout.current = setTimeout(() => { if (rec.state === 'recording') rec.stop() }, 60000)
    } catch {
      streamRef.current?.getTracks().forEach(track => track.stop())
      setSendError('Камера недоступна. Проверьте разрешения браузера.')
    } finally { requestingMedia.current = false }
  }

  function stopRecord() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    clearInterval(recTimer.current)
  }

  function cancelRecord() {
    cancelledRef.current = true
    clearInterval(recTimer.current)
    if (streamRef.current) { streamRef.current.getTracks().forEach(t => t.stop()); streamRef.current = null }
    if (previewVidRef.current) previewVidRef.current.srcObject = null
    chunksRef.current = []
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    setRecording(false)
    setRecordSeconds(0)
  }

  // ── spec-named voice wrappers ──────────────────────────────────────────────
  async function startVoice() {
    if (!roomKey || !online) return setSendError('Для записи дождитесь подключения и обмена ключами.')
    if (requestingMedia.current || recording || voiceRec) return
    requestingMedia.current = true
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) return stream.getTracks().forEach(track => track.stop())
      voiceStream.current = stream

      // iOS Safari поддерживает только audio/mp4, Android/Chrome — webm/opus
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : ''

      const rec = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream)

      voiceRecRef.current = rec
      voiceChunks.current = []
      rec.ondataavailable = e => { if (e.data.size > 0) voiceChunks.current.push(e.data) }
      rec.onstop = async () => {
        endActivity()
        clearTimeout(videoTimeout.current)
        stream.getTracks().forEach(t => t.stop())
        voiceStream.current = null
        clearInterval(recTimer.current)
        const sec = voiceSecRef.current
        voiceSecRef.current = 0
        if (voiceCancelledRef.current) {
          voiceCancelledRef.current = false
          voiceChunks.current = []
          setVoiceRec(false); setRecordSeconds(0); return
        }
        const mimeType = rec.mimeType || mime || 'audio/webm'
        const blob = new Blob(voiceChunks.current, { type: mimeType })
        voiceChunks.current = []
        if (blob.size < 100) { setVoiceRec(false); setRecordSeconds(0); return }
        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm'
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: mimeType })
        setSending(true)
        try {
          await saveMessage({ file, field: 'audio_url', extra: { is_voice: true, duration: sec } })
        } catch { setSendError('Не удалось отправить запись. Проверьте соединение.') }
        setSending(false)
        setVoiceRec(false)
        setRecordSeconds(0)
      }
      rec.start(100)
      broadcastRef.current?.send({ type: 'broadcast', event: 'recording', payload: { userId: uid, kind: 'voice' } })
      setVoiceRec(true)
      setRecordSeconds(0)
      voiceSecRef.current = 0
      clearInterval(recTimer.current)
      recTimer.current = setInterval(() => { voiceSecRef.current++; setRecordSeconds(s => s + 1) }, 1000)
    } catch {
      voiceStream.current?.getTracks().forEach(track => track.stop())
      setSendError('Микрофон недоступен. Проверьте разрешения браузера.')
    } finally { requestingMedia.current = false }
  }

  function stopVoice() {
    clearInterval(recTimer.current)
    const rec = voiceRecRef.current
    if (!rec) return
    try {
      if (rec.state === 'recording') rec.requestData()
      if (rec.state !== 'inactive') rec.stop()
    } catch (e) { console.error('stopVoice error:', e) }
  }

  function cancelVoice() {
    voiceCancelledRef.current = true
    clearInterval(recTimer.current)
    if (voiceStream.current) { voiceStream.current.getTracks().forEach(t => t.stop()); voiceStream.current = null }
    if (voiceRecRef.current?.state === 'recording') voiceRecRef.current.stop()
    else { setVoiceRec(false); setRecordSeconds(0) }
  }

  async function deleteMsg(id) {
    const result = await deleteWithMedia('messages', id, uid, ['photo_url', 'audio_url', 'video_url'])
    if (result === 'failed') return setSendError('Не удалось удалить сообщение.')
    revision.current++
    setMessages(prev => prev.filter(m => m.id !== id))
    if (result === 'retained') setSendError('Сообщение удалено. Старое вложение могло остаться в хранилище.')
  }

  const acting = useRef(new Set())
  async function changeMessage(id, action) {
    const msg = messages.find(m => m.id === id)
    if (!msg || acting.current.has(id)) return
    const enabled = action === 'pin' ? !msg.is_pinned : !msg.reactions?.[action]?.includes(uid)
    acting.current.add(id)
    try {
      const { data, error } = await supabase.rpc('love_chat_action', {p_id:id, p_action:action, p_enabled:enabled})
      if (error || !data) throw new Error()
      revision.current++
      setMessages(prev => prev.map(m => m.id === id ? {...m, reactions:data.reactions, is_pinned:data.is_pinned} : m))
    } catch { setSendError('Не удалось сохранить изменение. Попробуйте ещё раз.') }
    finally { acting.current.delete(id) }
  }

  function pinMsg(id) { return changeMessage(id, 'pin') }
  function addReact(id, emoji) { if (VALID_REACTIONS.has(emoji)) return changeMessage(id, emoji) }

  function onLongPress(msg) {
    setCtxMenu({ msgId: msg.id, text: msg.text || '', isMe: msg.user_id === uid, isPinned: !!msg.is_pinned })
  }

  function _onDoubleTap(id) {
    addReact(id, '❤️')
  }

  function onReply(msgId) {
    const msg = messages.find(m => m.id === msgId)
    if (msg) setReplyTo({ id: msg.id, text: msg.text, user_id: msg.user_id, photo_url: msg.photo_url })
  }

  function getReplyMessage(replyId) {
    return messages.find(m => m.id === replyId)
  }

  function copyText(text) {
    navigator.clipboard?.writeText(text)
  }

  function sendTyping(isTyping) {
    broadcastRef.current?.send({
      type: 'broadcast', event: 'typing',
      payload: { userId: uid, value: isTyping }
    })
  }

  function handleTextChange(e) {
    setNewText(e.target.value)
    clearTimeout(typingTimer.current)
    sendTyping(true)
    typingTimer.current = setTimeout(() => {
      sendTyping(false)
    }, 3000)
  }

  const pinnedMsg = messages.find(m => m.is_pinned)
  const partnerName = partner?.name || (pid ? 'Партнёр' : 'Партнёр не подключён')
  const partnerAvatar = partner?.avatar_url

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', background: BG }}>
        <div style={{ animation: 'heartbeat 1.4s ease-in-out infinite' }}>
          <svg viewBox="0 0 60 56" width="64" height="60" fill="none">
            <path d="M30 52C30 52 3 35 3 16C3 8 9.5 2 18 2C22.5 2 26.5 4.5 30 9C33.5 4.5 37.5 2 42 2C50.5 2 57 8 57 16C57 35 30 52 30 52Z" fill="url(#grad)" />
            <defs><linearGradient id="grad" x1="0" y1="0" x2="60" y2="56"><stop offset="0%" stopColor="#E8556A" /><stop offset="100%" stopColor="#C8334A" /></linearGradient></defs>
          </svg>
        </div>
      </div>
    )
  }

  if (!pid) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        height: '100%', background: BG, padding: '40px 32px', textAlign: 'center', gap: 16 }}>
        <div style={{ fontSize: 56 }}>💬</div>
        <div style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: 22, fontWeight: 600, color: INK }}>
          Партнёр не подключён
        </div>
        <div style={{ fontSize: 14, color: MUTED, lineHeight: 1.5 }}>
          Пригласите партнёра через настройки, чтобы начать общение
        </div>
      </div>
    )
  }

  return (
    <div className="chat-room">
      <div className="chat-head">
        <Avatar url={partnerAvatar} size={44} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="chat-name">
            <strong>{partnerName}</strong>
            {roomKey && <Lock size={13} aria-label="Сквозное шифрование"/>}
          </div>
          <div className="chat-presence" style={{ color: (partnerTyping || partnerRecording || isOnline(partnerLastSeen)) ? (dark ? '#78d1b3' : '#177354') : MUTED }}>
            {partnerRecording === 'voice' ? 'записывает голосовое...'
              : partnerRecording === 'video' ? 'записывает кружочек...'
              : partnerTyping ? 'печатает...'
              : fmtLastSeen(partnerLastSeen)}
          </div>
        </div>
        <button aria-label="Поиск и избранное" onClick={() => setShowSearch(true)}><Search size={20}/></button>
      </div>

      {pinnedMsg && (
        <div style={{
          flexShrink: 0, background: dark ? 'rgba(200,51,74,0.1)' : 'rgba(200,51,74,0.05)',
          borderBottom: `0.5px solid rgba(200,51,74,0.12)`, padding: '8px 16px',
          display: 'flex', alignItems: 'center', gap: 10
        }}>
          <div style={{ width: 3, height: 36, background: ROSE, borderRadius: 3, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, color: ROSE, fontWeight: 600, marginBottom: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
              <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke={ROSE} strokeWidth="2">
                <path d="M12 17v5 M5 17h14v-1.76a2 2 0 00-1.11-1.79l-1.78-.9A2 2 0 0115 10.76V6h1a2 2 0 000-4H8a2 2 0 000 4h1v4.76a2 2 0 01-1.11 1.79l-1.78.9A2 2 0 005 15.24V17z"/>
              </svg>
              Закреплено
            </div>
            <div style={{ fontSize: 13, color: INK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {pinnedMsg.text || 'Фото'}
            </div>
          </div>
          <button onClick={() => pinMsg(pinnedMsg.id)} style={{ background: 'none', border: 'none', fontSize: 16, cursor: 'pointer' }}>✕</button>
        </div>
      )}

      <div className="chat-thread" ref={listRef} onScroll={handleScroll} onClick={() => setAttachments(false)}>
        {messages.length > 0 && !allLoaded && <button className="chat-older" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Загрузка…' : 'Показать предыдущие'}
        </button>}
        {messages.length === 0 ? !loadError && (
          <div className="chat-welcome">
            <div><Mail size={35} strokeWidth={1.5}/></div>
            <h2>Только для двоих</h2>
            <p>Начните с пары тёплых слов</p>
            {['Как прошёл твой день?', 'Думаю о тебе ❤️', 'Устроим свидание?'].map(text =>
              <button key={text} onClick={() => {setNewText(text); inputRef.current?.focus()}} disabled={!!newText || sending}>{text}</button>)}
          </div>
        ) : messages.map((msg, i) => {
          const prevMsg = messages[i - 1]
          const nextMsg = messages[i + 1]
          const isMine = msg.user_id === uid
          const showDate = i === 0 || diffDate(prevMsg?.created_at, msg.created_at)
          const isFirst = isFirstInGroup(msg, prevMsg)
          const isLast = isLastInGroup(msg, nextMsg)
          const showAv = needAvatar(msg, nextMsg, uid)
          const _replyMsg = msg.reply_to_id ? getReplyMessage(msg.reply_to_id) : null

          return (
            <div key={msg.id} data-msg-id={msg.id}>
              {showDate && (
                <div style={{ textAlign: 'center', margin: '12px 0 8px' }}>
                  <span className="chat-day">
                    {fmtDateSep(msg.created_at)}
                  </span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: isMine ? 'flex-end' : 'flex-start', marginBottom: 2 }}>
                {!isMine && showAv && (
                  <div style={{ marginRight: 8, marginTop: 4 }}>
                    <Avatar url={partnerAvatar} size={32} />
                  </div>
                )}
                {!isMine && !showAv && <div style={{ width: 40 }} />}
                <Message
                  roomKeys={roomKeys}
                  msg={msg}
                  isMine={isMine}
                  dark={dark}
                  uid={uid}
                  partnerName={partnerName}
                  partnerAvatar={partnerAvatar}
                  onLongPress={onLongPress}
                  onReact={addReact}
                  onReply={onReply}
                  onPhotoOpen={url => setLightboxUrl(url)}
                  isFirst={isFirst}
                  isLast={isLast}
                  showAv={showAv}
                  messages={messages}
                />
              </div>
            </div>
          )
        })}

      </div>

      {showDown && (
        <button
          aria-label="К новым сообщениям" onClick={scrollToBottom}
          style={{
            position: 'absolute', bottom: 80, right: 14,
            width: 38, height: 38, borderRadius: '50%',
            background: dark ? '#1E0A10' : '#fff', border: `0.5px solid ${BDR}`,
            boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', zIndex: 15
          }}
        >
          {unseen && <span className="chat-new"/>}
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke={ROSE} strokeWidth="2">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      )}

      {lightboxUrl && createPortal(<PhotoLightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />, document.body)}

      {createPortal(<ContextMenu
        menu={ctxMenu}
        favorite={favorites.includes(ctxMenu?.msgId)}
        onFavorite={toggleFavorite}
        dark={dark}
        onClose={() => setCtxMenu(null)}
        onEdit={(id, text) => { if (!editingId) beforeEdit.current = newText; setEditingId(id); setNewText(text); setReplyTo(null) }}
        onDelete={deleteMsg}
        onPin={pinMsg}
        onCopy={copyText}
        onReact={addReact}
        onReply={id => {
          const m = messages.find(x => x.id === id)
          if (m) setReplyTo({ id: m.id, text: m.text, user_id: m.user_id, photo_url: m.photo_url })
          setCtxMenu(null)
        }}
      />, document.body)}

      {showSearch && <SearchOverlay messages={messages} favorites={favorites} loadMore={loadMore} loadingMore={loadingMore} allLoaded={allLoaded} dark={dark} onClose={() => setShowSearch(false)} />}

      {(!roomKey || !online || loadError || sendError) && <div className="chat-alert" role="status" style={{ textAlign: 'center', fontSize: 12, color: INK, padding: '6px 12px', background: SURF }}>
        {!online ? 'Нет сети · отправка приостановлена' : !pid ? 'Добавьте партнёра в настройках' :
          roomKey ? null : cryptoError || 'Обмен ключами…'}
        {online && cryptoError && <button onClick={refreshKeys} style={{ border: 0, background: 'none', color: ROSE }}>Обновить</button>}
        {loadError && <div>История не загружена. <button onClick={loadMessages}>Повторить</button></div>}
        {sendError && <div role="alert">{sendError} <button aria-label="Закрыть" onClick={() => setSendError('')}>×</button></div>}
      </div>}
      {replyTo && (
        <div style={{
          flexShrink: 0, padding: '6px 14px', background: SURF,
          borderTop: `0.5px solid ${BDR}`, display: 'flex', alignItems: 'center', gap: 8
        }}>
          <div style={{ width: 3, height: 34, background: ROSE, borderRadius: 3, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, color: ROSE, fontWeight: 600 }}>
              {replyTo.user_id === uid ? 'Вы' : (partner?.name || 'Партнёр')}
            </div>
            <div style={{ fontSize: 12, color: MUTED, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {replyTo.photo_url && !replyTo.text ? 'Фото' : (replyTo.text || '')}
            </div>
          </div>
          {replyTo.photo_url && !isPrivate(replyTo.photo_url) && (
            <img src={replyTo.photo_url} style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }} />
          )}
          <button onClick={() => setReplyTo(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: MUTED, fontSize: 20, lineHeight: 1, padding: '2px 6px' }}>×</button>
        </div>
      )}

      {editingId && (
        <div style={{
          flexShrink: 0, padding: '8px 14px', background: dark ? 'rgba(200,51,74,0.1)' : 'rgba(200,51,74,0.06)',
          borderTop: `0.5px solid rgba(200,51,74,0.15)`, display: 'flex', alignItems: 'center', gap: 10
        }}>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke={ROSE} strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
            <path d="M18.5 2.5a2.1 2.1 0 013 3L12 15l-4 1 1-4z"/>
          </svg>
          <span style={{ flex: 1, fontSize: 12, color: ROSE, fontWeight: 500 }}>Редактирование сообщения</span>
          <button onClick={cancelEdit} style={{ background: 'none', border: 'none', cursor: 'pointer', color: MUTED, fontSize: 18, lineHeight: 1, padding: '2px 6px' }}>×</button>
        </div>
      )}

      {photoPreview && (
        <div style={{
          flexShrink: 0, padding: '8px 14px', background: SURF,
          borderTop: `0.5px solid ${BDR}`, display: 'flex', alignItems: 'center', gap: 10
        }}>
          <img src={photoPreview} style={{ width: 50, height: 50, objectFit: 'cover', borderRadius: 10 }} />
          <span style={{ flex: 1, fontSize: 13, color: MUTED }}>Фото прикреплено</span>
          <button onClick={cancelPhoto} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
        </div>
      )}

      {recording && (
        <div style={{
          flexShrink: 0, background: dark ? '#1A0810' : '#fff0f3',
          borderBottom: `0.5px solid rgba(200,51,74,0.15)`,
          padding: '8px 16px', display: 'flex', alignItems: 'center', gap: 12
        }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', overflow: 'hidden',
            border: `2px solid ${ROSE}`, flexShrink: 0, background: '#000', position: 'relative' }}>
            <video ref={previewVidRef} autoPlay playsInline muted
              style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }}/>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: ROSE, animation: 'pulse 1s infinite' }}/>
              <span style={{ fontSize: 13, color: INK, fontFamily: 'monospace' }}>
                {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
              </span>
            </div>
            <div style={{ fontSize: 11, color: MUTED }}>Запись кружочка...</div>
          </div>
          <button onClick={cancelRecord} style={{ background: 'none', border: 'none', cursor: 'pointer',
            padding: 8, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke={MUTED} strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
          <button onClick={stopRecord} style={{
            width: 40, height: 40, borderRadius: '50%', border: 'none', cursor: 'pointer',
            background: GRAD, display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 2px 10px rgba(200,51,74,0.4)'
          }}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="white" strokeWidth="2.5">
              <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
        </div>
      )}

      {voiceRec && (
        <div style={{
          flexShrink: 0, background: dark ? '#1A0810' : '#fff0f3',
          borderBottom: `0.5px solid rgba(200,51,74,0.15)`,
          padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12
        }}>
          <div style={{ width: 36, height: 36, borderRadius: '50%', background: GRAD, flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center', animation: 'pulse 1.2s infinite' }}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="white" strokeWidth="2">
              <path d="M12 2a3 3 0 00-3 3v7a3 3 0 006 0V5a3 3 0 00-3-3z"/>
              <path d="M19 10v2a7 7 0 01-14 0v-2M12 19v3"/>
            </svg>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: ROSE, fontWeight: 600 }}>Запись голосового...</div>
            <div style={{ fontSize: 11, color: MUTED, fontFamily: 'monospace' }}>
              {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
            </div>
          </div>
          {/* Отмена */}
          <button onClick={cancelVoice} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            padding: 8, display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke={MUTED} strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
          {/* Отправить */}
          <button onClick={stopVoice} style={{
            width: 40, height: 40, borderRadius: '50%', border: 'none', cursor: 'pointer',
            background: GRAD, display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 2px 10px rgba(200,51,74,0.4)'
          }}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="white" strokeWidth="2.5">
              <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
        </div>
      )}

      {attachments && !editingId && <div className="chat-attachments">
        <button onClick={() => {setAttachments(false); photoRef.current.click()}}><PhotoIcon size={20}/>Фото</button>
        <button onClick={() => {setAttachments(false); videoFileRef.current.click()}}><Film size={20}/>Видео</button>
        <button onClick={() => {setAttachments(false); startRecord()}}><Video size={20}/>Кружок</button>
      </div>}
      <input ref={photoRef} type="file" accept="image/*" onChange={onPhotoChange} hidden />
      <input ref={videoFileRef} type="file" accept="video/*" onChange={onVideoFile} hidden />
      {!recording && !voiceRec && <div className="chat-compose">
        {!editingId && <button aria-label="Вложения" aria-expanded={attachments}
          disabled={!roomKey || sending || !online} onClick={() => setAttachments(value => !value)}>
          {attachments ? <X size={21}/> : <Plus size={23}/>}
        </button>}
        <textarea ref={inputRef} readOnly={sending} value={newText} rows={1}
          onFocus={() => setAttachments(false)} onChange={handleTextChange} onKeyDown={handleKeyDown}
          aria-label="Сообщение" placeholder={replyTo ? 'Напишите ответ…' : 'Сообщение…'}/>
        {newText.trim() || photoFile || editingId ? (
          <button onMouseDown={e => e.preventDefault()} onClick={handleSend} aria-label="Отправить"
            disabled={sending || !roomKey || !online || (!newText.trim() && !photoFile)} className="chat-send">
            {sending ? '…' : <ArrowUp size={23} strokeWidth={2.5}/>}
          </button>
        ) : (
          <button onClick={startVoice} aria-label="Записать голосовое" className="chat-send"
            disabled={sending || !roomKey || !online}><Mic size={21}/></button>
        )}
      </div>}

      <style>{`
        @keyframes msgIn {
          from { opacity: 0; transform: translateY(6px) scale(0.97); }
          to   { opacity: 1; transform: translateY(0)  scale(1); }
        }
        @keyframes ctxIn {
          from { transform: translate(-50%, -50%) scale(0.88); opacity: 0; }
          to   { transform: translate(-50%, -50%) scale(1);    opacity: 1; }
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.5; transform: scale(1.1); }
        }
        @keyframes glow {
          0%, 100% { box-shadow: 0 0 0 0 rgba(200,51,74,0.4); }
          50% { box-shadow: 0 0 0 8px rgba(200,51,74,0); }
        }
        @keyframes heartbeat {
          0%,100%{transform:scale(1)} 15%{transform:scale(1.3)} 30%{transform:scale(1.05)} 45%{transform:scale(1.2)}
        }
      `}</style>
    </div>
  )
}
