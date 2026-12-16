import { usePair } from './Pair'
import { PlaybackWave } from './VoiceWave'
import { useBackLayer } from '../hooks/useBack'
import { createPortal } from 'react-dom'
import { useLayoutEffect } from 'react'
import { Lock, Search, Image as PhotoIcon, Film, Mail, X, Play, Pause, Reply, Check, CheckCheck, Send, ChevronDown,
  Copy, Pin, Bookmark, Trash2, Pencil, List, Paperclip, Smile, Camera, Video, ChevronLeft } from 'lucide-react'
import ChatRecorder from './ChatRecorder'
import { describeMessage, swipeDistance, attachmentFields } from '../lib/chatActions'
import { fetchHistory, upsertMessage } from '../lib/chatHistory'
import './Chat.css'
import { useChatMedia } from '../hooks/useMedia'
import { compressImage, deleteWithMedia, removeMedia, uploadChatFile } from '../lib/mediaUtils'
import { useState, useEffect, useRef, memo, useMemo, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'
import { useCrypto } from '../hooks/useCrypto'
import { messageFields, encryptMessage, safeDecryptWithKeys, isMessageEncrypted } from '../lib/crypto'

const REACTIONS = ['❤️','🔥','😍','😂','👍','💔']
const VALID_REACTIONS = new Set(REACTIONS)
const GROUP_DIFF_SECONDS = 121
const GRAD = 'var(--bubble-mine)'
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
  if (msg1.user_id !== msg2.user_id || diffDate(msg1.created_at,msg2.created_at)) return false
  const diff = Math.abs(new Date(msg2.created_at) - new Date(msg1.created_at)) / 1000
  return diff <= GROUP_DIFF_SECONDS
}

function isLastInGroup(msg, nextMsg) {
  return !isSameGroup(msg, nextMsg)
}

function isFirstInGroup(msg, prevMsg) {
  return !isSameGroup(prevMsg, msg)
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


  function toggle() {
    const v = videoRef.current
    if (!v) return
    if (playing) {
      v.pause()
      setPlaying(false)
    } else {
      if (ended) { v.currentTime = 0; setEnded(false) }
      v.play().catch(() => setPlaying(false))
      setPlaying(true)
    }
  }

  useEffect(() => () => videoRef.current?.pause(), [])

  const showOverlay = !playing

  return (
    <div
      className="circle-player" role="button" aria-label="Видеосообщение" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') toggle() }}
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
        border: `2.5px solid ${isMine ? '#d6d7dc' : 'rgba(194,197,208,0.35)'}`,
        boxShadow: '0 2px 16px rgba(0,0,0,0.22)'
      }}>
        <video
          ref={videoRef} onPause={() => setPlaying(false)}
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
                <path d="M1 4.5l3 3L11 1" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M7 4.5l3 3L17 1" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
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

function VoiceMessage({url,duration}) {
  const audio = useRef(null)
  const [playing,play] = useState(false)
  const [pos,seek] = useState(0)
  const [speed,rate] = useState(1)
  const [failed,fail] = useState(false)
  const [length,setLength] = useState(duration || 0)
  return <div className="voice-player">
    <audio ref={audio} src={url} preload="metadata" onPlay={() => play(true)} onPause={() => play(false)}
      onEnded={() => seek(0)} onTimeUpdate={e => seek(e.target.currentTime)}
      onDurationChange={e => { if (Number.isFinite(e.target.duration)) setLength(e.target.duration) }}/>
    <button aria-label={playing ? 'Пауза' : 'Слушать'} onClick={() => {
      fail(false)
      if (playing) audio.current.pause()
      else audio.current.play().catch(() => fail(true))
    }}>{playing ? <Pause size={18} fill="currentColor"/> : <Play size={18} fill="currentColor"/>}</button>
    <div>
      <PlaybackWave audio={audio} length={length} playing={playing} pos={pos}/>
      <small>{failed ? 'Ошибка воспроизведения' : fmtDuration(Math.floor(pos || length))}</small>
    </div>
    <button aria-label="Скорость воспроизведения" onClick={() => {
      const next = speed === 2 ? 1 : speed+.5
      audio.current.playbackRate = next
      rate(next)
    }}>{speed}×</button>
  </div>
}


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
              ? 'rgba(194,197,208,0.2)'
              : (dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'),
            border: users.includes(uid)
              ? '1px solid rgba(194,197,208,0.5)'
              : '1px solid transparent',
            borderRadius: 999, padding: '3px 10px', fontSize: 13, cursor: 'pointer',
            display: 'flex', alignItems: 'center', gap: 4,
          }}
        >
          {emoji}
          <span style={{ fontSize: 11, color: dark ? '#bcbec6' : '#9A6070' }}>
            {users.length}
          </span>
        </button>
      ))}
    </div>
  )
})

