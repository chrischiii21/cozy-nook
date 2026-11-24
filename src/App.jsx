import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Page, { placeCaret } from './Page'
import { CoverFace, CoverTools, InsideCover } from './Cover'
import Island from './Island'
import Shelves from './Shelves'
import Photobooth from './Photobooth'
import { putPhoto, getPhoto, dropPhoto, photoIds, usedPhotos, shrink, toDataURL, resealPhotos } from './photos'
import { ask, toast } from './ask'
import { TYPES, PALETTE_MIME, CARD_MIME, emptyPage, emptyBook, normalize, isBackup, newCard, withCard, uid, STICKERS, albumPage, LAYOUTS, spreadAt } from './notes'

const CARDS = [['box', '▣', 'Container'], ['sticky', '🗒', 'Sticky note']]
const PHOTO_TOOLS = [['photo', '🖼', 'Photo'], ['booth', '📸', 'Photobooth'], ['sticker', '⭐', 'Sticker']]
const LEFT = '.slot.left > :last-child', RIGHT = '.slot.right > :last-child' // last: a turn's frozen copy may sit before it
// the pages underneath: the one uncovered comes out of the sheet's shadow, the one landed on goes into it
const UNCOVER = [{ filter: 'brightness(.78)' }, { filter: 'brightness(1)', offset: .5 }, { filter: 'brightness(1)' }]
const COVER = [{ filter: 'brightness(1)' }, { filter: 'brightness(1)', offset: .5 }, { filter: 'brightness(.78)' }]
const FLIP_TIME = { duration: 900, easing: 'cubic-bezier(.45, .05, .35, 1)' }
const ARRIVE = [{ opacity: 0, transform: 'translateY(28px) scale(.96)' }, { opacity: 1, transform: 'none' }]
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
// A turning sheet rolls over, the way paper does when you turn it by its edge: the edge lifts and travels over
// towards the spine round a soft curl, so the part already over shows the back of the sheet; then it carries on
// past the spine and comes down on the other side. It's drawn as STRIPS strips hinged one after another from the
// spine, each turned by as much of the curl as it's in. Every strip carries its slice of both sides, the side
// leaving (front) and, turned round, the side arriving (back), shaded by how far it faces away from the light,
// with a shadow on the paper just under the curl.
const STRIPS = 16, STEPS = Array.from({ length: 25 }, (_, k) => k / 24), CURL = 80 // the curl's radius, px of paper
const curlAt = p => PAGE_W - p * (PAGE_W + Math.PI * CURL) // where the curl starts, px from the spine, p = how far through the turn
const over = (s, x) => Math.min(180, Math.max(0, (s - x) / CURL * 180 / Math.PI)) // degrees turned at s px from the spine, curl at x
const lit = (deg, s, x) => (.62 + .38 * Math.abs(Math.cos(deg * Math.PI / 180))) * (deg ? 1 : 1 - .2 * Math.max(0, 1 - (x - s) / 100))
// a sheet out of its spread at paper size, still dressed as its side's slot (holes, spine shading)
function frozen(sheet) {
  const slot = sheet.parentNode, c = slot.cloneNode(false)
  Object.assign(c.style, { position: 'absolute', top: 0, left: 0, width: PAGE_W + 'px', height: PAGE_H + 'px', margin: 0 })
  c.style.setProperty('--cover', slot.parentNode.style.getPropertyValue('--cover'))
  c.append(sheet.cloneNode(true))
  return { el: c, scroll: sheet.querySelector('.doc')?.scrollTop ?? 0 }
}
// the other side of a sheet when only one page shows at a time: plain paper
function blank(sp) {
  const c = document.createElement('div')
  c.className = 'slot left'
  c.innerHTML = `<div class="page${sp.querySelector('.page.album') ? ' album' : ''}"><div class="doc"></div></div>`
  Object.assign(c.style, { position: 'absolute', top: 0, left: 0, width: PAGE_W + 'px', height: PAGE_H + 'px' })
  c.style.setProperty('--cover', sp.style.getPropertyValue('--cover'))
  return { el: c, scroll: 0, none: true }
}
// the sheet in the air: hinged at screen x `spine`, scaled like its book; calls done (once) when it has landed
function curl({ front, back, dir, spine, top, scale }, done) {
  const next = dir === 'next', g = next ? -1 : 1, near = next ? 'left' : 'right', sw = PAGE_W / STRIPS
  const leaf = document.createElement('div'), moves = [], scrolls = []
  leaf.inert = true
  Object.assign(leaf.style, {
    position: 'fixed', zIndex: 30, left: (next ? spine : spine - PAGE_W) + 'px', top: top + 'px', width: PAGE_W + 'px', height: PAGE_H + 'px',
    scale: String(scale), transformOrigin: `${near} top`, perspective: '2400px', perspectiveOrigin: `${near} center`, pointerEvents: 'none',
  })
  let parent = leaf
  for (let i = 0; i < STRIPS; i++) {
    const strip = document.createElement('div'), mid = (i + .5) * sw
    Object.assign(strip.style, { position: 'absolute', top: 0, [near]: i ? sw + 'px' : 0, width: sw + 'px', height: '100%', transformStyle: 'preserve-3d', transformOrigin: `${near} center` })
    // front: its slice counting out from the spine; back: turned round, the slice it shows once over on the other side
    for (const [side, x, turned] of [[front, next ? -i * sw : (i + 1) * sw - PAGE_W, 0], [back, next ? (i + 1) * sw - PAGE_W : -i * sw, 180]]) {
      const face = document.createElement('div'), c = side.el.cloneNode(true)
      Object.assign(face.style, { position: 'absolute', top: 0, bottom: 0, left: '-1px', right: '-1px', overflow: 'hidden', backfaceVisibility: 'hidden', transform: `rotateY(${turned}deg)` }) // a hair wide: no seams
      c.style.left = x + 1 + 'px'
      face.append(c)
      strip.append(face)
      scrolls.push([c, side.scroll])
      moves.push([face, STEPS.map(p => ({ filter: `brightness(${lit(over(mid, curlAt(p)), mid, curlAt(p))})`, offset: p }))])
    }
    moves.push([strip, STEPS.map(p => ({ transform: `rotateY(${g * (over(mid, curlAt(p)) - (i && over(mid - sw, curlAt(p))))}deg)`, offset: p }))]) // on the strip before it
    parent.append(strip)
    parent = strip
  }
  // with nothing on the other side to land on (or lift off), the sheet folds away behind the book instead
  if (front.none || back.none) moves.push([leaf, [{ opacity: +!front.none }, { opacity: 1, offset: .45 }, { opacity: 1, offset: .55 }, { opacity: +!back.none }]])
  document.body.append(leaf)
  for (const [c, y] of scrolls) { const d = c.querySelector('.doc'); if (d) d.scrollTop = y } // pages that scroll their writing
  let landed = false
  const land = () => { if (landed) return; landed = true; leaf.remove(); done() }
  Promise.all(moves.map(([el, frames]) => el.animate(frames, FLIP_TIME).finished)).then(land, land)
  setTimeout(land, FLIP_TIME.duration + 300) // a tab that stops painting mid-turn (backgrounded) lands at once instead of freezing
  return land
}
// stayCopy: the sheet on the far side, left in its own slot behind whatever React puts there next,
// so the turning sheet lands on top of it (and the cover board can't hide it).
function keepScroll(from, to) { // pages scroll their writing inside themselves; cloning doesn't keep that
  const a = from.querySelector('.doc'), b = to.querySelector('.doc')
  if (a && b) b.scrollTop = a.scrollTop
}
function stayCopy(sheet) {
  const copy = sheet.cloneNode(true)
  copy.inert = true
  Object.assign(copy.style, { position: 'absolute', inset: 0 })
  sheet.parentNode.prepend(copy)
  keepScroll(sheet, copy)
  return copy
}
const PAGE_W = 525, PAGE_H = 700, GAP = 14, DESK_GAP = 110 // paper size (px at scale 1) and the space between two open books; keep in step with index.css
const freshPage = (b, title = '') => b.kind === 'album' ? albumPage(title, b.pages.length % LAYOUTS.length) : emptyPage(title)

