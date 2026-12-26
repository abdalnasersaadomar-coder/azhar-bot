// ================= بوت الإرسال v15.0 — متعدد الحسابات =================
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, delay } from '@whiskeysockets/baileys';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import cron from 'node-cron';

// ================= الإعدادات =================
const DEFAULT_CONFIG = {
  limitPerDay: 25,
  testLimit: 5,
  delayMinSec: 60,
  delayMaxSec: 120,
  checkOnWhatsApp: true,
  maxConsecutiveErrors: 3,
  numbersFile: 'numbers.txt',
  messageFile: 'message.txt',
  maxRetries: 3
};

const DEFAULT_MESSAGE =
  '📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\n' +
  'السلام عليكم ورحمة الله وبركاته 🌹\n\n' +
  'ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري:\n' +
  '🎓 جروب تانية ثانوي أزهر\n\n' +
  '🔗 رابط الانضمام:\n' +
  'https://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg\n\n' +
  '(لو لا ترغب في استلام رسائل أخرى، أرسل: إيقاف)';

const OPT_OUT_WORDS = ['إيقاف', 'ايقاف', 'إلغاء', 'الغاء', 'وقف', 'stop', 'unsubscribe'];

const CONFIG_FILE = 'config.json';
const ACCOUNTS_FILE = 'accounts.json';
const STATE_FILE = 'state.json';
const LOCK_FILE = 'bot.lock';
const LOG_FILE = 'bot.log';
const REPORT_FILE = 'report.txt';
const BACKUP_DIR = 'backups';

