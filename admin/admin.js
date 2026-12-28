// كل ما يُنشر يُوقَّع هنا في المتصفح بالمفتاح الخاص، والتطبيق يرفض أي ملف بلا توقيع صحيح.
const REPO = 'https://api.github.com/repos/anjezapp/anjezapp.github.io', FEED = 'app/feed.json', VAULT = 'anjez.admin', APP = 'com.anjez.app'
const $ = (id) => document.getElementById(id), enc = new TextEncoder(), dec = new TextDecoder()
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s) }
const un64 = (s) => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0))
class Say extends Error {}
const bad = (m) => { throw new Say(m) }
const hex = async (data) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(x => x.toString(16).padStart(2, '0')).join('')
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
let token = '', priv, pub, code = '', feed = null, sha, people = null

// ---------- الخزنة ----------
const derive = async (pass, salt) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
async function seal(pass, value) { const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await derive(pass, salt), enc.encode(JSON.stringify(value))); localStorage.setItem(VAULT, JSON.stringify({ salt: b64(salt), iv: b64(iv), ct: b64(ct) })) }
async function unseal(pass) { const v = JSON.parse(localStorage.getItem(VAULT)); try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(v.iv) }, await derive(pass, un64(v.salt)), un64(v.ct)))) } catch { bad('كلمة السر غير صحيحة.') } }
async function useKey(k) { priv = await crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e, d: k.d, p: k.p, q: k.q, dp: k.dp, dq: k.dq, qi: k.qi }, RSA, false, ['sign']); pub = await crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e }, RSA, false, ['verify'])
  // رمز قراءة الأسماء مشتق من المفتاح الخاص، فلا تحتاج إلى كلمة سر أخرى
  code = await hex(enc.encode('anjez-users:' + k.d)) }

// ---------- GitHub ----------
async function api(path, method = 'GET', body) {
  let r; try { r = await fetch(REPO + path, { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, body: body && JSON.stringify(body) }) } catch { bad('تعذّر الاتصال بـ GitHub. تأكد من الإنترنت ثم أعد المحاولة.') }
  if (r.status === 404 && method === 'GET') return null
  if (r.status === 401) bad('رمز GitHub غير صحيح أو انتهت مدته. أنشئ رمزًا جديدًا، ثم اضغط «قفل» و«نسيت كلمة السر» وأعد الإعداد.')
  if (r.status === 403 || r.status === 404) bad('رمز GitHub لا يملك صلاحية الكتابة في المستودع. يلزم Contents: Read and write.')
  if (r.status === 409 || r.status === 422) bad('تغيّر الملف أثناء العمل. أعد تحميل الصفحة ثم حاول مرة أخرى.')
  if (!r.ok) bad(`لم يقبل GitHub الطلب (${r.status}). أعد المحاولة بعد قليل.`)
  return r.json()
}
async function load() {
  const f = await api('/contents/' + FEED); sha = f?.sha; if (!f) { feed = { seq: 0, messages: [], web: [], native: null }; return }
  const box = JSON.parse(dec.decode(un64(f.content))), data = un64(box.data)
  if (!await crypto.subtle.verify(RSA, pub, un64(box.sig), data)) bad('الملف المنشور موقّع بمفتاح آخر. تأكد أنك اخترت admin-key.json الصحيح.')
  feed = JSON.parse(dec.decode(data))
}
// يقرأ آخر نسخة، يطبّق التعديل، يوقّع، ثم ينشر
async function publish(change, note) {
  await load(); const next = structuredClone(feed), now = Date.now(); next.messages = next.messages.filter(m => !m.until || m.until > now)
  change(next); next.seq = Math.max(now, feed.seq + 1)
  const data = enc.encode(JSON.stringify(next)), sig = await crypto.subtle.sign(RSA, priv, data)
  const r = await api('/contents/' + FEED, 'PUT', { message: note, content: b64(enc.encode(JSON.stringify({ data: b64(data), sig: b64(sig) }))), ...(sha && { sha }) })
  sha = r.content.sha; feed = next; draw()
}

