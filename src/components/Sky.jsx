import { useEffect, useRef, useState } from 'react'
import { skyAt } from '../lib/home'

function Balloon({ small = false }) {
  return <g transform={small ? 'translate(405 192) scale(.31)' : 'translate(566 129)'}>
    <g className={small ? 'far-flight' : 'near-flight'}>
      <path d="M-51 26 -12 104 M51 26 12 104 M-21 45 -7 104 M21 45 7 104" stroke="#682d4a" strokeWidth="1.8"/>
      <path fill="#47203a" d="M-14 102h28l-4 19h-20z"/>
      <path stroke="#ffd394" strokeWidth="4" d="M-13 104h26"/>
      <path fill="url(#silk)" d="M0-51C-60-119-143-33-76 31Q-43 60-10 78H10Q43 60 76 31C143-33 60-119 0-51"/>
      <path fill="#ffead5" opacity=".58" d="M0-51C-51-101-103-27-58 24Q-36 52-6 78H-1C-49 14-50-34 0-51M0-51C51-101 103-27 58 24Q36 52 6 78H1C49 14 50-34 0-51"/>
      <path fill="#a02a53" opacity=".2" d="M0-51C-19-20-18 25 0 78C18 25 19-20 0-51"/>
      <path fill="#782441" d="M-11 76h22v6h-22z"/>
    </g>
  </g>
}

export default function Sky({ hug }) {
  const ref = useRef(null)
  const [sky,setSky] = useState(() => skyAt(new Date().getHours()))
  const [paused,pause] = useState(false)
  useEffect(() => {
    let visible = true
    let timer
    function sync() {
      clearTimeout(timer)
      pause(!visible || document.hidden)
      if (!visible || document.hidden) return
      const now = new Date()
      setSky(skyAt(now.getHours()))
      now.setHours(now.getHours()+1,0,0,0)
      timer = setTimeout(sync,Math.max(100,now.getTime()-Date.now()+50))
    }
    const observer = window.IntersectionObserver && new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    observer?.observe(ref.current)
    document.addEventListener('visibilitychange',sync)
    sync()
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
      document.removeEventListener('visibilitychange',sync)
    }
  },[])
  return <svg ref={ref} aria-hidden="true" className={'day-sky '+sky+(paused ? ' paused' : '')}
    viewBox="0 0 760 440" preserveAspectRatio="none">
    <defs>
      <linearGradient id="heavens" x2="0" y2="1">
        <stop stopColor="var(--zenith)"/><stop offset=".62" stopColor="var(--dusk)"/><stop offset="1" stopColor="var(--light)"/>
      </linearGradient>
      <radialGradient id="halo">
        <stop stopColor="#fff7d1"/><stop offset=".32" stopColor="#ffd79b" stopOpacity=".57"/><stop offset="1" stopColor="#ffcd9e" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id="silk" x1=".2" x2=".8" y2="1">
        <stop stopColor="#fff4e5"/><stop offset=".25" stopColor="#ffa8ab"/><stop offset=".55" stopColor="#f65a85"/>
        <stop offset=".84" stopColor="#ad234e"/><stop offset="1" stopColor="#5b193a"/>
      </linearGradient>
      <linearGradient id="mist" x2="1" y2="0">
        <stop stopColor="#1c122b" stopOpacity=".94"/><stop offset=".35" stopColor="#301731" stopOpacity=".7"/>
        <stop offset=".65" stopColor="#431e3b" stopOpacity="0"/>
      </linearGradient>
      <linearGradient id="lake" x2=".12" y2="1">
        <stop stopColor="#ffe7bc"/><stop offset=".4" stopColor="#f79796"/><stop offset="1" stopColor="#773677"/>
      </linearGradient>
      <path id="glint" fill="#fff7df" d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10"/>
      <path id="spruce" d="M0 0l-11 37 6-2-12 26 8-3-15 33h48L9 58l8 3L5 35l6 2Z"/>
    </defs>
    <path fill="url(#heavens)" d="M0 0h760v440H0z"/>
    <circle cx="488" cy="254" r="220" fill="url(#halo)"/>
    <circle cx="488" cy="254" r="38" fill="#fff4cf"/>
    <g fill="#ffdfce" opacity=".48" className="wind">
      <path d="M264 142q54 0 78-14q21-12 48-6 19-14 44 3 14-2 24 6l51 6Z"/>
      <path d="M618 208q25 1 63-17 17-11 40-6 37-30 89-11v30zM312 232q33-12 64-7 12-9 40 1l75 10Z"/>
    </g>
    <g className="twinkle">
      <use href="#glint" x="368" y="58"/><use href="#glint" x="685" y="152"/>
      <use href="#glint" x="448" y="94"/><use href="#glint" x="326" y="186"/>
      <use href="#glint" x="640" y="31"/>
    </g>
    <g fill="#fff9eb">
      {Array.from({length:34},(_,i) => <circle key={i} cx={(i*177)%755} cy={(i*79)%215} r={i%3===0 ? 2 : 1}/>)}
    </g>
    <path fill="#955784" opacity=".6" d="M0 160L194 228 269 188 375 270 418 250 481 283 546 260 590 269 676 211 760 245V440H0Z"/>
    <path fill="#703960" d="M0 233Q218 159 343 258L464 303 503 308 623 270 700 234 760 204V440H0Z"/>
    <path fill="url(#lake)" d="M313 306h384l-82 70-204 64h-99z"/>
    <path className="ripples" d="M466 312h59m-70 7h43m-20 6h60m-84 6h56m-34 8h46m-15 11h30m-83 6h57" stroke="#ffe8be" strokeWidth="3" strokeLinecap="round"/>
    <path fill="#412142" d="M0 203L210 229 349 285 430 301 364 314 425 327 347 337 470 382 641 440H0ZM760 224L655 284 555 315 659 332 550 358 760 398Z"/>
    <g fill="#23152e">
      <path d="M0 265Q191 260 373 363L520 395 604 400 760 309V440H0Z"/>
      {[0,1,2,3,4,5,6,7,8].map(i => <use key={i} href="#spruce" transform={'translate('+(625+i*17)+' '+(348-i*11-i%3*12)+') scale('+(0.44+i*.1)+')'}/>)}
      <circle cx="496" cy="333" r="6"/><circle cx="508" cy="337" r="5"/>
      <path d="M487 371l1-26q7-11 15-1l6 16 6-9 6 20-5 1-1 25h-5l-3-24-2 23h-5l-3-30-4 29h-6zM501 371q-1-37 13-27l9 28z"/>
    </g>
    <path fill="url(#mist)" d="M0 0h760v440H0z"/>
    <Balloon small/><Balloon/>
    {hug && <g className="sky-hug">
      {[-2,-1,0,1,2].map(n => <path key={n} style={{'--drift':n*50+'px',animationDelay:(n+2)*.08+'s'}}
        fill="#ffe2e7" d="M502 326q-23-18-11-23 6-3 11 4 5-7 11-4 12 5-11 23"/>)}
    </g>}
  </svg>
}