// ================= أدوات مساعدة =================
const C = { r: '\x1b[0m', b: '\x1b[1m', c: '\x1b[36m', g: '\x1b[32m', y: '\x1b[33m', red: '\x1b[31m', gray: '\x1b[90m' };
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const todayStr = () => new Date().toISOString().slice(0, 10);
const progressBar = (current, total, width = 16) => {
  const ratio = total > 0 ? Math.min(1, current / total) : 0;
  const filled = Math.round(ratio * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)} ${Math.round(ratio * 100)}%`;
};
const readJson = (file, fallback) => {
  try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; }
  catch { return fallback; }
};
const writeAtomic = (file, content) => {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
};

const CONFIG = { ...DEFAULT_CONFIG, ...readJson(CONFIG_FILE, {}) };

const getMessageText = () => {
  // تنويع الرسائل: message1.txt, message2.txt ... اختيار عشوائي
  const files = fs.readdirSync('.').filter(f => /^message\d*\.txt$/.test(f) && fs.statSync(f).size > 0);
  if (files.length) {
    const f = files[rand(0, files.length - 1)];
    const t = fs.readFileSync(f, 'utf8').trim();
    if (t) { log(`📨 الرسالة المستخدمة: ${f}`); return t; }
  }
  if (fs.existsSync(CONFIG.messageFile)) {
    const t = fs.readFileSync(CONFIG.messageFile, 'utf8').trim();
    if (t) return t;
  }
  return readJson(CONFIG_FILE, {}).messageText || DEFAULT_MESSAGE;
};

const saveConfig = (patch) => {
  const next = { ...DEFAULT_CONFIG, ...readJson(CONFIG_FILE, {}), ...patch };
  writeAtomic(CONFIG_FILE, JSON.stringify(next, null, 2) + '\n');
  Object.assign(CONFIG, next);
};

const log = (msg, color = '') => {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(color ? `${color}${msg}${C.r}` : msg);
  try { fs.appendFileSync(LOG_FILE, `[${ts}] ${msg.replace(/\x1b\[[0-9;]*m/g, '')}\n`, 'utf8'); } catch {}
};

// ================= الحسابات المتعددة =================
const ACCOUNTS = readJson(ACCOUNTS_FILE, null) || [
  { id: 'acc1', name: 'حساب 1', phone: '201032655643', limitPerDay: CONFIG.limitPerDay }
];
const authDirOf = (acc) => path.join('auth', acc.id);
const accLimit = (acc) => Number(acc.limitPerDay) || CONFIG.limitPerDay;

const isRegistered = (acc) => {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(authDirOf(acc), 'creds.json'), 'utf8'));
    return Boolean(c.registered || c.me?.id);
  } catch { return false; }
};

// ================= الحالة =================
const loadState = () => {
  const s = readJson(STATE_FILE, { date: todayStr(), sentToday: 0, targets: {}, doNotContact: [] });
  if (s.date !== todayStr()) { s.date = todayStr(); s.sentToday = 0; }
  s.targets ||= {};
  s.doNotContact = Array.isArray(s.doNotContact) ? s.doNotContact : [];
  s.sentToday = Number(s.sentToday) || 0;
  return s;
};
const saveState = (s) => writeAtomic(STATE_FILE, JSON.stringify(s, null, 2));

// ================= الأرقام =================
const cleanPhone = (raw) => {
  const d = String(raw || '').replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15 ? d : null;
};
const ensureNumbersFile = () => { if (!fs.existsSync(CONFIG.numbersFile)) fs.writeFileSync(CONFIG.numbersFile, '', 'utf8'); };
const loadNumbers = () => {
  ensureNumbersFile();
  return [...new Set(
    fs.readFileSync(CONFIG.numbersFile, 'utf8').split(/\r?\n/).map(cleanPhone).filter(Boolean)
  )];
};
const addNumbers = (rawList) => {
  ensureNumbersFile();
  const existing = new Set(loadNumbers());
  const added = [], skipped = [], invalid = [];
  for (const item of rawList) {
    const cleaned = cleanPhone(item);
    if (!cleaned) { if (String(item || '').trim()) invalid.push(item); continue; }
    if (existing.has(cleaned)) { skipped.push(cleaned); continue; }
    existing.add(cleaned); added.push(cleaned);
  }
  if (added.length) {
    const prefix = fs.readFileSync(CONFIG.numbersFile, 'utf8').trim() ? '\n' : '';
    fs.appendFileSync(CONFIG.numbersFile, prefix + added.join('\n'), 'utf8');
  }
  log(`✅ تمت إضافة: ${added.length} | موجود مسبقًا: ${skipped.length} | غير صالح: ${invalid.length}`, C.g);
  if (added.length) console.log(`${C.gray}الأرقام المضافة: ${added.join(', ')}${C.r}`);
};

// ================= القفل =================
const acquireLock = () => {
  if (fs.existsSync(LOCK_FILE)) {
    const pid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8'), 10);
    if (!Number.isNaN(pid) && pid !== process.pid) {
      try { process.kill(pid, 0); console.error(`${C.red}🛑 البوت شغال بالفعل (PID: ${pid})${C.r}`); process.exit(1); } catch {}
    }
  }
  fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
};
const releaseLock = () => { try { fs.unlinkSync(LOCK_FILE); } catch {} };

// ================= التقارير والنسخ الاحتياطي =================
const printReport = () => {
  const s = loadState();
  const nums = loadNumbers();
  const sent = Object.values(s.targets).filter(x => x.status === 'sent').length;
  const failed = Object.values(s.targets).filter(x => x.status === 'failed').length;
  const pending = nums.filter(n => !s.targets[n] && !s.doNotContact.includes(n)).length;
  const perAcc = ACCOUNTS.map(a => {
    const by = Object.values(s.targets).filter(x => x.status === 'sent' && x.by === a.id).length;
    const linked = isRegistered(a) ? 'مربوط ✅' : 'غير مربوط ❌';
    return `   • ${a.name} (+${a.phone}): ${by} مرسَل | ${linked} | ليمت ${accLimit(a)}/يوم`;
  }).join('\n');
  const txt = [
    `📊 تقرير بوت الإرسال v15.0 متعدد الحسابات (${todayStr()})`,
    perAcc,
    `• إجمالي الأرقام: ${nums.length}`,
    `• مرسَل اليوم: ${s.sentToday}/${ACCOUNTS.reduce((t, a) => t + accLimit(a), 0)}`,
    `• إجمالي المرسَل: ${sent} | الفاشل: ${failed} | المتبقي: ${pending}`,
    `• قائمة الإيقاف (opt-out): ${s.doNotContact.length}`
  ].join('\n');
  console.log(`${C.c}${txt}${C.r}`);
  fs.writeFileSync(REPORT_FILE, txt + '\n', 'utf8');
};

const createBackup = () => {
  const dir = path.join(BACKUP_DIR, new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
  fs.mkdirSync(dir, { recursive: true });
  let count = 0;
  for (const f of [STATE_FILE, CONFIG_FILE, ACCOUNTS_FILE, CONFIG.numbersFile, CONFIG.messageFile]) {
    if (fs.existsSync(f)) { fs.copyFileSync(f, path.join(dir, path.basename(f))); count++; }
  }
  log(`💾 تم حفظ نسخة احتياطية (${count} ملفات) في: ${dir}`, C.c);
};

// ================= الاتصال (كل حساب جلسة مستقلة) =================
let isStopping = false;

function createSocket(acc, mode = 'run') {
  const AUTH_DIR = authDirOf(acc);
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  return new Promise(async (resolve, reject) => {
    let done = false;
    let restarts = 0;
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();
    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['Termux', 'Chrome', '126.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const m of messages) {
        if (!m.message || m.key.fromMe) continue;
        const jid = m.key.remoteJid || '';
        if (!jid.endsWith('@s.whatsapp.net')) continue;
        const text = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim();
        const lower = text.toLowerCase();
        if (OPT_OUT_WORDS.some(w => lower === w.toLowerCase())) {
          const phone = jid.split('@')[0];
          const s = loadState();
          if (!s.doNotContact.includes(phone)) {
            s.doNotContact.push(phone); saveState(s);
            log(`🔕 [${acc.name}] تمت إضافة ${phone} إلى قائمة إيقاف الإرسال.`, C.y);
          }
        }
      }
    });

    if (mode === 'pair' && !isRegistered(acc)) {
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(acc.phone);
          const fmt = code?.match(/.{1,4}/g)?.join('-') || code;
          console.log(`\n${C.g}${C.b}══════════════════════════════════════════${C.r}`);
          console.log(`${C.c}${C.b}🔑 [${acc.name}] كود الربط (+${acc.phone}): ${C.y}${fmt}${C.r}`);
          console.log(`${C.g}📲 واتساب ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف${C.r}`);
          console.log(`${C.g}${C.b}══════════════════════════════════════════${C.r}\n`);
        } catch (e) { log(`❌ [${acc.name}] فشل طلب الكود: ${e.message}`, C.red); }
      }, 3000);
    }

    sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (connection === 'open') {
        log(`✅ [${acc.name}] متصل بنجاح (+${acc.phone})`, C.g);
        if (!done) { done = true; resolve(sock); }
      }
      if (connection === 'close') {
        if (isStopping) return;
        if (code === DisconnectReason.loggedOut || code === 401) {
          log(`❌ [${acc.name}] تم تسجيل الخروج (401). نفّذ: node index.js reset ${acc.id}`, C.red);
          if (!done) { done = true; reject(new Error('loggedOut')); }
          return;
        }
        if ((code === 515 || code === DisconnectReason.restartRequired) && restarts < 3) {
          restarts++;
          log(`♻️ [${acc.name}] إعادة تشغيل بعد الربط (515)...`, C.y);
          try {
            const nextSock = await createSocket(acc, 'run');
            if (!done) { done = true; resolve(nextSock); }
          } catch (e) { if (!done) { done = true; reject(e); } }
          return;
        }
        if (!done) { done = true; reject(new Error(`closed (${code || 'unknown'})`)); }
      }
    });
  });
}

// ================= حلقة الإرسال متعددة الحسابات =================
async function runSender(isTest = false) {
  const ready = ACCOUNTS.filter(a => isRegistered(a));
  if (!ready.length) {
    console.error(`${C.red}❌ لا يوجد حساب مربوط! اربط واحدًا على الأقل: node index.js pair acc1${C.r}`);
    process.exit(1);
  }
  acquireLock();
  process.on('SIGINT', () => { isStopping = true; releaseLock(); log('تم إيقاف البوت بأمان.', C.y); process.exit(0); });

  const numbers = loadNumbers();
  const state = loadState();
  const queue = numbers.filter(n => {
    if (state.doNotContact.includes(n)) return false;
    const t = state.targets[n];
    if (!t) return true;
    if (t.status === 'sent') return false;
    // الفاشل يُعاد تجربته حتى maxRetries
    return (t.retries || 0) < CONFIG.maxRetries;
  });

  const totalLimit = ready.reduce((s, a) => s + accLimit(a), 0) - state.sentToday;
  const maxNow = isTest
    ? Math.min(CONFIG.testLimit, queue.length)
    : Math.min(Math.max(totalLimit, 0), queue.length);

  if (!numbers.length) { releaseLock(); return log(`⚠️ ملف ${CONFIG.numbersFile} فارغ. أضف أرقامًا: node index.js add 2010XXXXXXXX`, C.y); }
  if (maxNow <= 0) { releaseLock(); return log('ℹ️ لا توجد أرقام متاحة أو وصلت الحدود اليومية لكل الحسابات.', C.y); }

  // فتح جلسات كل الحسابات بالتوازي
  const socks = {};
  await Promise.all(ready.map(async acc => {
    try { socks[acc.id] = await createSocket(acc, 'run'); }
    catch (e) { log(`❌ [${acc.name}] فشل الاتصال: ${e.message}`, C.red); }
  }));
  const active = ready.filter(a => socks[a.id]);
  if (!active.length) { releaseLock(); return log('❌ لا يوجد حساب متصل.', C.red); }

  const messageText = getMessageText();
  let sent = 0, failedCount = 0, consecutiveErrors = 0, ai = 0;

  log(`🚀 بدء الإرسال (${isTest ? 'اختبار' : 'يومي'}) بـ ${active.length} حساب — المجدول: ${maxNow}`, C.c);

  for (const num of queue.slice(0, maxNow)) {
    if (isStopping) break;
    if (!active.length) { log('🛑 كل الحسابات توقفت.', C.red); break; }

    // توزيع Round-Robin مع احترام ليمت كل حساب
    let acc = null;
    for (let tries = 0; tries < active.length; tries++) {
      const candidate = active[ai % active.length]; ai++;
      const usedBy = Object.values(state.targets).filter(x => x.status === 'sent' && x.by === candidate.id && x.at?.startsWith(todayStr())).length;
      if (usedBy < accLimit(candidate)) { acc = candidate; break; }
    }
    if (!acc) { log('⚠️ كل الحسابات بلغت ليمتها اليومي.', C.y); break; }

    const sock = socks[acc.id];
    try {
      let jid = `${num}@s.whatsapp.net`;
      if (CONFIG.checkOnWhatsApp) {
        const res = await sock.onWhatsApp(num);
        if (!res?.[0]?.exists) {
          state.targets[num] = { status: 'failed', reason: 'not-on-whatsapp', at: new Date().toISOString() };
          saveState(state);
          log(`⏭️ [${num}] غير مسجل على واتساب`, C.gray);
          continue;
        }
        jid = res[0].jid || jid;
      }
      await sock.sendMessage(jid, { text: messageText });
      state.targets[num] = { status: 'sent', by: acc.id, at: new Date().toISOString() };
      state.sentToday += 1; sent++; consecutiveErrors = 0; saveState(state);
      log(`✅ [${progressBar(sent, maxNow)}] (${sent}/${maxNow}) → ${num} بواسطة ${acc.name} | اليوم: ${state.sentToday}`, C.g);
    } catch (err) {
      consecutiveErrors++; failedCount++;
      const prev = state.targets[num] || {};
      state.targets[num] = {
        status: 'failed', reason: err.message,
        retries: (prev.retries || 0) + 1,
        at: new Date().toISOString()
      };
      saveState(state);
      log(`❌ [${acc.name}] فشل مع ${num}: ${err.message} (محاولة ${state.targets[num].retries}/${CONFIG.maxRetries})`, C.red);

      // استبعاد الحساب المنقطع والاستمرار بالباقي
      if (/loggedOut|closed|connection/i.test(err.message) && active.length > 1) {
        const idx = active.indexOf(acc);
        if (idx > -1) { active.splice(idx, 1); log(`⚠️ استبعاد ${acc.name} — الإرسال يكمل بـ ${active.length} حساب`, C.y); }
      }
      if (consecutiveErrors >= CONFIG.maxConsecutiveErrors) { log('🛑 توقف بعد أخطاء متتالية.', C.red); break; }
    }

    if (sent + failedCount < maxNow && !isStopping) {
      // استراحة طويلة كل 10 رسائل ناجحة (تقليل الحظر)
      if (sent > 0 && sent % 10 === 0) {
        const longWait = rand(180, 300);
        log(`☕ استراحة ${longWait} ثانية...`, C.y);
        await delay(longWait * 1000);
      } else {
        const wait = rand(CONFIG.delayMinSec, CONFIG.delayMaxSec);
        log(`⏳ انتظار ${wait} ثانية...`, C.gray);
        await delay(wait * 1000);
      }
    }
  }

  // تقرير ذاتي يُرسل لأول حساب
  try {
    const txt = `📊 تقرير الإرسال (${todayStr()})\n✅ نجح: ${sent}\n❌ فشل: ${failedCount}\n📌 اليوم: ${state.sentToday}`;
    await socks[ready[0].id]?.sendMessage(`${ready[0].phone}@s.whatsapp.net`, { text: txt });
  } catch {}

  isStopping = true; releaseLock();
  log(`🏁 انتهى التشغيل — أُرسل: ${sent} | فشل: ${failedCount} | عبر ${active.length} حساب`, C.c);
  process.exit(0);
}

// ================= القائمة التفاعلية =================
function ask(rl, q) { return new Promise(res => rl.question(q, res)); }

async function openPanel() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  while (true) {
    const s = loadState(), n = loadNumbers();
    const ready = ACCOUNTS.filter(a => isRegistered(a)).length;
    console.log(`\n${C.c}${C.b}═══ بوت الإرسال v15.0 متعدد الحسابات ═══${C.r}`);
    console.log(`${C.gray}حسابات مربوطة: ${ready}/${ACCOUNTS.length} | الأرقام: ${n.length} | اليوم: ${s.sentToday} | الفاصل: ${CONFIG.delayMinSec}-${CONFIG.delayMaxSec}ث${C.r}`);
    console.log('1) ربط حساب جديد (pair)');
    console.log('2) تشغيل الإرسال (كل الحسابات معًا)');
    console.log(`3) إرسال تجريبي (${CONFIG.testLimit} رسائل)`);
    console.log('4) إضافة رقم أو عدة أرقام');
    console.log('5) عرض التقرير وحفظ report.txt');
    console.log('6) تعديل الحد اليومي لكل الحسابات');
    console.log('7) تعديل الفاصل الزمني (ثوانٍ)');
    console.log('8) حفظ نسخة احتياطية');
    console.log('9) مسح الأرقام الفاشلة لإعادة المحاولة');
    console.log('10) تعديل نص الرسالة (message.txt)');
    console.log('11) تصفير عداد اليوم فقط');
    console.log('12) مسح جلسة حساب وإعادة الربط');
    console.log('13) إضافة حساب جديد إلى accounts.json');
    console.log('0) خروج');

    const ch = (await ask(rl, '\nاختر رقم: ')).trim();
    if (ch === '0') { rl.close(); process.exit(0); }
    if (ch === '1') {
      const id = (await ask(rl, `معرف الحساب (${ACCOUNTS.map(a => a.id).join('/')}): `)).trim() || ACCOUNTS[0].id;
      const acc = ACCOUNTS.find(a => a.id === id);
      if (!acc) { log('❌ معرف غير موجود في accounts.json', C.red); continue; }
      rl.close(); await createSocket(acc, 'pair'); return;
    }
    if (ch === '2') { rl.close(); await runSender(false); return; }
    if (ch === '3') { rl.close(); await runSender(true); return; }
    if (ch === '4') { const raw = await ask(rl, 'أدخل الأرقام مفصولة بمسافة أو فاصلة: '); addNumbers(raw.split(/[\s,،]+/)); }
    if (ch === '5') printReport();
    if (ch === '6') {
      const v = parseInt(await ask(rl, 'الحد اليومي الجديد لكل حساب: '), 10);
      if (Number.isInteger(v) && v >= 1) {
        for (const a of ACCOUNTS) a.limitPerDay = v;
        writeAtomic(ACCOUNTS_FILE, JSON.stringify(ACCOUNTS, null, 2));
        saveConfig({ limitPerDay: v });
        log(`✅ تم تحديث الحد اليومي إلى ${v} لكل حساب`, C.g);
      } else log('❌ أدخل رقمًا صحيحًا.', C.red);
    }
    if (ch === '7') {
      const mn = parseInt(await ask(rl, 'أقل انتظار بالثواني: '), 10);
      const mx = parseInt(await ask(rl, 'أقصى انتظار بالثواني: '), 10);
      if (mn >= 5 && mx >= mn) { saveConfig({ delayMinSec: mn, delayMaxSec: mx }); log(`✅ الفاصل: ${mn}-${mx}ث`, C.g); }
      else log('❌ قيم غير صالحة (أقل انتظار 5 ثوانٍ).', C.red);
    }
    if (ch === '8') createBackup();
    if (ch === '9') {
      const st = loadState();
      for (const [k, v] of Object.entries(st.targets)) if (v.status === 'failed') delete st.targets[k];
      saveState(st); log('🧹 تم مسح الأرقام الفاشلة.', C.c);
    }
    if (ch === '10') {
      const msg = await ask(rl, 'اكتب نص الرسالة الجديدة (استخدم \\n لسطر جديد): ');
      if (msg.trim()) { fs.writeFileSync(CONFIG.messageFile, msg.replace(/\\n/g, '\n'), 'utf8'); log('✅ تم حفظ النص في message.txt', C.g); }
    }
    if (ch === '11') { const st = loadState(); st.sentToday = 0; st.date = todayStr(); saveState(st); log('🔄 تم تصفير عداد اليوم.', C.y); }
    if (ch === '12') {
      const id = (await ask(rl, `معرف الحساب (${ACCOUNTS.map(a => a.id).join('/')}): `)).trim();
      const acc = ACCOUNTS.find(a => a.id === id);
      if (acc) { fs.rmSync(authDirOf(acc), { recursive: true, force: true }); log(`🗑️ تم مسح جلسة ${acc.name}. اربط من جديد.`, C.y); }
      else log('❌ معرف غير موجود.', C.red);
    }
    if (ch === '13') {
      const id = (await ask(rl, 'معرف الحساب الجديد (مثال: acc4): ')).trim();
      const phone = (await ask(rl, 'الرقم بدون + (مثال: 2010XXXXXXXX): ')).trim();
      const name = (await ask(rl, 'اسم الحساب: ')).trim() || id;
      if (cleanPhone(phone) && id && !ACCOUNTS.find(a => a.id === id)) {
        ACCOUNTS.push({ id, name, phone: cleanPhone(phone), limitPerDay: CONFIG.limitPerDay });
        writeAtomic(ACCOUNTS_FILE, JSON.stringify(ACCOUNTS, null, 2));
        log(`✅ تمت إضافة ${name} — اربطه بـ: node index.js pair ${id}`, C.g);
      } else log('❌ بيانات غير صالحة أو المعرف موجود.', C.red);
    }
  }
}

// ================= أوامر CLI =================
const [, , cmd = 'panel', ...args] = process.argv;
(async () => {
  switch (cmd.toLowerCase()) {
    case 'pair': {
      const acc = ACCOUNTS.find(a => a.id === args[0]) || ACCOUNTS[0];
      await createSocket(acc, 'pair');
      break;
    }
    case 'run': await runSender(false); break;
    case 'test': await runSender(true); break;
    case 'add': addNumbers(args.join(' ').split(/[\s,،]+/)); break;
    case 'report': printReport(); break;
    case 'backup': createBackup(); break;
    case 'limit': {
      const v = parseInt(args[0], 10);
      if (Number.isInteger(v) && v >= 1) { for (const a of ACCOUNTS) a.limitPerDay = v; writeAtomic(ACCOUNTS_FILE, JSON.stringify(ACCOUNTS, null, 2)); saveConfig({ limitPerDay: v }); log(`✅ الحد اليومي: ${v} لكل حساب`, C.g); }
      else console.error(`${C.red}❌ مثال: node index.js limit 50${C.r}`);
      break;
    }
    case 'delay': {
      const mn = parseInt(args[0], 10), mx = parseInt(args[1], 10);
      if (mn >= 5 && mx >= mn) { saveConfig({ delayMinSec: mn, delayMaxSec: mx }); log(`✅ الفاصل: ${mn}-${mx}ث`, C.g); }
      else console.error(`${C.red}❌ مثال: node index.js delay 60 120${C.r}`);
      break;
    }
    case 'reset-today': { const s = loadState(); s.sentToday = 0; s.date = todayStr(); saveState(s); log('🔄 تم تصفير عداد اليوم.', C.y); break; }
    case 'optout': {
      const p = cleanPhone(args[0]);
      if (!p) break;
      const s = loadState();
      if (!s.doNotContact.includes(p)) { s.doNotContact.push(p); saveState(s); }
      log(`🔕 تم إيقاف الإرسال للرقم ${p}`, C.y);
      break;
    }
    case 'clear-failed': {
      const s = loadState();
      for (const [k, v] of Object.entries(s.targets)) if (v.status === 'failed') delete s.targets[k];
      saveState(s); log('🧹 تم مسح الأرقام الفاشلة.', C.c);
      break;
    }
    case 'reset': {
      const acc = ACCOUNTS.find(a => a.id === args[0]) || ACCOUNTS[0];
      fs.rmSync(authDirOf(acc), { recursive: true, force: true });
      log(`🗑️ تم مسح جلسة ${acc.name}. اربط من جديد: node index.js pair ${acc.id}`, C.y);
      break;
    }
    case 'schedule': {
      const expr = args[0] || '0 18 * * *';
      if (!cron.validate(expr)) { console.error(`${C.red}❌ تعبير cron غير صالح. مثال: node index.js schedule "0 18 * * *"${C.r}`); break; }
      log(`⏰ المجدول شغال: ${expr} — سيبدأ الإرسال تلقائيًا (CTRL+C للإيقاف)`, C.c);
      cron.schedule(expr, () => { if (!fs.existsSync(LOCK_FILE)) runSender(false).catch(e => log(`❌ ${e.message}`, C.red)); });
      break;
    }
    case 'panel':
    default: await openPanel();
  }
})();