const Message = memo(function Message({ msg:raw, roomKeys, isMine, dark, uid, partnerName,
  actions, onPhotoOpen, isFirst, isLast, replyData }) {
  const ref = useRef(null)
  const { message:msg, waiting, failed, retry } = useChatMedia(raw, roomKeys, ref)
  const press = useRef(null)
  const suppress = useRef(false)
  const lastTap = useRef(0)
  const [offset,setOffset] = useState(0)
  useEffect(() => () => clearTimeout(press.current?.timer), [])

  function cancel() {
    clearTimeout(press.current?.timer)
    press.current = null
    setOffset(0)
  }
  function down(e) {
    if (!e.isPrimary || e.button !== 0) return cancel()
    if (e.pointerType === 'touch' && e.clientX >= window.innerWidth - Math.min(42,window.innerWidth*.12)) return cancel()
    suppress.current = false
    if (e.target.closest('button,a,input,video[controls]')) return
    const p = { x:e.clientX, y:e.clientY, dx:0, id:e.pointerId }
    press.current = p
    p.timer = setTimeout(() => {
      suppress.current = true
      lastTap.current = 0
      cancel()
      navigator.vibrate?.(8)
      actions.current.onLongPress(raw)
    },440)
  }
  function move(e) {
    const p = press.current
    if (!p || e.pointerId !== p.id) return
    const dx = e.clientX-p.x, dy = e.clientY-p.y
    if (Math.hypot(dx,dy) < 9 && !p.moved) return
    clearTimeout(p.timer)
    suppress.current = p.moved = true
    if (Math.abs(dy) > Math.abs(dx)) return cancel()
    p.dx = swipeDistance(dx,dy)
    setOffset(p.dx)
  }
  function up(e) {
    const p = press.current
    if (!p || e.pointerId !== p.id) return
    cancel()
    if (p.dx >= 52) {
      navigator.vibrate?.(8)
      actions.current.onReply(raw.id)
    }
    if (p.moved || e.target.closest('img,video,.circle-player')) { lastTap.current = 0; return }
    const now = Date.now()
    if (now - lastTap.current < 310) {
      actions.current.addReact(raw.id,'❤️')
      lastTap.current = 0
    } else lastTap.current = now
  }
  const compact = raw.is_video_circle && msg.video_url && !waiting
  return <div className={'message-line ' + (isMine ? 'out ' : 'in ') + (isFirst ? 'first ' : '') + (isLast ? 'last' : '')}>
    {offset > 12 && <span className="reply-arrow" style={{opacity:Math.min(1,offset/52)}}><Reply size={18}/></span>}
    <div ref={ref} className="message-body" tabIndex={0} style={{transform:offset ? 'translateX(-'+offset+'px)' : undefined}}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
      onPointerLeave={e => { if (e.pointerType === 'mouse') cancel() }}
      onClickCapture={e => { if (suppress.current && e.detail) { e.preventDefault(); e.stopPropagation() } }}
      onKeyDown={e => { if (e.target === e.currentTarget && ['Enter','ContextMenu'].includes(e.key)) { e.preventDefault(); actions.current.onLongPress(raw) } }}
      onContextMenu={e => { e.preventDefault(); cancel(); actions.current.onLongPress(raw) }}>
      <div className={'msg-bubble' + (compact ? ' circle' : '')}>
        {raw.reply_to_id && <button className="quote" onClick={() => actions.current.jump(raw.reply_to_id)}>
          <b>{replyData ? replyData.user_id === uid ? 'Вы' : partnerName : 'Ответ на сообщение'}</b>
          <span>{replyData ? describeMessage(replyData) : 'Перейти к оригиналу'}</span>
        </button>}
        {waiting ? <button className="media-wait" disabled={!failed} onClick={retry}>
          {failed ? 'Вложение недоступно · Повторить' : 'Загружаем…'}
        </button> : compact ?
          <VideoCircle url={msg.video_url} isMine={isMine} time={fmtTime(msg.created_at)} readAt={msg.read_at}/>
          : msg.is_voice && msg.audio_url ?
          <VoiceMessage url={msg.audio_url} duration={msg.duration}/>
          : <>
            {msg.video_url && <video src={msg.video_url} controls playsInline preload="metadata"/>}
            {msg.photo_url && <img src={msg.photo_url} alt="Фото" loading="lazy" draggable={false}
              onClick={() => onPhotoOpen(msg.photo_url)}/>}
          </>}
        {raw._decryptFailed ? <small>Не удалось расшифровать сообщение</small> : raw.text && <span className="msg-text">{parseText(raw.text)}</span>}
        {!compact && <span className="msg-time">
          {raw.edited_at && 'ред. '}{fmtTime(raw.created_at)}
          {isMine && (raw.read_at ? <CheckCheck size={16} aria-label="Прочитано"/> : <Check size={15} aria-label="Отправлено"/>)}
        </span>}
      </div>
      {hasValidReactions(raw.reactions) && <Reactions reactions={raw.reactions} uid={uid} onReact={(id,emoji) => actions.current.addReact(id,emoji)} msgId={raw.id} isMine={isMine} dark={dark}/>}
    </div>
  </div>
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

function ContextMenu({ msg, uid, favorite, onFavorite, onClose, onEdit, onDelete, onPin, onCopy, onReply, onReact }) {
  const [confirm, ask] = useState(false)
  // The finger that opened this menu can lift over an action. Only a fresh
  // press inside the menu (or keyboard activation) should trigger it.
  const menuPress = useRef(false)
  const mine = msg.user_id === uid
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown',key)
    return () => window.removeEventListener('keydown',key)
  },[onClose])
  function act(fn) {
    onClose()
    fn(msg.id)
  }
  return <div className="msg-layer"
    onPointerDownCapture={() => { menuPress.current = true }}
    onPointerCancelCapture={() => { menuPress.current = false }}
    onClickCapture={e => {
      if (e.detail && !menuPress.current) { e.preventDefault(); e.stopPropagation() }
      menuPress.current = false
    }}
    onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <div className={'msg-menu '+(mine ? 'mine' : '')} role="dialog" aria-modal="true" aria-label="Действия с сообщением">
      {!confirm && <div className="quick-reactions">{REACTIONS.map(emoji =>
        <button key={emoji} aria-pressed={!!msg.reactions?.[emoji]?.includes(uid)} onClick={() => act(id => onReact(id,emoji))}>{emoji}</button>
      )}</div>}
      <div className="msg-excerpt">{describeMessage(msg)}</div>
      <div className="msg-actions">
        {confirm ? <>
          <button className="danger" onClick={() => act(onDelete)}><Trash2/>Удалить у обоих</button>
          <button onClick={onClose}><X/>Отмена</button>
        </> : <>
          <button onClick={() => act(onReply)}><Reply/>Ответить</button>
          {msg.text && !msg._decryptFailed && <button onClick={() => act(() => onCopy(msg.text))}><Copy/>Копировать</button>}
          {mine && msg.text && !msg._decryptFailed && <button onClick={() => act(id => onEdit(id,msg.text))}><Pencil/>Изменить</button>}
          <button onClick={() => act(onPin)}><Pin/>{msg.is_pinned ? 'Открепить' : 'Закрепить'}</button>
          <button onClick={() => act(onFavorite)}><Bookmark/>{favorite ? 'Убрать из избранного' : 'В избранное'}</button>
          {mine && <button className="danger" onClick={() => ask(true)}><Trash2/>Удалить</button>}
        </>}
      </div>
    </div>
  </div>
}