// ---------- الواجهة ----------
const status = (m, err) => { const s = $('status'); s.hidden = !m; s.textContent = m; s.classList.toggle('bad', !!err) }
const el = (tag, text, on) => { const e = document.createElement(tag); e.textContent = text; if (on) { e.type = 'button'; e.onclick = on } return e }
const when = (t) => new Date(t).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' })
const busy = async (fn) => { const B = [...document.querySelectorAll('button')].filter(b => !b.disabled); B.forEach(b => { b.disabled = true }); try { await fn() } catch (e) { if (!(e instanceof Say)) console.error(e); status(e instanceof Say ? e.message : 'حدث خطأ غير متوقع. أعد تحميل الصفحة ثم حاول مرة أخرى.', true) } finally { B.forEach(b => { b.disabled = false }) } }
const form = (id, fn) => { $(id).onsubmit = (e) => { e.preventDefault(); busy(fn) } }
const show = (id) => { for (const x of ['setup', 'login', 'app']) $(x).hidden = x !== id; $('lock').hidden = id !== 'app' }
const tab = (p) => { for (const b of document.querySelectorAll('[role=tab]')) { const on = b.dataset.p === p; b.setAttribute('aria-selected', on); $('p-' + b.dataset.p).hidden = !on } status(''); if (p === 'users' && feed?.users && !people) busy(loadUsers) }
document.querySelectorAll('[role=tab]').forEach(b => { b.onclick = () => tab(b.dataset.p) })
const SOON = 'يصل خلال دقائق إلى من يفتح التطبيق الآن، وإلى الباقين عند فتحه.'
const drop = (q, change, note) => () => { if (confirm(q)) busy(async () => { status('جارٍ الحذف…'); await publish(change, note); status('تم الحذف.') }) }
function draw() {
  $('u-on').hidden = !feed.users; $('u-setup').hidden = !!feed.users
  const now = Date.now(), out = [], item = (...k) => { const d = el('div', ''); d.className = 'item'; d.append(...k); out.push(d) }
  for (const m of feed.messages.filter(m => !m.until || m.until > now).sort((a, b) => b.id - a.id)) item(el('b', m.title), el('small', `${when(m.id)}${m.important ? '، مهمة' : ''}${m.until ? '، تظهر حتى ' + when(m.until) : ''}`), el('p', m.body), el('button', 'حذف الرسالة', drop(`حذف الرسالة «${m.title}» من التطبيق عند الجميع؟`, f => { f.messages = f.messages.filter(x => x.id !== m.id) }, 'Remove message')))
  if (feed.native) item(el('b', `تنبيه الإصدار ${feed.native.name}`), el('small', when(feed.native.id)), el('p', feed.native.notes), el('button', 'حذف التنبيه', drop('حذف تنبيه الإصدار الجديد؟', f => { f.native = null }, 'Remove release notice')))
  for (const w of feed.web) item(el('b', `تحديث تلقائي ${w.name}`), el('small', `${when(w.v)}، لمن عنده الإصدار ${w.baseName}`), el('button', 'إيقاف التحديث', drop('إيقاف وصول هذا التحديث؟ من وصله بالفعل يبقى عنده.', f => { f.web = f.web.filter(x => x.v !== w.v) }, 'Remove update')))
  $('list').replaceChildren(...(out.length ? out : [el('p', 'لا يوجد شيء منشور. ابدأ من «رسالة جديدة».')]))
}
async function enter(v) { token = v.token; await useKey(v.key); await load() }
function opened() { draw(); drawPaid(); show('app'); tab('msg') }

form('setup', async () => {
  status('جارٍ الفحص…'); let k; try { k = JSON.parse(await $('s-key').files[0].text()) } catch { bad('هذا ليس ملف المفتاح. اختر admin-key.json.') }
  if (k.app !== APP || !k.key?.d) bad('هذا ليس ملف المفتاح. اختر admin-key.json.')
  const v = { token: $('s-token').value.trim(), key: k.key }; token = v.token; const repo = await api(''); if (!repo?.permissions?.push) bad('رمز GitHub لا يملك صلاحية الكتابة في المستودع. يلزم Contents: Read and write.')
  await enter(v); await seal($('s-pass').value, v); $('setup').reset(); opened()
})
form('login', async () => { status('جارٍ الدخول…'); await enter(await unseal($('l-pass').value)); $('login').reset(); opened() })
$('forget').onclick = () => { if (confirm('مسح بيانات هذه الصفحة من هذا الجهاز وإعادة الإعداد؟ ستحتاج إلى ملف المفتاح ورمز GitHub.')) { localStorage.removeItem(VAULT); location.reload() } }
$('lock').onclick = () => location.reload()

