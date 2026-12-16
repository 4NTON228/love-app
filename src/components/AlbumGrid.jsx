import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Grid3X3, Image, LayoutGrid, MapPin, Plus } from 'lucide-react'
import { formatDate, groupMonths, photoSource, storyDate } from '../lib/photoStories'

const layoutKey = 'love.album.layout'

function savedLayout() {
  try { return localStorage.getItem(layoutKey) === 'grid' ? 'grid' : 'stories' }
  catch { return 'stories' }
}

function visibleCards(grid) {
  const cards = new Map()
  for (const card of grid.querySelectorAll('.story-card')) {
    const rect = card.getBoundingClientRect()
    if (rect.top >= window.innerHeight) break
    if (rect.bottom > 0) cards.set(card,rect)
  }
  return cards
}

function StoryCard({ item, index, month, select, errors, fail }) {
  const day = storyDate(item)
  const src = photoSource(item,errors)
  const title = item.title || 'Наш момент'
  return <button className="story-card" onClick={() => select(item.id)}
    data-photo-id={item.id} aria-label={title} aria-haspopup="dialog"
    aria-description={[formatDate(day),item.place].filter(Boolean).join(', ')}
    style={{'--order':Math.min(index,5)}}>
    <span className="story-frame">
      {src ? <img loading="lazy" decoding="async" src={src} alt="" onError={() => fail(src)}/> : <Image size={26}/>}
      <time dateTime={day}>{month || formatDate(day,true)}</time>
    </span>
    <span className="story-caption">
      <strong>{title}</strong>
      {item.place && <span className="story-place"><MapPin size={12}/><span>{item.place}</span></span>}
      {item.description && <span className="story-note">{item.description}</span>}
    </span>
  </button>
}

export default function AlbumGrid({ items, loading, error, reload, add, select, errors, fail }) {
  const [layout, setLayout] = useState(savedLayout)
  const months = useMemo(() => groupMonths(items),[items])
  const grid = useRef(null)
  const before = useRef(null)

  function switchLayout(next) {
    if (layout === next) return
    if (grid.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      before.current = visibleCards(grid.current)
    }
    setLayout(next)
    try { localStorage.setItem(layoutKey,next) } catch { /* Private browsing can block storage. */ }
  }

  useLayoutEffect(() => {
    if (!before.current || !grid.current) return
    const old = before.current
    before.current = null
    for (const [card,rect] of visibleCards(grid.current)) {
      const prev = old.get(card)
      // Fade a wide story into its square slot instead of stretching it across the row.
      const scale = prev && prev.width / rect.width
      const start = scale && scale < 2 && scale > .5 ? {
        transform:`translate(${prev.x-rect.x}px,${prev.y-rect.y}px) scale(${scale})`,
        opacity:.65,
      } : { transform:'translateY(12px)', opacity:0 }
      card.animate?.([start, { transform:'none',opacity:1 }], {
        duration:280, easing:'cubic-bezier(.2,.8,.24,1)',
      })
    }
  },[layout])

  return <>
    <header className="page-head">
      <h1>Фото</h1>
      {!!items.length && <div className="album-mode" role="group" aria-label="Вид альбома" data-layout={layout}>
        <button aria-pressed={layout === 'stories'} aria-label="Истории с подписями"
          onClick={() => switchLayout('stories')}><LayoutGrid size={18}/></button>
        <button aria-pressed={layout === 'grid'} aria-label="Компактная сетка"
          onClick={() => switchLayout('grid')}><Grid3X3 size={18}/></button>
      </div>}
      <button onClick={add}><Plus size={17}/>Добавить</button>
    </header>
    {error && <button className="retry" onClick={reload}>Не удалось загрузить фото. Повторить</button>}
    {loading ? <p role="status">Загружаем…</p> : !error && !items.length ?
      <div className="album-empty">
        <div><Image size={38} strokeWidth={1.4}/></div>
        <h2>Наша история</h2>
        <p>Добавьте снимок и расскажите, где и когда он сделан.</p>
      </div> :
      <div className="photo-grid" data-layout={layout} ref={grid}>
        {layout === 'grid' && <h2><span>Все фото</span><small>{items.length} фото</small></h2>}
        {months.map(group => <section key={group.key}>
          {layout === 'stories' && <h2><span>{group.label}</span><small>{group.items.length} фото</small></h2>}
          <div className="month-photos">
            {group.items.map((item,index) => <StoryCard key={item.id} item={item} index={index}
              month={layout === 'grid' && index === 0 ? group.label : null} select={select} errors={errors} fail={fail}/>)}
          </div>
        </section>)}
      </div>}
  </>
}