// One book open on the desk. update(fn): fn(book, pageId) returns [book, pageId], applied to the latest state.
function Spread({ k, book, pageId, update, scale, one, two, active, onActivate, onClose, nav, photoFile, fillSlot }) {
  const sizer = useRef(null), spreadRef = useRef(null), follow = useRef(null)
  const turning = useRef(null), shown = useRef(null), flight = useRef(null) // turning: the turn until React has drawn the new spread; flight: lands the sheet in the air
  const i = book.pages.findIndex(p => p.id === pageId), { s, L, R } = spreadAt(i, one)
  const left = book.pages[L], right = book.pages[R], atEnd = !book.pages[R + 1], album = book.kind === 'album'

  // the sizer takes up the book's on-screen size in the layout (a transform doesn't)
  useLayoutEffect(() => {
    const sp = spreadRef.current
    Object.assign(sizer.current.style, { width: sp.offsetWidth * scale + 'px', height: sp.offsetHeight * scale + 'px' })
  })
  useLayoutEffect(() => {
    const sp = spreadRef.current, t = turning.current
    turning.current = null
    if (t) { // the spread has changed under the turning sheet: what's arriving is its back, and it comes down on it
      const land = sp.querySelector(t.dir === 'next' ? LEFT : RIGHT), bare = sp.querySelector(t.dir === 'next' ? RIGHT : LEFT)
      const shows = land?.parentNode.offsetParent, back = shows ? frozen(land) : blank(sp) // one page at a time hides the left-hand side
      if (shows) land.style.visibility = 'hidden' // until the sheet lands on it
      bare?.animate(UNCOVER, FLIP_TIME)
      t.under?.animate(COVER, FLIP_TIME)
      flight.current = curl({ ...t, back }, () => {
        flight.current = null
        if (shows) land.style.visibility = ''
        t.under?.remove()
        sp.closest('main')?.classList.remove('turning')
      })
    } else if (shown.current !== book.id && !still()) {
      for (const x of sp.querySelectorAll(`${LEFT}, ${RIGHT}`)) x.animate(ARRIVE, { duration: 320, easing: 'cubic-bezier(.3, 1.4, .5, 1)' })
    }
    shown.current = book.id
  }, [book.id, pageId])

  // A turn, before the spread changes: freeze the side about to lift (the front of the sheet) and where it hinges,
  // and leave a copy of the page on the other side to stay put until the sheet lands on it (layout effect).
  const turn = (fn, dir) => {
    flight.current?.() // still mid-turn from a fast double click: that sheet lands at once
    const sp = spreadRef.current, from = sp.querySelector(dir === 'next' ? RIGHT : LEFT)
    if (dir && from && !still()) {
      const shows = from.parentNode.offsetParent, right = sp.querySelector('.slot.right') // one page at a time hides the left
      const hinge = dir === 'back' && shows ? from.parentNode : right, r = hinge.getBoundingClientRect()
      const stay = sp.querySelector(dir === 'next' ? LEFT : RIGHT)
      turning.current = { dir, front: shows ? frozen(from) : blank(sp), spine: hinge === right ? r.left : r.right, top: r.top, scale: r.width / PAGE_W, under: stay && stayCopy(stay) }
      sp.closest('main').classList.add('turning') // swinging sheets mustn't flash scrollbars
    }
    update(fn)
  }
  const spreadOf = j => spreadAt(j, one).s
  const goTo = j => { // -1 = cover
    const t = spreadOf(j)
    turn((b, p) => [b, j < 0 ? null : b.pages[j].id], t > s ? 'next' : t < s ? 'back' : null)
  }
  // a new page goes at the end: on the blank side facing you, or on the back of the last sheet (turning it)
  const addPage = (title = '') => {
    const p = freshPage(book, title)
    turn(b => [{ ...b, pages: [...b.pages, p] }, p.id], spreadOf(book.pages.length) > s ? 'next' : null)
  }
  const next = () => s < 0 ? goTo(0) : atEnd ? addPage() : goTo(R + 1)
  const prev = () => s >= 0 && goTo(s ? R - (one ? 1 : 2) : -1)
  Object.assign(nav, { goTo, addPage, next, prev, swipe: dir => dir > 0 ? (s < 0 ? goTo(0) : !atEnd && goTo(R + 1)) : prev() })

  const updateBook = fn => update((b, p) => [fn(b), p])
  const updatePage = id => fn => updateBook(b => ({ ...b, pages: b.pages.map(p => p.id === id ? fn(p) : p) }))
  const touch = id => id && id !== pageId && update(b => [b, id]) // the page you write in is the one the toolbox adds to
  // A full page carries its last rows over, like writing on in a real notebook. They go to the page's
  // continuation ("… (cont.)", marked `of`), made right after it if there isn't one yet, so they never
  // land on an unrelated page. If you were typing in them, the book follows you there.
  const spill = (fromId, ids) => {
    const from = book.pages.find(p => p.id === fromId), base = from.title.replace(/ \(cont\.\)$/, '')
    const fresh = { ...emptyPage(base && `${base} (cont.)`), icon: from.icon, of: fromId, blocks: [] }
    const typing = ids.includes(document.activeElement?.closest('.doc [data-id]')?.dataset.id)
    // works from the latest state and does nothing if the rows already moved (effects may run twice)
    const move = b => {
      const k = b.pages.findIndex(p => p.id === fromId), f = b.pages[k], moved = f.blocks.filter(x => ids.includes(x.id))
      if (!moved.length) return b
      const c = b.pages[k + 1]?.of === fromId ? b.pages[k + 1] : fresh, pages = [...b.pages]
      pages.splice(k, c === fresh ? 1 : 2, { ...f, blocks: f.blocks.filter(x => !ids.includes(x.id)) }, { ...c, blocks: [...moved, ...c.blocks] })
      return { ...b, pages }
    }
    const toCont = b => { const n = move(b); return [n, n.pages[n.pages.findIndex(p => p.id === fromId) + 1].id] } // move, and open there
    if (left?.id === fromId) update(toCont) // left side spilled: it carries on on the right-hand side
    else if (typing) turn(toCont, 'next') // wrote past the right-hand side: turn over, keep going on the back
    else update((b, p) => [move(b), p])
    if (typing) follow.current = { id: ids.at(-1), from: fromId }
  }
  // the caret follows writing that carried over, as soon as it shows up on its new page
  useLayoutEffect(() => {
    const f = follow.current
    const el = f && sizer.current.querySelector(`.page:not([data-page="${f.from}"]) [data-id="${f.id}"] .content`)
    if (!el) return
    follow.current = null
    placeCaret(el, 'end')
  })

  const sheet = p => <Page key={p.id} page={p} onChange={updatePage(p.id)} onFull={ids => spill(p.id, ids)} focusTitle={active && p.id === pageId}
    album={album} onPhotoFile={(f, x, y, slot) => photoFile(p.id, { x, y }, slot)(f)} onFillSlot={fillSlot} />
  const where = s < 0 ? 'cover' : one || s === 0 || !right ? `p. ${(one || s === 0 ? R : L) + 1}` : `pp. ${L + 1}–${R + 1}`

  return <div className="sizer" ref={sizer} data-view={k} onPointerDown={onActivate} onFocus={onActivate}>
    {/* the book, open on a spread: closed = design panel | cover, then inside cover | 1, 2 | 3… */}
    <div ref={spreadRef} className={'spread' + (s < 0 ? ' closed' : '')} style={{ '--cover': book.cover.color, scale: String(scale) }}>
      {s >= 0 && <div className={`board pat-${book.cover.pattern}`} />}
      {/* index tabs: out of the left edge when open, out of the cover's right edge when closed */}
      <div className="tab-rail">
        {book.pages.map((p, j) => (
          <button key={p.id} className={'tab' + (s >= 0 && (j === R || (!one && j === L)) ? ' on' : '')} title={`${j + 1}. ${p.title || 'Untitled'}`}
            aria-label={`Go to page ${j + 1}: ${p.title || 'Untitled'}`} onClick={() => goTo(j)}>{j + 1}</button>
        ))}
      </div>
      <div className="slot left" onPointerDown={() => touch(left?.id)}>
        {s < 0 ? <CoverTools key={'tools' + book.id} book={book} onChange={updateBook} onOpen={() => goTo(0)} />
          : L < 0 ? <InsideCover key={'inside' + book.id} book={book} onChange={updateBook} /> : sheet(left)}
      </div>
      <div className="slot right" onPointerDown={() => touch(right?.id)}>
        {s < 0 ? <CoverFace key={'cover' + book.id} book={book} onChange={updateBook} />
          : right ? sheet(right)
          : <div key="blank" className="page blank"><button className="doc" onClick={() => addPage()}>＋ Write on this side</button></div>}
      </div>
      <div className="coil" />
    </div>
    {s >= 0 && <button className="chunky turn prev" title={(s ? 'Previous page' : 'Back to the cover') + ' (Alt+←)'}
      aria-label={s ? 'Previous page' : 'Back to the cover'} onClick={prev}>‹</button>}
    <button className="chunky turn next" title={(s < 0 ? 'Open the book' : atEnd ? 'Add a page' : 'Next page') + ' (Alt+→)'}
      aria-label={s < 0 ? 'Open the book' : atEnd ? 'Add a page' : 'Next page'} onClick={next}>{s >= 0 && atEnd ? '＋' : '›'}</button>
    <div className={'folio' + (two && active ? ' on' : '')}>
      <span>{book.title || 'Untitled book'} · {where} of {book.pages.length}</span>
      {onClose && <button className="del" title="Put this book away" aria-label="Put this book away" onClick={onClose}>×</button>}
    </div>
  </div>
}