form('p-msg', async () => {
  const title = $('m-title').value.trim(), body = $('m-body').value.trim(), link = $('m-link').value.trim(), days = +$('m-days').value; if (!title || !body) bad('اكتب العنوان ونص الرسالة.')
  if (!confirm(`إرسال «${title}» إلى كل المستخدمين؟`)) return
  status('جارٍ الإرسال…'); const id = Date.now()
  await publish(f => f.messages.push({ id, title, body, ...(link && { link, linkText: $('m-linktext').value.trim() }), ...(days && { until: id + days * 864e5 }), ...($('m-important').checked && { important: true }) }), 'New message')
  $('p-msg').reset(); status('أُرسلت الرسالة. ' + SOON)
})

// ---------- أسماء المستخدمين ----------
async function rpc(at, name, args) {
  let r; try { r = await fetch(at.url + '/rest/v1/rpc/' + name, { method: 'POST', cache: 'no-store', headers: { apikey: at.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_code: code, ...args }) }) } catch { bad('تعذّر الاتصال بـ Supabase. تأكد من عنوان المشروع ومن الإنترنت. المشروع المجاني يتوقف بعد أسبوع بلا استخدام، فأعد تشغيله من لوحة Supabase.') }
  if (r.ok) return r.json()
  const e = await r.json().catch(() => ({}))
  if (e.message === 'denied') bad('كود الإعداد في Supabase يخص ملف مفتاح آخر. انسخ الكود من هنا وشغّله من جديد.')
  if (e.message === 'missing') bad('هذا المستخدم حذف بياناته. حدّث القائمة.')
  if (e.code === 'PGRST202') bad('كود الإعداد لم يُشغَّل بعد أو قديم. انسخه وشغّله في SQL Editor.')
  if (r.status === 401) bad('المفتاح العام غير صحيح. انسخ Publishable key من إعدادات المشروع.')
  bad(`لم يقبل Supabase الطلب (${r.status}). تأكد أن المشروع يعمل ثم أعد المحاولة.`)
}
const DAY = 864e5, kod = (p) => p.id.slice(0, 8).toUpperCase(), subbed = (p) => p.until && Date.parse(p.until) > Date.now()
const till = (p) => !subbed(p) ? 'بلا اشتراك' : Date.parse(p.until) - Date.now() > 50 * 365 * DAY ? 'اشتراك دائم' : `مشترك حتى ${new Date(p.until).toLocaleDateString('ar-EG', { dateStyle: 'medium' })}`
function drawUsers() {
  const q = $('u-find').value.trim(), only = $('u-only').value, week = Date.now() - 7 * DAY
  const L = people.filter(p => (!q || p.name?.includes(q) || kod(p).startsWith(q.toUpperCase())) && (only === 'named' ? p.name : only === 'paid' ? subbed(p) : true)), shown = L.slice(0, 300)
  $('u-stats').replaceChildren(...[['كل المستخدمين', people.length], ['كتبوا أسماءهم', people.filter(p => p.name).length], ['نشطون هذا الأسبوع', people.filter(p => Date.parse(p.last) > week).length], ['مشتركون', people.filter(subbed).length]].map(([k, n]) => { const d = el('div', ''); d.append(el('b', n), el('small', k)); return d }))
  $('u-note').textContent = !people.length ? 'لم يوافق أي مستخدم على الظهور هنا بعد.' : !L.length ? 'لا توجد نتائج.' : L.length > 300 ? 'المعروض أول 300. استخدم البحث للوصول إلى الباقي.' : ''
  $('u-list').replaceChildren(...shown.map(p => {
    const li = el('li', ''), b = el('b', p.name || 'بلا اسم'), days = document.createElement('select'), row = el('div', '')
    b.dir = 'auto'; days.setAttribute('aria-label', 'مدة الاشتراك'); days.append(...[[30, 'شهر'], [90, '3 أشهر'], [365, 'سنة'], [36500, 'دائم'], [7, 'أسبوع تجربة'], ...(subbed(p) ? [[0, 'إلغاء الاشتراك']] : [])].map(([v, t]) => new Option(t, v)))
    row.className = 'grant'; row.append(days, el('button', subbed(p) ? 'تعديل الاشتراك' : 'تفعيل الاشتراك', () => grant(p, +days.value, days.selectedOptions[0].text)))
    li.append(b, el('small', `الكود ${kod(p)}، ${till(p)}`), el('small', `آخر استخدام ${when(p.last)}، أول مرة ${when(p.first)}، الإصدار ${p.version}`), row); return li
  }))
}
function grant(p, days, label) {
  const who = `${p.name || 'بلا اسم'} (${kod(p)})`; if (!confirm(days ? `${subbed(p) ? 'إضافة' : 'تفعيل'} اشتراك «${label}» للمستخدم ${who}؟` : `إلغاء اشتراك ${who}؟`)) return
  busy(async () => { status('جارٍ الحفظ…'); p.until = (await rpc(feed.users, 'anjez_grant', { p_id: p.id, p_days: days })).until; drawUsers(); status(days ? 'تم. يظهر عند المستخدم فور ضغطه «تحقق من اشتراكي»، أو وحده خلال 12 ساعة من الاستخدام.' : 'أُلغي الاشتراك. يصل إلى هاتف المستخدم خلال 12 ساعة من الاستخدام.') })
}
async function loadUsers() { status('جارٍ تحميل المستخدمين…'); people = await rpc(feed.users, 'anjez_list'); drawUsers(); status('') }
$('u-find').oninput = $('u-only').onchange = () => people && drawUsers()
$('u-load').onclick = () => busy(loadUsers)
$('u-sql').onclick = () => busy(async () => { const r = await fetch('users.sql', { cache: 'no-store' }); if (!r.ok) bad('ملف users.sql غير موجود بجانب هذه الصفحة. ارفعه إلى مجلد admin.'); await navigator.clipboard.writeText((await r.text()).replace('__CODE__', await hex(enc.encode(code)))); status('نُسخ الكود. الصقه في SQL Editor واضغط Run.') })
// المفتاح يُنشر للجميع داخل التطبيق، فلا يُقبل هنا مفتاح سري أبدًا
const publicKey = (k) => { if (/^sb_publishable_[\w-]+$/.test(k)) return true; try { return JSON.parse(atob(k.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon' } catch { return false } }
form('u-setup', async () => {
  const url = $('u-url').value.trim().replace(/\/+$/, ''), key = $('u-key').value.trim()
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)) bad('عنوان المشروع غير صحيح. مثاله: https://abcdefghijklmnopqrst.supabase.co')
  if (!publicKey(key)) bad('هذا ليس المفتاح العام. انسخ Publishable key، ولا تستخدم Secret key لأنه يفتح كل بيانات مشروعك.')
  status('جارٍ الفحص…'); const L = await rpc({ url, key }, 'anjez_list')
  if (!confirm('تشغيل قائمة المستخدمين؟ سيسأل التطبيق كل مستخدم عن اسمه مرة واحدة، ويمكنه المتابعة بلا اسم أو رفض الإرسال.')) { status(''); return }
  await publish(f => { f.users = { url, key } }, 'Turn on names'); people = L; drawUsers(); $('u-setup').reset(); status('يعمل الآن. ' + SOON)
})
$('u-stop').onclick = () => { if (feed.paid?.on) { status('أوقف الاشتراك من تبويب «الاشتراك» أولًا، لأن التفعيل يعتمد على هذه القائمة.', true); return } if (confirm('إيقاف قائمة المستخدمين؟ المسجلون يبقون محفوظين في مشروعك.')) busy(async () => { await publish(f => { f.users = null }, 'Turn off names'); people = null; status('توقف التسجيل.') }) }

// ---------- الاشتراك ----------
const CATS = { pdf: 'ملفات PDF', docs: 'مستندات وتحويل', image: 'الصور', media: 'الفيديو والصوت', make: 'خطابات وعقود وفواتير', calc: 'حاسبات ومحوّلات', text: 'النصوص', live: 'أدوات تفاعلية' }
$('d-cats').append(...Object.entries(CATS).map(([k, l]) => { const a = el('label', ''), i = document.createElement('input'); i.type = 'checkbox'; i.value = k; a.className = 'check'; a.append(i, el('span', l)); return a }))
const catBoxes = () => [...$('d-cats').querySelectorAll('input')]
function drawPaid() {
  const p = feed.paid; $('d-now').textContent = p?.on ? `الاشتراك يعمل منذ ${when(p.at)}.` : 'التطبيق مجاني بالكامل الآن. لا يتغير شيء عند المستخدمين حتى تشغّل الاشتراك.'
  $('d-on').checked = !!p?.on; $('d-price').value = p?.price || ''; $('d-info').value = p?.info || ''; $('d-link').value = p?.link || ''; $('d-free').value = p?.free ?? 14
  catBoxes().forEach(b => { b.checked = !p?.cats?.length || p.cats.includes(b.value) })
}
form('p-paid', async () => {
  const on = $('d-on').checked, was = feed.paid?.on, price = $('d-price').value.trim(), info = $('d-info').value.trim(), link = $('d-link').value.trim(), free = +$('d-free').value, picked = catBoxes().filter(b => b.checked).map(b => b.value), cats = picked.length === Object.keys(CATS).length ? [] : picked
  if (on) {
    if (!feed.users) bad('شغّل قائمة المستخدمين من تبويب «المستخدمون» أولًا. من دونها لا يمكنك تفعيل اشتراك أحد.')
    if (!price) bad('اكتب السعر.'); if (!info && !link) bad('اكتب طريقة الدفع أو رابط التواصل، حتى يعرف المستخدم كيف يشترك.'); if (!picked.length) bad('اختر قسمًا مدفوعًا واحدًا على الأقل.')
  }
  if (!was && on && !confirm(`تشغيل الاشتراك؟ بعد ${free} يومًا تُقفل ${cats.length ? 'الأقسام المحددة' : 'كل الأدوات'} عند من ليس مشتركًا.`)) return
  if (was && !on && !confirm('إيقاف الاشتراك وجعل التطبيق مجانيًا للجميع؟')) return
  status('جارٍ الحفظ…'); await publish(f => { f.paid = { on, at: on && was ? f.paid.at : Date.now(), price, info, ...(link && { link }), free, cats } }, 'Subscription settings'); drawPaid(); status(on ? 'حُفظت إعدادات الاشتراك. ' + SOON : 'حُفظ. التطبيق مجاني للجميع.')
})

// أول ملف داخل zip هو update.json بلا ضغط، فيُقرأ مباشرة
function readMeta(buf) {
  const d = new DataView(buf), no = 'هذا ليس ملف تحديث لأنجز. اختر ملف update من مجلد release.'
  try { if (d.getUint32(0, true) !== 0x04034b50 || d.getUint16(8, true)) bad(no); const n = d.getUint16(26, true), at = 30 + n + d.getUint16(28, true); if (dec.decode(buf.slice(30, 30 + n)) !== 'update.json') bad(no); const m = JSON.parse(dec.decode(buf.slice(at, at + d.getUint32(18, true)))); if (m.app !== APP || !Number.isInteger(m.base)) bad(no); return m } catch { bad(no) }
}
$('w-file').onchange = () => busy(async () => { const f = $('w-file').files[0], i = $('w-info'); i.hidden = true; status(''); if (!f) return; const m = readMeta(await f.arrayBuffer()); i.textContent = `التحديث ${m.name}، حجمه ${Math.max(1, Math.round(f.size / 1024))} كيلوبايت، يصل إلى من عنده الإصدار ${m.baseName}.`; i.hidden = false })
form('p-web', async () => {
  const buf = await $('w-file').files[0].arrayBuffer(), m = readMeta(buf); if (buf.byteLength > 40 * 1048576) bad('الملف أكبر من 40 ميجابايت.')
  if (!confirm(`نشر التحديث ${m.name} لكل من عنده الإصدار ${m.baseName}؟`)) return
  status('جارٍ رفع الملف…'); const sha256 = await hex(buf), v = Math.max(Date.now(), ...feed.web.map(w => w.v + 1)), file = `u-${v}.zip`
  await api('/contents/app/' + file, 'PUT', { message: 'Update ' + m.name, content: b64(buf) }); status('جارٍ النشر…')
  await publish(f => { f.web = [...f.web.filter(w => w.base !== m.base), { v, name: m.name, base: m.base, baseName: m.baseName, file, sha256 }] }, 'Publish update ' + m.name)
  $('p-web').reset(); $('w-info').hidden = true; status('نُشر التحديث. ' + SOON)
})
form('p-apk', async () => {
  const name = $('a-name').value.trim(), [a, b, c] = name.split('.').map(Number)
  status('جارٍ التأكد من الإصدار…'); const r = await api('/releases/latest'); if (!r || r.tag_name !== 'v' + name) bad(`آخر إصدار على GitHub هو ${r?.tag_name || 'غير موجود'} وليس v${name}. انشر الملف هناك أولًا.`)
  if (!r.assets.some(x => x.name === 'Anjez.apk')) bad('الإصدار على GitHub لا يحتوي على ملف باسم Anjez.apk.')
  if (!confirm(`تنبيه كل المستخدمين بالإصدار ${name}؟`)) { status(''); return }
  await publish(f => { f.native = { id: Date.now(), code: a * 10000 + b * 100 + c, name, notes: $('a-notes').value.trim() } }, 'Release notice ' + name); $('p-apk').reset(); status('أُرسل التنبيه. ' + SOON)
})
show(localStorage.getItem(VAULT) ? 'login' : 'setup')
