// A drawing of a T3 Code window for the README pictures. All chats are invented.
// It uses no T3 Code logo, wordmark or code.
interface Chat { id: string, title: string, project: string, state: string, messages: [who: 'you' | 'agent' | 'tool', text: string][] }

const chats: Chat[] = [
  { id: 'Online shop-0', title: 'Weekend discount', project: 'Online shop', state: 'Waiting', messages: [
    ['you', 'Add a 20% weekend discount to the shop.'],
    ['tool', 'Read 6 files, changed 2'],
    ['agent', 'The discount is ready and starts on Friday at 6 pm. The price shows on the product page and in the cart.'],
    ['agent', 'One question before I finish: Should the 20% discount also apply to items already on sale?'],
  ] },
  { id: 'Newsletter-0', title: 'April offers', project: 'Newsletter', state: 'Done', messages: [] },
  { id: 'Kitchen-0', title: 'Compare paint colors', project: 'Kitchen', state: 'Done', messages: [] },
  { id: 'Food drive-0', title: 'Find a drop-off point', project: 'Food drive', state: '41m', messages: [] },
  { id: 'Rail trip-0', title: 'Check train times', project: 'Rail trip', state: '10h', messages: [] },
  { id: 'Book club-0', title: 'Next month’s book', project: 'Book club', state: '1d', messages: [] },
  { id: 'Spring catalog-0', title: 'Choose cover photos', project: 'Spring catalog', state: 'Working', messages: [
    ['you', 'Pick three cover photos for the spring catalog.'],
    ['tool', 'Looked at 24 photos'],
    ['agent', 'Three photos fit the spring theme: the tulip field, the market stall and the open window. I am preparing each one in the cover size.'],
    ['tool', 'Resizing photos'],
  ] },
  { id: 'Summer fair-0', title: 'Plan the stalls', project: 'Summer fair', state: 'Working', messages: [] },
]