// a view = a book open on the desk, at a page (null = closed, on its cover).
// The first lives in db.current / db.page, a second one open beside it in db.beside.
const viewOf = (d, k) => k ? d.beside : { current: d.current, page: d.page }
const withView = (d, k, v) => k ? { ...d, beside: v } : { ...d, ...v }

// Only ever shown unlocked (Lock.jsx): initial = the decrypted shelf, vault = where it's saved back, sealed.
export default function App({ initial, vault, onLock }) {
  const [db, setDb] = useState(initial)
  const [side, setSide] = useState(() => innerWidth >= 700)
  const [saveError, setSaveError] = useState(null)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme)
  const changePassword = async () => {
    const a = await ask({ title: 'Choose a new password', body: 'At least 8 characters. There’s no way to recover it, so pick one you’ll remember.', input: '', secret: true, ok: 'Next' })
    if (a === null) return
    if (a.length < 8) return ask({ title: 'That’s too short', body: 'Use at least 8 characters.', cancel: null })
    const b = await ask({ title: 'Repeat the new password', input: '', secret: true, ok: 'Change password' })
    if (b === null) return
    if (a !== b) return ask({ title: 'Those didn’t match', body: 'Your password is unchanged.', cancel: null })
    try { await vault.rekey(a, db, resealPhotos) } catch (e) { return ask({ title: 'Couldn’t change the password', body: `${e.message}. Your old one still works.`, cancel: null }) }
    toast('Password changed', '🔒')
  }
  const flipTheme = () => {
    const t = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = t
    try { localStorage.setItem('nook.theme', t) } catch { /* just won't be remembered */ }
    setTheme(t)
  }
  const main = useRef(null), fileRef = useRef(null), warned = useRef(false), keys = useRef({})
  const navs = useRef([{}, {}]) // each open book's goTo / addPage / next / prev / swipe (Spread fills them in)
  const [fit, setFit] = useState(null) // the desk's inner size, and whether it's a phone (one page at a time)
  const [home, setHome] = useState(true) // Nook opens on the bookcase
  const [pick, setPick] = useState(false) // on the bookcase to pick a book to open beside the first
  const [active, setActive] = useState(0) // which open book the sidebar, toolbox and keys work on
  const [booth, setBooth] = useState(false)
  const photoIn = useRef(null)
  useLayoutEffect(() => {
    const m = main.current, measure = () => {
      const cs = getComputedStyle(m)
      setFit({
        w: m.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
        h: m.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom), one: innerWidth <= 700,
      })
    }
    const ro = new ResizeObserver(measure)
    ro.observe(m)
    return () => ro.disconnect()
  }, [])
  const phone = !!fit?.one
  // the books on the desk: a phone only has room for the first
  const views = [viewOf(db, 0), ...(db.beside && !phone && db.beside.current !== db.current && db.books.some(b => b.id === db.beside.current) ? [db.beside] : [])]
  const n = views.length, two = n > 1, act = views[active] ? active : 0
  const one = phone || two // one page at a time: on a phone, and in each of two books side by side
  // scale the fixed-size books to fit the desk (leaving room for tabs, coil and turn buttons)
  const scale = fit ? Math.min(1.15, (fit.h - 28) / PAGE_H, (fit.w - (phone ? 0 : two ? 2 * 100 + DESK_GAP : 110)) / (n * (one ? PAGE_W : 2 * PAGE_W + GAP))) : 1
  const book = db.books.find(b => b.id === views[act].current)
  const page = book.pages.find(p => p.id === views[act].page) // none = looking at the cover
  const at = page ? book.pages.indexOf(page) : -1, { L, R } = spreadAt(at, one)
  const nav = navs.current[act]

  useEffect(() => {
    vault.save(db).then(() => setSaveError(null), e => {
      setSaveError(e.message)
      if (!warned.current) {
        warned.current = true
        ask({ title: 'Your latest changes are not saved', body: `${e.message}. Export a backup now so nothing is lost.`, cancel: null })
      }
    })
  }, [db])
  // the browser's own "leave site?" prompt, only while something failed to save
  useEffect(() => {
    if (!saveError) return
    const onLeave = e => e.preventDefault()
    addEventListener('beforeunload', onLeave)
    return () => removeEventListener('beforeunload', onLeave)
  }, [saveError])
  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); setSide(s => !s) }
      else if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        keys.current.nav?.()[e.key === 'ArrowRight' ? 'next' : 'prev']()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  // swipe on touch, or a two-finger sideways swipe on a trackpad, turns pages (never adds one):
  // in the book under the gesture, or the one you're working in
  useEffect(() => {
    const m = main.current
    let sum = 0, lastWheel = 0, quietUntil = 0, start = null
    const swipe = (dir, el) => {
      if (Date.now() < quietUntil || !keys.current.nav) return
      quietUntil = Date.now() + 800
      keys.current.nav(el.closest?.('.sizer')?.dataset.view).swipe(dir)
    }
    const onWheel = e => {
      const own = e.target.closest?.('.doc')
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.5 || (own && own.scrollWidth > own.clientWidth)) return // vertical, or the page itself scrolls sideways
      if (e.timeStamp - lastWheel > 300) sum = 0 // a new gesture
      lastWheel = e.timeStamp
      sum += e.deltaX
      if (Math.abs(sum) > 140) { swipe(Math.sign(sum), e.target); sum = 0 }
    }
    const onStart = e => { start = e.touches.length === 1 && !e.target.closest('.card') ? [e.touches[0].clientX, e.touches[0].clientY, e.timeStamp, e.target] : null }
    const onEnd = e => {
      if (!start) return
      const t = e.changedTouches[0], dx = t.clientX - start[0], dy = t.clientY - start[1]
      if (e.timeStamp - start[2] < 600 && Math.abs(dx) > 70 && Math.abs(dy) < Math.abs(dx) / 2) swipe(dx < 0 ? 1 : -1, start[3])
      start = null
    }
    m.addEventListener('wheel', onWheel, { passive: true })
    m.addEventListener('touchstart', onStart, { passive: true })
    m.addEventListener('touchend', onEnd, { passive: true })
    return () => {
      m.removeEventListener('wheel', onWheel)
      m.removeEventListener('touchstart', onStart)
      m.removeEventListener('touchend', onEnd)
    }
  }, [])
  keys.current = home ? {} : { nav: k => navs.current[k ?? act] }

  // fn(book, pageId) → [book, pageId] for the book open in view k, on the latest state
  const updateView = k => fn => setDb(d => {
    const v = viewOf(d, k), b = d.books.find(x => x.id === v.current), [nb, page] = fn(b, v.page)
    return withView({ ...d, books: d.books.map(x => x.id === b.id ? nb : x) }, k, { current: b.id, page })
  })
  const closeSideOnPhone = () => { if (innerWidth < 700) setSide(false) }
  const goTo = i => { nav.goTo(i); closeSideOnPhone() }

  // a book onto the desk, on its cover: where it's already open, else in place of the one you're working in
  // (or beside the first one, when picking)
  const openBook = id => {
    if (!home && id === book.id) return goTo(-1)
    if (pick && id === db.current) return toast('That one’s already open', '📖')
    const open = views.findIndex(v => v.current === id), k = pick ? 1 : open < 0 ? act : open
    setDb(d => withView(d, k, { current: id, page: null }))
    setActive(k)
    setHome(false)
    setPick(false)
    closeSideOnPhone()
  }
  // straight to a page anywhere on the shelf (search)
  const openPage = id => {
    const b = db.books.find(x => x.pages.some(p => p.id === id)), open = views.findIndex(v => v.current === b.id)
    setActive(open < 0 ? act : open)
    closeSideOnPhone()
    if (open >= 0 && !home) return navs.current[open].goTo(b.pages.findIndex(p => p.id === id))
    setDb(d => withView(d, open < 0 ? act : open, { current: b.id, page: id }))
    setHome(false)
  }
  const newBook = (shelf, kind) => {
    const b = emptyBook('', shelf, kind), k = pick ? 1 : act
    setDb(d => withView({ ...d, books: [...d.books, b] }, k, { current: b.id, page: null }))
    setActive(k)
    setHome(false)
    setPick(false)
    closeSideOnPhone()
  }
  const putAway = () => { setDb(d => ({ ...d, beside: undefined })); setActive(0) }
  const deleteBook = async b => {
    const n = b.pages.length
    if (!await ask({ title: 'Delete this book?', body: `“${b.title || 'Untitled book'}” and its ${n} page${n === 1 ? '' : 's'} will be gone for good.`, ok: 'Delete book', danger: true })) return
    setDb(d => {
      const books = d.books.filter(x => x.id !== b.id)
      if (!books.length) books.push(emptyBook('My Notebook', b.shelf))
      // whatever else was open stays open (on the left, if the left one went)
      const [first, second] = [viewOf(d, 0), d.beside].filter(v => v && v.current !== b.id)
      return { ...d, books, ...(first ?? { current: books[0].id, page: null }), beside: second }
    })
    toast(`“${b.title || 'Untitled book'}” taken off the shelf`, '🗑')
  }
  const deletePage = async p => {
    if (!await ask({ title: 'Tear out this page?', body: `“${p.title || 'Untitled'}” and everything on it will be gone for good.`, ok: 'Delete page', danger: true })) return
    updateView(act)((b, cur) => {
      const i = b.pages.findIndex(x => x.id === p.id), pages = b.pages.filter(x => x.id !== p.id)
      if (!pages.length) pages.push(emptyPage())
      return [{ ...b, pages }, cur === p.id ? pages[Math.max(0, i - 1)].id : cur] // the open page went away: land on the one before it
    })
    toast('Page torn out', '✂')
  }
  // photos nobody points at any more (a deleted page or book, a crash mid-add) are cleared out once per visit
  useEffect(() => {
    const used = usedPhotos(db)
    photoIds().then(ids => ids.filter(id => !used.has(id)).forEach(dropPhoto)).catch(() => {})
  }, [])

  const updatePage = id => fn => setDb(d => ({ ...d, books: d.books.map(b => ({ ...b, pages: b.pages.map(p => p.id === id ? fn(p) : p) })) }))
  // a picture onto a page: stored in IndexedDB, shown as a polaroid (or a booth strip, which has its own frame)
  // slot = an empty frame from the album layout to fill (it keeps its place and size; a booth strip takes strip shape)
  const addPhoto = async (pageId, { blob, ratio, strip }, at, slot) => {
    const id = uid()
    try { await putPhoto(id, blob) } catch (e) { return ask({ title: 'Couldn’t save the photo', body: e.message, cancel: null }) }
    if (slot) return updatePage(pageId)(p => ({
      ...p, cards: p.cards.map(c => c.id !== slot ? c : { ...c, img: id, ...(strip && { strip: true, w: 160, h: Math.round(160 * ratio) }) }),
    }))
    const w = strip ? 150 : 230, h = Math.round(strip ? w * ratio : (w - 20) * ratio + 58) // polaroid: 10px border + caption strip
    updatePage(pageId)(p => {
      const k = (p.cards?.length ?? 0) % 6 * 28
      return withCard(p, newCard('photo', at?.x ?? PAGE_W / 2 + k, at?.y ?? 60 + k, { w, h, img: id, strip: !!strip }))
    })
  }
  const photoFile = (pageId, at, slot) => async file => {
    try { await addPhoto(pageId, await shrink(file), at, slot) } catch { ask({ title: 'That picture couldn’t be opened', body: file.name, cancel: null }) }
  }
  const addSticker = async () => {
    const emoji = (await ask({ title: 'Add a sticker', body: 'Any emoji (Win + . opens the emoji picker).', input: STICKERS[Math.floor(Math.random() * STICKERS.length)], ok: 'Stick it' }))?.trim()
    if (emoji) addCard('sticker', { emoji: [...emoji].slice(0, 3).join('') })
  }
  const photoTool = k => k === 'photo' ? photoIn.current.click() : k === 'booth' ? setBooth({ pageId: page.id }) : addSticker()
  // the Upload / Booth buttons on an empty album frame
  const fillTarget = useRef(null)
  const fillSlot = (pageId, slot, how) => {
    if (how === 'booth') return setBooth({ pageId, slot })
    fillTarget.current = { pageId, slot }
    photoIn.current.click()
  }

  // the bookcase: move a book (before another, or to the end of a shelf), add / rename / remove shelves
  const moveBook = (id, shelf, before) => setDb(d => {
    const b = d.books.find(x => x.id === id), books = d.books.filter(x => x.id !== id)
    books.splice(before ? books.findIndex(x => x.id === before) : books.length, 0, { ...b, shelf })
    return { ...d, books }
  })
  const addShelf = () => setDb(d => ({ ...d, shelves: [...d.shelves, { id: uid(), name: '' }] }))
  const renameShelf = (id, name) => setDb(d => ({ ...d, shelves: d.shelves.map(x => x.id === id ? { ...x, name } : x) }))
  const deleteShelf = async s => {
    const n = db.books.filter(b => b.shelf === s.id).length, to = db.shelves.find(x => x.id !== s.id)
    if (n && !await ask({ title: 'Remove this shelf?', body: `Its ${n} book${n === 1 ? '' : 's'} will move to “${to.name || 'Untitled shelf'}”.`, ok: 'Remove shelf', danger: true })) return
    setDb(d => ({ ...d, shelves: d.shelves.filter(x => x.id !== s.id), books: d.books.map(b => b.shelf === s.id ? { ...b, shelf: to.id } : b) }))
    toast('Shelf removed', '🗑')
  }

  // click-to-add sticks the card on the page you're on, staggered so repeats don't stack exactly
  const addCard = (kind, extra) => {
    updatePage(page.id)(p => {
      const k = (p.cards?.length ?? 0) % 6 * 32
      return withCard(p, newCard(kind, PAGE_W / 2 + k, PAGE_H / 5 + k, extra))
    })
    closeSideOnPhone()
  }

  const count = d => `${d.books.length} book${d.books.length === 1 ? '' : 's'} (${d.books.reduce((s, b) => s + b.pages.length, 0)} pages)`
  const exportBackup = async () => {
    if (!await ask({ title: 'Export a backup?', body: `Downloads your whole shelf, ${count(db)} and photos, as one .json file you can import later. The file itself isn’t password-protected, so keep it somewhere safe.`, ok: 'Download' })) return
    // photos live outside the notes (IndexedDB), so they're packed in as data URLs
    const photos = {}
    for (const id of usedPhotos(db)) { const b = await getPhoto(id).catch(() => null); if (b) photos[id] = await toDataURL(b) }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...db, photos }, null, 1)], { type: 'application/json' }))
    a.download = `nook-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    toast('Backup downloaded', '⤓')
  }
  const importBackup = async e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    try {
      const raw = JSON.parse(await f.text())
      if (!isBackup(raw)) throw Error('this is not a Nook backup')
      const { photos = {}, ...rest } = raw, d = normalize(rest)
      if (!await ask({
        title: 'Replace your shelf?',
        body: `Your current ${count(db)} will be replaced with ${count(d)} from “${f.name}”. Export a backup first if you might want them back.`,
        ok: 'Replace', danger: true,
      })) return
      for (const [id, url] of Object.entries(photos)) await putPhoto(id, await (await fetch(url)).blob())
      setDb(d)
      toast(`Shelf restored · ${count(d)}`, '⤒')
    } catch (err) { ask({ title: 'Import failed', body: err.message, cancel: null }) }
  }

  const first = db.books.find(b => b.id === db.current)
  return <>
    <aside className={side && !home ? '' : 'hidden'}>
      <div className="side-head">
        <img src="/nook.svg" alt="" />Nook
        <button className="chunky theme-btn" onClick={onLock} title="Lock Nook" aria-label="Lock Nook">🔒</button>
        <button className="chunky theme-btn" onClick={flipTheme} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>{theme === 'dark' ? '☀️' : '🌙'}</button>
      </div>
      <button className="btn back-home" onClick={() => setHome(true)}>← All shelves</button>
      <button className="btn beside-btn" onClick={() => { setPick(true); setHome(true) }}>⧉ {two ? 'Swap the book beside' : 'Open a book beside this one'}</button>
      <nav className="pages">
        <div className="book-row" onClick={() => openBook(book.id)}>
          <span className={`mini-cover pat-${book.cover.pattern}`} style={{ '--cover': book.cover.color }}>{book.cover.sticker}</span>
          <span className="t">{book.title || 'Untitled book'}</span>
          <button className="del" title="Delete book" onClick={e => { e.stopPropagation(); deleteBook(book) }}>×</button>
        </div>
        {/* newest page first, the cover at the bottom */}
        <div className="toc">
          <button className="btn new-page" onClick={() => { nav.addPage(); closeSideOnPhone() }}>＋ New page</button>
          {book.pages.map((p, i) => (
            <div key={p.id} className={'page-item' + (page && (i === R || (!one && i === L)) ? ' active' : '')} onClick={() => goTo(i)}>
              <span className="pno">{i + 1}</span><span>{p.icon}</span>
              <span className="t">{p.title || 'Untitled'}</span>
              <button className="del" title="Delete page" onClick={e => { e.stopPropagation(); deletePage(p) }}>×</button>
            </div>
          )).reverse()}
          <div className={'page-item' + (at < 0 ? ' active' : '')} onClick={() => goTo(-1)}>
            <span className="pno">✦</span><span className="t">Cover</span>
          </div>
        </div>
      </nav>
      <div className="side-actions">
        <button className="chunky" title="Download a backup of your whole shelf" onClick={exportBackup}>⤓ Export</button>
        <button className="chunky" title="Restore your shelf from a backup file" onClick={() => fileRef.current.click()}>⤒ Import</button>
      </div>
      <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={importBackup} />
      <div className={'save-state' + (saveError ? ' bad' : '')} role="status" title={saveError ?? 'Saved in this browser'}>
        {saveError ? '⚠ Not saved!' : '✓ All saved'}
      </div>
    </aside>
    {!home && <button className="chunky toggle-side" title="Toggle sidebar (Ctrl+\)" aria-label="Toggle sidebar" onClick={() => setSide(s => !s)}>☰</button>}
    <main ref={main} className={home ? 'at-home' : two ? 'two' : ''}>
      {home ? <Shelves db={db} onOpen={openBook} onNewBook={newBook} onMove={moveBook}
        onAddShelf={addShelf} onRenameShelf={renameShelf} onDeleteShelf={deleteShelf}
        hint={pick && `Pick a book to open beside “${first.title || 'Untitled book'}”`}
        actions={pick ? <button className="chunky" onClick={() => { setPick(false); setHome(false) }}>Cancel</button> : <>
          <button className="chunky" onClick={flipTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>{theme === 'dark' ? '☀️' : '🌙'}</button>
          <button className="chunky" onClick={exportBackup}>⤓ Export</button>
          <button className="chunky" onClick={() => fileRef.current.click()}>⤒ Import</button>
          <button className="chunky" onClick={changePassword}>Change password</button>
          <button className="chunky" onClick={onLock}>🔒 Lock</button>
        </>} />
        : views.map((v, k) => {
          const b = db.books.find(x => x.id === v.current)
          return <Spread key={k} k={k} book={b} pageId={v.page} update={updateView(k)} scale={scale} one={one} two={two}
            active={k === act} onActivate={() => k !== act && setActive(k)} onClose={k ? putAway : null} nav={navs.current[k]}
            photoFile={photoFile} fillSlot={fillSlot} />
        })}
    </main>
    {!home && page && <div className="dock" role="toolbar" aria-label="Drag onto the page">
      {PHOTO_TOOLS.map(([k, icon, label]) => (
        <div key={k} className={`chip card-chip ${k}-tool`} role="button" tabIndex={0} title={label} draggable={k === 'sticker'}
          onClick={() => photoTool(k)} onKeyDown={e => e.key === 'Enter' && photoTool(k)}
          onDragStart={e => e.dataTransfer.setData(CARD_MIME, k)}>
          <span className="ic">{icon}</span>{label}
        </div>
      ))}
      <span className="dock-sep" />
      {CARDS.map(([k, icon, label]) => (
        <div key={k} className={`chip card-chip ${k}-chip`} draggable role="button" tabIndex={0} title={`Click or drag to add a ${label.toLowerCase()}`}
          onClick={() => addCard(k)} onKeyDown={e => e.key === 'Enter' && addCard(k)} onDragStart={e => e.dataTransfer.setData(CARD_MIME, k)}>
          <span className="ic">{icon}</span>{label}
        </div>
      ))}
      <span className="dock-sep" />
      {Object.entries(TYPES).map(([t, [label, icon]]) => (
        <div key={t} className="chip" draggable title={`Drag a ${label.toLowerCase()} block onto the page`}
          onDragStart={e => { e.dataTransfer.setData(PALETTE_MIME, t); e.dataTransfer.effectAllowed = 'copyMove' }}>
          <span className="ic">{icon}</span>{label}
        </div>
      ))}
    </div>}
    <input ref={photoIn} type="file" accept="image/*" multiple hidden
      onChange={e => { // into the frame that asked for it (first picture), anything else onto the page
        const t = fillTarget.current, files = [...e.target.files]
        fillTarget.current = null
        files.forEach((f, i) => photoFile(t?.pageId ?? page.id, null, i ? null : t?.slot)(f))
        e.target.value = ''
      }} />
    {booth && <Photobooth onClose={() => setBooth(false)}
      onDone={async shot => { setBooth(false); await addPhoto(booth.pageId, shot, null, booth.slot); toast('Stuck in!', '📸') }} />}
    <Island pages={db.books.flatMap(b => b.pages.map(p => ({ ...p, book: b.title || 'Untitled book' })))}
      title={home ? 'Shelves' : page ? page.title || 'Untitled' : book.title || 'Untitled book'} openPage={openPage}
      newPage={q => home // from the bookcase: straight onto the end of the book you were in
        ? (updateView(act)(b => { const p = freshPage(b, q); return [{ ...b, pages: [...b.pages, p] }, p.id] }), setHome(false))
        : nav.addPage(q)} />
  </>
}