function SearchOverlay({ messages, favorites, onClose, jump, loadMore, loadingMore, allLoaded, initial }) {
  const [query, setQuery] = useState('')
  const [filter,setFilter] = useState(initial)
  const q = query.trim().toLowerCase()
  const results = useMemo(() => messages.filter(m => {
    if (filter === 'Избранное' && !favorites.includes(m.id)) return false
    if (filter === 'Медиа' && !m.video_url && !m.photo_url) return false
    if (filter === 'Голосовые' && !m.is_voice) return false
    if (filter === 'Закреплённые' && !m.is_pinned) return false
    return !q || describeMessage(m).toLowerCase().includes(q)
  }).reverse(),[q,filter,messages,favorites])
  function go(id) { onClose(); jump(id) }
  return <div className="chat-search" role="dialog" aria-label="Поиск по чату" onKeyDown={e => {
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && results.length) go(results[0].id)
  }}>
    <header>
      <button aria-label="Закрыть поиск" onClick={onClose}><ChevronLeft/></button>
      <input autoFocus={initial === 'Все'} type="search" value={query} onChange={e => setQuery(e.target.value)}
        placeholder="Поиск по чату" aria-label="Поиск по чату"/>
    </header>
    <div className="search-tabs">{['Все','Медиа','Голосовые','Избранное','Закреплённые'].map(t =>
      <button aria-pressed={filter === t} key={t} onClick={() => setFilter(t)}>{t}</button>)}</div>
    <div className="search-results">
      {!results.length && <p>В загруженных сообщениях ничего не найдено</p>}
      {results.map(m => {
        const title = describeMessage(m)
        const i = q ? title.toLowerCase().indexOf(q) : -1
        return <button key={m.id} onClick={() => go(m.id)}>
          <small>{fmtDateSep(m.created_at)} · {fmtTime(m.created_at)}</small>
          <span>{i < 0 ? title : <>{title.slice(Math.max(0,i-24),i)}<mark>{title.slice(i,i+q.length)}</mark>{title.slice(i+q.length)}</>}</span>
        </button>
      })}
      {!allLoaded && <button onClick={loadMore} disabled={loadingMore}>{loadingMore ? 'Загрузка…' : 'Искать в более ранних'}</button>}
    </div>
  </div>
}


