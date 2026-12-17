// Run after "npx playwright install chromium" with npm run test:browser.
// All API, WebSocket and asset requests are intercepted. No real accounts.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {build} from 'vite'

const origin='http://127.0.0.1:4211'
const backend='https://sample.supabase.co'
const uid='00000000-0000-4000-8000-000000000001'
const profile={id:uid,name:'Тест',partner_id:null,invite_code:'abcd1234',onboarding_done:false}
const headers=JSON.parse(await readFile('vercel.json')).headers[0].headers
const scenarios=await build({configFile:false,envFile:false,define:{
  'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(backend),
  'import.meta.env.VITE_SUPABASE_ANON_KEY':JSON.stringify('local-ui-test'),
},esbuild:{jsx:'automatic'},build:{write:false},logLevel:'error'})
const assets=new Map(scenarios.output.map(f=>['/'+f.fileName,f]))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
let connections=0,updates=0,failDate=true
const errors=[]
const photos=[]
const signed=[]
const downloaded=[]
try {
  const page=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',error=>errors.push(error.message))
  await page.routeWebSocket('**/*',ws=>ws.onMessage(()=>{}))
  await page.addInitScript(uid=>{
    if(location.hostname!=='127.0.0.1'||location.search.includes('reset'))return
    const session={access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:uid}}
    localStorage.setItem('sb-sample-auth-token',JSON.stringify(session))
  },uid)
  await page.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url()), method=req.method()
    if(url.origin===origin){
      if(url.pathname==='/api/password-range')return route.fulfill({body:'A'.repeat(35)+':0'})
      const asset=assets.get(url.pathname==='/'?'/index.html':url.pathname)
      if(!asset)return route.abort()
      const type=asset.type==='chunk'?'text/javascript':asset.fileName.endsWith('.css')?'text/css':'text/html'
      return route.fulfill({body:asset.code??asset.source,contentType:type+'; charset=utf-8',
        headers:Object.fromEntries(headers.map(h=>[h.key,h.value]))})
    }
    if(url.origin!==backend)return route.abort()
    const reply=(json,status=200)=>route.fulfill({status,json,headers:{'Access-Control-Allow-Origin':origin}})
    if(method==='OPTIONS')return reply({})
    if(url.pathname.includes('/object/public/')) {
      errors.push('Public storage request')
      return route.abort()
    }
    if(url.pathname.startsWith('/storage/v1/object/sign/')){
      if(method==='POST'){
        const {paths}=req.postDataJSON()
        signed.push(...paths)
        return reply(paths.map(path=>({path,signedURL:'/object/sign/photos/'+path+'?token=mock'})))
      }
      downloaded.push(url.pathname.split('/photos/')[1])
      return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>'})
    }
    switch(url.pathname.split('/').pop()){
      case 'moments':return reply(photos)
      case 'user':
        if(method==='PUT')updates++
        return reply({id:uid,email:'demo@example.org',app_metadata:{},user_metadata:{}})
      case 'connect_partner_by_invite':
        connections++
        return reply({partner_id:'test-partner'})
      case 'profiles': {
        const input=req.postDataJSON()||{}
        if(input.birthday && failDate){failDate=false;return reply({message:'Temporary error'},503)}
        Object.assign(profile,input)
        return reply(profile)
      }
      default:return reply([])
    }
  })
  const text=t=>page.getByText(t,{exact:true}).first()
  await page.goto(origin)
  await text('Начать').click()
  await page.locator('input[type=text]').first().fill('Тест')
  await text('Далее').click()
  await page.locator('input[type=date]').fill('1999-01-03')
  await text('Далее').click()
  await page.getByRole('alert').waitFor()
  await text('Далее').click()
  await text('Когда вы вместе?').waitFor()
  await page.locator('input[type=date]').fill('2025-01-03')
  await text('Далее').click()
  await text('Моя ссылка').waitFor()
  assert.equal(profile.birthday,'1999-01-03')
  assert.equal(profile.couple_start_date,'2025-01-03')
  profile.onboarding_done=true
  await page.goto(origin+'/?invite=abcd1234')
  await text('Принять приглашение').waitFor()
  assert.equal(connections,0)
  assert.ok(!page.url().includes('invite'))
  await text('Отклонить').click()
  await page.locator('.dock').waitFor()
  await page.reload()
  await page.locator('.dock').waitFor()
  assert.equal(connections,0)
  await page.goto(origin+'/?invite=abcd1234')
  await text('Принять приглашение').click()
  await text('Партнёр подключён!').waitFor()
  assert.equal(connections,1)
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()})
  await page.goto(origin+'/?reset=true#access_token=local_test_only&refresh_token=local_refresh&expires_in=3600&token_type=bearer&type=recovery')
  await text('Новый пароль').waitFor()
  const inputs=page.locator('input[type=password]')
  await inputs.nth(0).fill('LocalTemporaryPass!')
  await inputs.nth(1).fill('wrong')
  await text('Сохранить пароль').click()
  await text('Пароли не совпадают').waitFor()
  assert.equal(updates,0)
  await inputs.nth(1).fill('LocalTemporaryPass!')
  await text('Сохранить пароль').click()
  await page.locator('.dock').waitFor()
  assert.equal(updates,1)
  const legacy=backend+'/storage/v1/object/public/photos/'
  profile.avatar_url=legacy+'avatar.jpg'
  photos.push({id:'m1',title:'Момент',user_id:uid,created_at:new Date().toISOString(),photo_url:legacy+'old.jpg'})
  await page.goto(origin)
  await page.waitForFunction(()=>['.portraits img','.album-strip img'].every(sel=>document.querySelector(sel)?.naturalWidth))
  assert.deepEqual(downloaded.slice().sort(),['small-v1/avatar.jpg.jpg','small-v1/old.jpg.jpg'])
  const initial=signed.length
  await page.locator('.dock').getByText('Фото',{exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('.story-card img')?.naturalWidth)
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await page.locator('.story-card').click()
  await page.locator('.photo-stage img.ready').waitFor()
  assert.equal(signed.length,initial)
  assert.equal(downloaded.filter(path=>path==='old.jpg').length,1)
  assert.deepEqual(errors,[])
  console.log('Passed: onboarding retry, invitation consent, password recovery, thumbnail reuse and fullscreen photo')
} finally { await browser.close() }