const picture = (path: string, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`

export function workspace(scheme: 'light' | 'dark') {
  return `<!doctype html><html lang="en" class="${scheme}"><meta charset="utf-8"><style>
    :root { --back:#fff; --text:#26262a; --soft:#77777f; --line:#ececef; --pick:#f1f1f3; --bubble:#f1f1f3; --blue:#2563eb; --green:#15924c; --amber:#b45309 }
    .dark { --back:#000; --text:#ececf0; --soft:#8b8b94; --line:#1c1c20; --pick:#1d1d20; --bubble:#1d1d20; --blue:#6c9dff; --green:#4cd58a; --amber:#f5b041 }
    * { box-sizing:border-box } svg { display:block; vertical-align:middle; flex:none }
    body { margin:0; height:100vh; background:var(--back); color:var(--text); font:13px/1.5 system-ui, sans-serif }
    #root { display:flex; height:100% }
    nav { width:246px; border:solid var(--line); border-width:0 1px; display:flex; flex-direction:column; padding:0 8px 10px }
    .bar { height:52px; flex:none; display:flex; align-items:center; gap:14px; color:var(--soft) }
    nav .bar { padding-left:calc(var(--desktop-window-controls-inset, 12px) - 2px) }
    nav .find { display:flex; align-items:center; gap:9px; height:34px; padding:0 10px; color:var(--soft) }
    nav .find svg:last-child { margin-left:auto }
    nav a { display:flex; justify-content:space-between; gap:8px; height:37px; align-items:center; padding:0 10px; border-radius:7px; white-space:nowrap }
    nav a.on { background:var(--pick) } nav a small { font-size:11.5px; color:var(--soft) }
    nav a small[data-state=Done] { color:var(--green) } nav a small[data-state=Working] { color:var(--blue) }
    nav a small[data-state=Waiting] { color:var(--amber) }
    nav h4 { margin:auto 10px 4px; font:12px system-ui; color:var(--soft) }
    article { flex:1; min-width:0; display:flex; flex-direction:column }
    article .bar { padding:0 20px; gap:9px; font-size:14px } article .bar b { color:var(--text); font-weight:550 }
    #log { flex:1; width:100%; max-width:600px; margin:0 auto; padding:14px 26px; font-size:14px; line-height:1.6 }
    #log p { margin:0 0 14px } #log .you { width:fit-content; max-width:85%; margin-left:auto; padding:8px 13px; border-radius:12px; background:var(--bubble) }
    #log .tool { color:var(--soft); font-size:13px } #log .tool::before { content:'›_'; margin-right:9px; font-family:ui-monospace, monospace; font-size:11px }
    #box { width:calc(100% - 44px); max-width:556px; margin:0 auto 18px; padding:13px 14px 11px; border:1px solid var(--line); border-radius:15px; background:var(--pick) }
    #text { min-height:22px; font-size:14px } #text:empty::before { content:'Ask anything'; color:var(--soft) }
    #text:not(:empty)::after { content:''; display:inline-block; width:1.5px; height:15px; margin-left:1px; background:currentColor; vertical-align:-2px }
    #box div:last-child { display:flex; justify-content:space-between; align-items:center; margin-top:12px; color:var(--soft) }
    #box i { display:grid; place-items:center; width:28px; height:28px; border-radius:50%; background:var(--line) }
    .dark #box i { background:#34343a }
    #box.full i, .dark #box.full i { background:var(--blue); color:#fff }
    #hero { display:none; margin:auto 0 22px; text-align:center; font-size:23px; letter-spacing:-.4px }
    #hero small { display:block; margin-top:5px; font-size:13px; letter-spacing:0; color:var(--soft) }
    .fresh #log { display:none } .fresh #hero { display:block } .fresh #box { margin-bottom:auto }
    #lights { position:fixed; left:14px; top:20px; z-index:9; display:flex; gap:8px } #lights u { width:12px; height:12px; border-radius:50% }
  </style><body><div id="root">
    <nav><div class="bar">${picture('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M16 15l-3-3 3-3"/>')}
      ${picture('<path d="M19 12H5M11 6l-6 6 6 6"/>', 15)}${picture('<path d="M5 12h14M13 6l6 6-6 6"/>', 15)}</div>
      <div class="find">${picture('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>')}Search${picture('<path d="M12 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M18.500 3.500l2 2L12 14l-3 1 1-3Z"/>')}</div>
      <div id="done"></div><h4>Working</h4><div id="working"></div></nav>
    <article><div class="bar"><span></span>/<b></b></div><div id="log"></div>
      <div id="hero"><span></span><small>or start without a project</small></div>
      <div id="box"><div id="text"></div><div>${picture('<path d="m20 11-8.500 8.500a5 5 0 0 1-7-7L13 4a3.300 3.300 0 0 1 4.700 4.700l-8.300 8.300a1.700 1.700 0 0 1-2.400-2.400L14.500 7"/>')}<i>${picture('<path d="M12 19V5M6 11l6-6 6 6"/>')}</i></div></div></article>
  </div><script>
    const chats = ${JSON.stringify(chats)}
    const at = id => document.getElementById(id)
    let current
    function draw() {
      if (!current?.title.startsWith('New')) current = chats.find(chat => chat.id === decodeURIComponent(location.hash.split('/')[2] ?? '')) ?? current
      for (const name of ['done', 'working']) at(name).replaceChildren(...chats.filter(chat => (chat.state === 'Working') === (name === 'working')).map(chat => {
        const link = document.createElement('a'), state = document.createElement('small')
        link.className = chat === current ? 'on' : ''
        state.dataset.state = state.textContent = chat.state
        link.append(chat.title, state)
        return link
      }))
      document.querySelector('article span').textContent = current.project
      document.querySelector('article b').textContent = current.title
      at('log').replaceChildren(...current.messages.map(([who, text]) => Object.assign(document.createElement('p'), { className: who, textContent: text })))
    }
    addEventListener('hashchange', draw)
    addEventListener('type', event => { at('text').textContent = event.detail; at('box').className = 'full' })
    addEventListener('fresh', event => {
      current = { title: 'New thread', project: event.detail, messages: [] }
      document.querySelector('article').className = 'fresh'
      document.querySelector('#hero span').textContent = 'What should we build in ' + event.detail + '?'
      draw()
    })
    addEventListener('ring', event => { chats.find(chat => chat.id === event.detail).state = 'Waiting'; draw() })
    addEventListener('send', () => {
      current.messages.push(['you', at('text').textContent], ['tool', 'Updating the discount rules'])
      current.state = 'Working'
      at('text').textContent = at('box').className = ''
      draw()
    })
    draw()
    // Outside the body, like the real window buttons. The sidebar moves the body.
    const lights = document.createElement('div')
    lights.id = 'lights'
    for (const color of ['#ff5f57', '#febc2e', '#28c840']) lights.append(Object.assign(document.createElement('u'), { style: 'background:' + color }))
    addEventListener('load', () => document.documentElement.append(lights))
  </script></body></html>`
}