export default function Chat({ question, session, profile, darkMode, onNavigate, onBack }) {
  const [messages, setMessages] = useState([])
  const [partner, setPartner] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [allLoaded, setAllLoaded] = useState(false)

  const [suggestion, setSuggestion] = useState(null)
  const pendingQuestion = useRef(question)
  const [newText, setNewText] = useState('')
  const [sending, setSending] = useState(false)
  const [showDown, setShowDown] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [partnerTyping, setPartnerTyping] = useState(false)
  const [partnerRecording, setPartnerRecording] = useState(null) // 'voice' | 'video' | null
  const broadcastRef = useRef(null)

  const [attachment,setAttachment] = useState(null)
  const [source,setSource] = useState(null)
  const preview = source?.media === attachment ? source?.url : undefined
  const [videoMode,setVideoMode] = useState(false)
  const [recording,setRecording] = useState(false)
  const [emojiOpen,setEmojiOpen] = useState(false)
  const [jumpId,setJumpId] = useState(null)
  const byId = useMemo(() => new Map(messages.map(m => [m.id,m])),[messages])

  const [editingId, setEditingId] = useState(null)
  const [replyTo, setReplyTo] = useState(null)
  const [ctxMenu, setCtxMenu] = useState(null)
  const [lightboxUrl, setLightboxUrl] = useState(null)
  const [partnerLastSeen, setPartnerLastSeen] = useState(null)

  const listRef = useRef(null)
  const photoRef = useRef(null)
  const videoFileRef = useRef(null)
  const recordApi = useRef(null)
  const cameraRef = useRef(null)
  const typingTimer = useRef(null)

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

  const { openPartner, show:partnerOpen } = usePair()
  const dark = darkMode
  const SURF = dark ? '#17181b' : '#FFFFFF'
  const INK = dark ? '#f6f6f8' : '#1C0A0E'
  const MUTED = dark ? '#acafb8' : '#845967'
  const ROSE = 'var(--rose, #d6d7dc)'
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

  // Wait for the encrypted draft before offering a home question.
  useEffect(() => {
    if (!draftReady || !pendingQuestion.current) return
    const text = pendingQuestion.current
    pendingQuestion.current = null
    if (newText || editingId || sending || recording || attachment) setSuggestion(text)
    else setNewText(text)
  }, [draftReady, editingId, newText, sending, recording, attachment])

  // Фильтр только своей пары (uid + partner_id)
  const history = useRef([])
  const revision = useRef(0)
  const refreshId = useRef(0)
  const retryRefresh = useRef(null)
  const mounted = useRef(true)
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
  }, [newText, loading, recording])

  useEffect(() => {
    const viewport = window.visualViewport
    const app = listRef.current?.closest('.app')
    if (!app) return
    const adjust = () => {
      const list = listRef.current
      if (!list) return
      const keyboard = viewport && window.innerHeight - viewport.height > 100 && viewport.scale === 1
      app.classList.toggle('chat-keyboard', !!keyboard)
      if (keyboard) {
        app.style.setProperty('--chat-height', viewport.height + 'px')
        app.style.setProperty('--chat-top', viewport.offsetTop + 'px')
      }
      if (atBottom.current) list.scrollTop = list.scrollHeight
    }
    const observer = new ResizeObserver(adjust)
    observer.observe(listRef.current)
    const thread = listRef.current.querySelector('.chat-history')
    if (thread) observer.observe(thread)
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
    } catch { setJumpId(null); setSendError('Не удалось загрузить историю. Попробуйте ещё раз.') }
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
    if (!list || !pid || !online || !visible || partnerOpen || showSearch || ctxMenu || lightboxUrl) return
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
  }, [messages, pid, online, visible, partnerOpen, showSearch, ctxMenu, lightboxUrl])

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
    let typingExpiry, recordingExpiry
    const bcChannel = supabase.channel('activity:' + [uid, partner.id].sort().join(':'))
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload.userId !== partner.id) return
        setPartnerTyping(!!payload.value)
        clearTimeout(typingExpiry)
        typingExpiry = setTimeout(() => setPartnerTyping(false), 5000)
      })
      .on('broadcast', { event: 'recording' }, ({ payload }) => {
        if (payload.userId !== partner.id) return
        setPartnerRecording(payload.kind || null)
        clearTimeout(recordingExpiry)
        if (payload.kind) recordingExpiry = setTimeout(() => setPartnerRecording(null), payload.kind === 'video' ? 65000 : 605000)
      })
      .subscribe()
    broadcastRef.current = bcChannel

    return () => {
      clearTimeout(typingExpiry)
      clearTimeout(recordingExpiry)
      bcChannel.send({ type:'broadcast', event:'recording', payload:{ userId:uid, kind:null } })
      supabase.removeChannel(typingChannel)
      supabase.removeChannel(bcChannel)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partner?.id])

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

  async function send(media = attachment, text = newText.trim()) {
    if (sending || (!text && !media)) return
    if (media) setAttachment(media)
    if (!roomKey || !navigator.onLine || !online) return setSendError('Нет связи. Проверьте подключение и повторите отправку.')
    clearTimeout(typingTimer.current)
    sendTyping(false)
    setSending(true)
    setSendError('')
    try {
      await saveMessage({ text, edit:editingId, ...attachmentFields(media,replyTo?.id) })
      setReplyTo(null)
      setEditingId(null)
      setNewText(editingId ? beforeEdit.current : '')
      beforeEdit.current = ''
      setAttachment(null)
      setEmojiOpen(false)
      setAttachments(false)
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
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 &&
        (!matchMedia('(pointer:coarse)').matches || e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      send()
    }
    if (e.key === 'Escape') {
      if (editingId) return cancelEdit()
      setReplyTo(null)
      setAttachments(false)
      setEmojiOpen(false)
    }
  }

  async function attach(file) {
    if (!file || sending || recording || editingId) return
    setSendError('')
    if (file.size > 48 * 1024 * 1024) return setSendError('Максимальный размер файла — 48 МБ.')
    if (file.type.startsWith('video/')) return setAttachment({ file,kind:'video' })
    if (!file.type.startsWith('image/')) return setSendError('Выберите фото или видео.')
    setSending(true)
    try {
      const compressed = await compressImage(file)
      if (!compressed) throw new Error()
      setAttachment({ file:compressed, kind:'photo' })
    } catch { setSendError('Не удалось открыть фото. Выберите другое изображение.') }
    finally { setSending(false) }
  }

  useEffect(() => {
    if (!attachment) { setSource(null); return }
    const url = URL.createObjectURL(attachment.file)
    setSource({media:attachment,url})
    return () => URL.revokeObjectURL(url)
  }, [attachment])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(typingTimer.current)
    }
  }, [])

  function addEmoji(emoji) {
    const input = inputRef.current
    const start = input.selectionStart, end = input.selectionEnd
    setNewText(newText.slice(0,start)+emoji+newText.slice(end))
    requestAnimationFrame(() => input.setSelectionRange(start+emoji.length,start+emoji.length))
  }

  function onMedia(media, immediate) {
    if (immediate) send(media,'')
    else setAttachment(media)
  }

  function jump(id) {
    const node = listRef.current?.querySelector('[data-msg-id="'+id+'"]')
    if (!node) {
      if (allLoaded) return setSendError('Исходное сообщение недоступно.')
      setJumpId(id)
      loadMore()
      return
    }
    atBottom.current = false
    node.scrollIntoView({block:'center',behavior:'instant'})
    handleScroll()
    node.animate([{ backgroundColor:'#ffffff32' },{backgroundColor:'transparent'}],{duration:1500})
  }

  useEffect(() => {
    if (!jumpId || loadingMore) return
    if (messages.some(m => m.id === jumpId) || allLoaded) {
      setJumpId(null)
      jump(jumpId)
    } else loadMore()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages,jumpId,loadingMore,allLoaded])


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
    if (!sending && !recording) {
      inputRef.current?.blur()
      setCtxMenu(msg.id)
    }
  }

  function onReply(id) {
    if (sending || recording || !byId.has(id)) return
    if (editingId) cancelEdit()
    setReplyTo(byId.get(id))
    setAttachments(false)
    setEmojiOpen(false)
    inputRef.current?.focus()
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text) }
    catch { setSendError('Не удалось скопировать текст. Проверьте доступ к буферу обмена.') }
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

  // The composer changes on every keystroke. Keep message props stable and handlers current.
  useBackLayer(!partnerOpen && (recording || lightboxUrl || ctxMenu || showSearch || emojiOpen || attachments || editingId || replyTo || attachment), () => {
    if (recording) return
    if (lightboxUrl) return setLightboxUrl(null)
    if (ctxMenu) return setCtxMenu(null)
    if (showSearch) return setShowSearch(false)
    if (emojiOpen) return setEmojiOpen(false)
    if (attachments) return setAttachments(false)
    if (sending) return
    if (editingId) return cancelEdit()
    if (attachment) return setAttachment(null)
    setReplyTo(null)
  })
  const actions = useRef(null)
  useLayoutEffect(() => { actions.current = {onLongPress,addReact,onReply,jump} })
  useEffect(() => {
    if (ctxMenu && !byId.has(ctxMenu)) setCtxMenu(null)
    if (replyTo && !byId.has(replyTo.id)) setReplyTo(null)
  }, [byId,ctxMenu,replyTo])

  const pinnedMsg = messages.findLast(m => m.is_pinned)
  const partnerName = partner?.name || (pid ? 'Партнёр' : 'Партнёр не подключён')
  const partnerAvatar = partner?.avatar_url

  if (loading) return <div className="launch">Загружаем чат…</div>
  if (!pid) return <div className="chat-room"><div className="chat-welcome">
    <div><Mail size={30}/></div>
    <h2>Чат для двоих</h2>
    <p>Поделитесь приглашением из профиля.</p>
    <button onClick={() => onNavigate('settings')}>Пригласить партнёра</button>
  </div></div>

  return (
    <div className="chat-room">
      <div className="chat-head">
        <button className="chat-back" aria-label="Назад" onClick={onBack}><ChevronLeft size={28}/></button>
        <button className="chat-profile" disabled={recording} onClick={openPartner} aria-label="Открыть профиль партнёра">
          <Avatar url={partnerAvatar} size={40} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="chat-name">
              <strong>{partnerName}</strong>
              {roomKey && <Lock size={13} aria-label="Сквозное шифрование"/>}
            </div>
            <div className="chat-presence" style={{ color: (partnerTyping || partnerRecording || isOnline(partnerLastSeen)) ? (dark ? 'var(--rose)' : '#177354') : MUTED }}>
              {partnerRecording === 'voice' ? 'записывает голосовое...'
                : partnerRecording === 'video' ? 'записывает кружочек...'
                : partnerTyping ? 'печатает...'
                : fmtLastSeen(partnerLastSeen)}
            </div>
          </div>
        </button>
        <button disabled={recording} aria-label="Поиск и избранное" onClick={() => setShowSearch('Все')}><Search size={20}/></button>
      </div>

      {pinnedMsg && <div className="compose-context pinned">
        <Pin size={18}/>
        <button className="quote" onClick={() => jump(pinnedMsg.id)}>
          <b>Закреплённое сообщение</b><span>{describeMessage(pinnedMsg)}</span>
        </button>
        <button disabled={recording} aria-label="Все закреплённые" onClick={() => setShowSearch('Закреплённые')}><List size={21}/></button>
      </div>}

      <div className="chat-thread" ref={listRef} onScroll={handleScroll}
        onPlayCapture={e => listRef.current?.querySelectorAll('audio,video').forEach(el => {if (el !== e.target) el.pause()})}
        onClick={() => {setAttachments(false); setEmojiOpen(false)}}>
        <div className="chat-history">
        {messages.length > 0 && !allLoaded && <button className="chat-older" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Загрузка…' : 'Показать предыдущие'}
        </button>}
        {messages.length === 0 ? !loadError && (
          <div className="chat-welcome">
            <div><Mail size={35} strokeWidth={1.5}/></div>
            <h2>Начните диалог</h2>
            <p>Здесь появятся ваши сообщения.</p>
          </div>
        ) : messages.map((msg, i) => <div key={msg.id} data-msg-id={msg.id}>
          {(!i || diffDate(messages[i-1].created_at,msg.created_at)) && <div className="chat-date">
            <span className="chat-day">{fmtDateSep(msg.created_at)}</span></div>}
          <Message roomKeys={roomKeys} msg={msg} isMine={msg.user_id === uid} dark={dark} uid={uid}
            partnerName={partnerName} actions={actions}
            onPhotoOpen={setLightboxUrl} isFirst={isFirstInGroup(msg,messages[i-1])}
            isLast={isLastInGroup(msg,messages[i+1])} replyData={byId.get(msg.reply_to_id)}/>
        </div>)}
        </div>
      </div>
      {showDown && <div className="chat-down"><button aria-label="К новым сообщениям" onClick={scrollToBottom}>
        {unseen && <span className="chat-new"/>}<ChevronDown/>
      </button></div>}
      {lightboxUrl && createPortal(<PhotoLightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />, document.body)}
      {ctxMenu && byId.has(ctxMenu) && createPortal(<ContextMenu msg={byId.get(ctxMenu)} uid={uid}
        favorite={favorites.includes(ctxMenu)} onFavorite={toggleFavorite}
        onClose={() => setCtxMenu(null)}
        onEdit={(id, text) => {
          if (attachment) return setSendError('Сначала отправьте или уберите вложение.')
          if (!editingId) beforeEdit.current = newText
          setEditingId(id); setNewText(text); setReplyTo(null); inputRef.current?.focus()
        }}
        onDelete={deleteMsg} onPin={pinMsg} onCopy={copyText} onReact={addReact} onReply={onReply}
      />, document.body)}
      {showSearch && <SearchOverlay messages={messages} favorites={favorites} loadMore={loadMore} loadingMore={loadingMore}
        allLoaded={allLoaded} initial={showSearch} jump={jump} onClose={() => setShowSearch(false)}/>}


      {(!roomKey || !online || loadError || sendError) && <div className="chat-alert" role="status" style={{ textAlign: 'center', fontSize: 12, color: INK, padding: '6px 12px', background: SURF }}>
        {!online ? 'Нет сети · отправка приостановлена' : !pid ? 'Добавьте партнёра в настройках' :
          roomKey ? null : cryptoError || 'Обмен ключами…'}
        {online && cryptoError && <button onClick={refreshKeys} style={{ border: 0, background: 'none', color: ROSE }}>Обновить</button>}
        {loadError && <div>История не загружена. <button onClick={loadMessages}>Повторить</button></div>}
        {sendError && <div role="alert">{sendError} <button aria-label="Закрыть" onClick={() => setSendError('')}>×</button></div>}
      </div>}
      {jumpId && <button className="chat-older" onClick={() => setJumpId(null)}>Ищем сообщение · Отмена</button>}
      {suggestion && draftReady && !editingId && !attachment && !recording && <div className="compose-context">
        <button className="quote" disabled={sending} onClick={() => {
          setNewText(value => value ? value + '\n' + suggestion : suggestion)
          setSuggestion(null)
          inputRef.current?.focus()
        }}>
          <b>{newText ? 'Добавить к черновику' : 'Вставить вопрос'}</b><span>{suggestion}</span>
        </button>
        <button aria-label="Убрать вопрос" onClick={() => setSuggestion(null)}><X size={20}/></button>
      </div>}
      {(replyTo || editingId) && <div className="compose-context">
        {editingId ? <Pencil size={20}/> : <Reply size={22}/>}
        <button className="quote" onClick={() => jump(editingId || replyTo.id)}>
          <b>{editingId ? 'Редактирование' : replyTo.user_id === uid ? 'Вы' : partnerName}</b>
          <span>{describeMessage(byId.get(editingId || replyTo.id))}</span>
        </button>
        <button aria-label="Отменить" disabled={sending || recording} onClick={() => editingId ? cancelEdit() : setReplyTo(null)}><X size={20}/></button>
      </div>}
      {attachment && <div className="chat-preview">
        {attachment.kind === 'photo' ? <img src={preview || undefined} alt="Предпросмотр фото"/>
          : attachment.kind === 'voice' ? <audio controls src={preview || undefined}/>
          : <video controls playsInline className={attachment.kind} src={preview || undefined}/>}
        <button aria-label="Убрать вложение" disabled={sending} onClick={() => setAttachment(null)}><X size={19}/></button>
      </div>}
      {attachments && <div className="chat-attachments">
        <button onClick={() => {setAttachments(false); photoRef.current.click()}}><PhotoIcon size={22}/>Фото</button>
        <button onClick={() => {setAttachments(false); videoFileRef.current.click()}}><Film size={22}/>Видео</button>
        <button onClick={() => {setAttachments(false); cameraRef.current.click()}}><Camera size={22}/>Камера</button>
        {!newText.trim() && !attachment && <button onClick={() => recordApi.current?.circle()}><Video size={22}/>Кружок</button>}
      </div>}
      {[photoRef,videoFileRef,cameraRef].map((ref,i) => <input key={i} ref={ref} type="file" accept={i === 1 ? 'video/*' : 'image/*'}
        capture={i === 2 ? 'environment' : undefined} onChange={e => { attach(e.target.files?.[0]); e.target.value = '' }} hidden/>)}
      <div className={'chat-compose'+(recording ? ' recording' : '')}>
        {!editingId && <button aria-label="Вложения" aria-expanded={attachments}
          disabled={!roomKey || sending || recording || !online} onClick={() => {setEmojiOpen(false); setAttachments(value => !value)}}>
          {attachments ? <X size={22}/> : <Paperclip size={24}/>}
        </button>}
        <div className="chat-entry">
          <textarea ref={inputRef} readOnly={sending || recording} value={newText} rows={1}
            onFocus={() => {setAttachments(false);setEmojiOpen(false)}} onChange={handleTextChange} onKeyDown={handleKeyDown}
            onPaste={e => {
              const file = e.clipboardData.files[0]
              if (file && !editingId) { e.preventDefault(); attach(file) }
            }}
            aria-label="Сообщение" placeholder={attachment ? 'Подпись' : replyTo ? 'Ответ' : 'Сообщение'}/>
          <button aria-label="Эмодзи" disabled={sending || recording} aria-expanded={emojiOpen}
            onClick={() => {setAttachments(false);setEmojiOpen(v => !v)}}>
            {emojiOpen ? <X size={21}/> : <Smile size={23}/>}
          </button>
        </div>
        {newText.trim() || attachment || editingId ? (
          <button onMouseDown={e => e.preventDefault()} onClick={() => send()} aria-label={editingId ? 'Сохранить изменения' : 'Отправить'}
            disabled={sending || !roomKey || !online || (!newText.trim() && !attachment)} className="chat-send">
            {sending ? '…' : editingId ? <Check size={23}/> : <Send size={21}/>}
          </button>
        ) : <ChatRecorder video={videoMode} setVideo={setVideoMode} recordApi={recordApi} disabled={sending || !roomKey || !online} onError={setSendError} onMedia={onMedia}
          onBusy={v => {setRecording(v); setAttachments(false); setEmojiOpen(false); if (v) inputRef.current?.blur()}}
          onActivity={kind => broadcastRef.current?.send({type:'broadcast',event:'recording',payload:{userId:uid,kind}})}/>}
      </div>
      {emojiOpen && <div className="chat-emojis">{['❤️','🥰','😘','😍','😂','🔥','👍','🤍','🫶','🥺','😭','😅','🙈','🤗','😏','😁','😇','😎','😴','🌙','🌹','☕','🎉','💋'].map(x =>
        <button key={x} disabled={sending} onClick={() => addEmoji(x)}>{x}</button>)}</div>}
    </div>
  )
}
