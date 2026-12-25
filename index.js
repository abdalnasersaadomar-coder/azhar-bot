import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    delay
} from '@whiskeysockets/baileys';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import readline from 'readline';

// ================= الإعدادات الأساسية =================
const ACCOUNT = {
    id: 'acc1',
    name: 'بوت الإرسال',
    phone: '201032655643' // رقم الحساب المرسِل (بدون +)
};

const DEFAULT_CONFIG = {
    limitPerDay: 25,
    testLimit: 5,
    delayMinSec: 60,
    delayMaxSec: 120,
    checkOnWhatsApp: true,
    maxConsecutiveErrors: 3,
    numbersFile: 'numbers.txt',
    messageFile: 'message.txt'
};

const DEFAULT_MESSAGE =
    '📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\n' +
    'السلام عليكم ورحمة الله وبركاته 🌹\n\n' +
    'ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري:\n' +
    '🎓 جروب تانية ثانوي أزهر\n\n' +
    '🔗 رابط الانضمام:\n' +
    'https://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n' +
    '(لو لا ترغب في استلام رسائل أخرى، أرسل: إيقاف)';

const OPT_OUT_WORDS = ['إيقاف', 'ايقاف', 'إلغاء', 'الغاء', 'وقف', 'stop', 'unsubscribe'];
const CONFIG_FILE = 'config.json';
const AUTH_DIR = path.join('auth', ACCOUNT.id);
const STATE_FILE = 'state.json';
const LOCK_FILE = 'bot.lock';
const LOG_FILE = 'bot.log';
const REPORT_FILE = 'report.txt';
const BACKUP_DIR = 'backups';

// ================= ألوان Termux =================
const C = {
    r: '\x1b[0m', b: '\x1b[1m', c: '\x1b[36m',
    g: '\x1b[32m', y: '\x1b[33m', red: '\x1b[31m', gray: '\x1b[90m'
};

// ================= أدوات مساعدة =================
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

const loadState = () => {
    const s = readJson(STATE_FILE, { date: todayStr(), sentToday: 0, targets: {}, doNotContact: [] });
    if (s.date !== todayStr()) { s.date = todayStr(); s.sentToday = 0; }
    s.targets ||= {};
    s.doNotContact = Array.isArray(s.doNotContact) ? s.doNotContact : [];
    s.sentToday = Number(s.sentToday) || 0;
    return s;
};
const saveState = (s) => writeAtomic(STATE_FILE, JSON.stringify(s, null, 2));

const cleanPhone = (raw) => {
    const d = String(raw || '').replace(/\D/g, '');
    return d.length >= 10 && d.length <= 15 ? d : null;
};

const ensureNumbersFile = () => {
    if (!fs.existsSync(CONFIG.numbersFile)) fs.writeFileSync(CONFIG.numbersFile, '', 'utf8');
};

const loadNumbers = () => {
    ensureNumbersFile();
    return [...new Set(
        fs.readFileSync(CONFIG.numbersFile, 'utf8')
            .split(/\r?\n/)
            .map(cleanPhone)
            .filter(Boolean)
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
        existing.add(cleaned);
        added.push(cleaned);
    }

    if (added.length) {
        const prefix = fs.readFileSync(CONFIG.numbersFile, 'utf8').trim() ? '\n' : '';
        fs.appendFileSync(CONFIG.numbersFile, prefix + added.join('\n'), 'utf8');
    }
    log(`✅ تمت إضافة: ${added.length} | موجود مسبقًا: ${skipped.length} | غير صالح: ${invalid.length}`, C.g);
    if (added.length) console.log(`${C.gray}الأرقام المضافة: ${added.join(', ')}${C.r}`);
};

const isRegistered = () => {
    const p = path.join(AUTH_DIR, 'creds.json');
    if (!fs.existsSync(p)) return false;
    try { const c = JSON.parse(fs.readFileSync(p, 'utf8')); return Boolean(c.registered || c.me?.id); }
    catch { return false; }
};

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
    const txt = [
        `📊 تقرير بوت الإرسال v14.0 (${todayStr()})`,
        `• الحساب: +${ACCOUNT.phone} (${isRegistered() ? 'مربوط ✅' : 'غير مربوط ❌'})`,
        `• إجمالي الأرقام: ${nums.length}`,
        `• مرسَل اليوم: ${s.sentToday}/${CONFIG.limitPerDay}`,
        `• حد الاختبار: ${CONFIG.testLimit} | الفاصل: ${CONFIG.delayMinSec}-${CONFIG.delayMaxSec}ث`,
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
    for (const f of [STATE_FILE, CONFIG_FILE, CONFIG.numbersFile, CONFIG.messageFile]) {
        if (fs.existsSync(f)) { fs.copyFileSync(f, path.join(dir, path.basename(f))); count++; }
    }
    log(`💾 تم حفظ نسخة احتياطية (${count} ملفات) في: ${dir}`, C.c);
};

// ================= الاتصال بالواتساب (كود الهاتف فقط) =================
let isStopping = false;

async function createSocket(mode = 'run') {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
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

    sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const m of messages) {
            if (!m.message || m.key.fromMe) continue;
            const jid = m.key.remoteJid || '';
            if (!jid.endsWith('@s.whatsapp.net')) continue;
            const text = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim().toLowerCase();
            if (OPT_OUT_WORDS.some(w => text === w.toLowerCase())) {
                const phone = jid.split('@')[0];
                const s = loadState();
                if (!s.doNotContact.includes(phone)) {
                    s.doNotContact.push(phone);
                    saveState(s);
                    log(`🔕 تمت إضافة ${phone} إلى قائمة إيقاف الإرسال.`, C.y);
                }
            }
        }
    });

    return new Promise((resolve, reject) => {
        let done = false;
        let restarts = 0;

        if (mode === 'pair' && !isRegistered()) {
            setTimeout(async () => {
                try {
                    const code = await sock.requestPairingCode(ACCOUNT.phone);
                    const fmt = code?.match(/.{1,4}/g)?.join('-') || code;
                    console.log(`\n${C.g}${C.b}══════════════════════════════════════════${C.r}`);
                    console.log(`${C.c}${C.b}🔑 كود الربط (+${ACCOUNT.phone}):  ${C.y}${fmt}${C.r}`);
                    console.log(`${C.g}📲 واتساب ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف${C.r}`);
                    console.log(`${C.g}${C.b}══════════════════════════════════════════${C.r}\n`);
                } catch (e) { log(`❌ فشل طلب الكود: ${e.message}`, C.red); }
            }, 3000);
        }

        sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
            const code = lastDisconnect?.error?.output?.statusCode;
            if (connection === 'open') {
                log(`✅ متصل بنجاح (+${ACCOUNT.phone})`, C.g);
                if (!done) { done = true; resolve(sock); }
            }
            if (connection === 'close') {
                if (isStopping) return;
                if (code === DisconnectReason.loggedOut || code === 401) {
                    log('❌ تم تسجيل الخروج (401). نفّذ: node index.js reset', C.red);
                    if (!done) { done = true; reject(new Error('loggedOut')); }
                    return;
                }
                if ((code === 515 || code === DisconnectReason.restartRequired) && restarts < 3) {
                    restarts++;
                    log('♻️ إعادة تشغيل سريعة بعد الربط (515)...', C.y);
                    const nextSock = await createSocket('run').catch(e => { if (!done) { done = true; reject(e); } return null; });
                    if (nextSock && !done) { done = true; resolve(nextSock); }
                    return;
                }
                if (!done) { done = true; reject(new Error(`closed (${code || 'unknown'})`)); }
            }
        });
    });
}

// ================= حلقة الإرسال =================
async function runSender(isTest = false) {
    if (!isRegistered()) {
        console.error(`${C.red}❌ الحساب غير مربوط! نفّذ أولًا: node index.js pair${C.r}`);
        process.exit(1);
    }
    acquireLock();
    process.on('SIGINT', () => { isStopping = true; releaseLock(); log('تم إيقاف البوت بأمان.', C.y); process.exit(0); });

    const numbers = loadNumbers();
    const state = loadState();
    const queue = numbers.filter(n => !state.targets[n] && !state.doNotContact.includes(n));
    const maxNow = isTest ? Math.min(CONFIG.testLimit, queue.length) : Math.min(CONFIG.limitPerDay - state.sentToday, queue.length);

    if (!numbers.length) { releaseLock(); return log('⚠️ ملف numbers.txt فارغ. أضف أرقامًا بـ: node index.js add 2010XXXXXXXX', C.y); }
    if (maxNow <= 0) { releaseLock(); return log(`ℹ️ لا توجد أرقام متاحة أو وصلت للحد اليومي (${state.sentToday}/${CONFIG.limitPerDay}).`, C.y); }

    const sock = await createSocket('run');
    const messageText = getMessageText();
    let sentThisRun = 0, errors = 0;

    log(`🚀 بدء الإرسال (${isTest ? 'اختبار' : 'يومي'}) — العدد المجدول: ${maxNow}`, C.c);

    for (const num of queue.slice(0, maxNow)) {
        if (isStopping) break;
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
            state.targets[num] = { status: 'sent', at: new Date().toISOString() };
            state.sentToday += 1;
            sentThisRun += 1;
            errors = 0;
            saveState(state);
            log(`✅ [${progressBar(sentThisRun, maxNow)}] (${sentThisRun}/${maxNow}) → ${num} | اليوم: ${state.sentToday}/${CONFIG.limitPerDay}`, C.g);
        } catch (err) {
            errors += 1;
            state.targets[num] = { status: 'failed', reason: err.message, at: new Date().toISOString() };
            saveState(state);
            log(`❌ فشل الإرسال إلى ${num}: ${err.message}`, C.red);
            if (errors >= CONFIG.maxConsecutiveErrors) {
                log(`🛑 توقف مؤقت بعد ${errors} أخطاء متتالية.`, C.red);
                break;
            }
        }
        if (sentThisRun < maxNow && !isStopping) {
            const wait = rand(CONFIG.delayMinSec, CONFIG.delayMaxSec);
            log(`⏳ انتظار ${wait} ثانية...`, C.gray);
            await delay(wait * 1000);
        }
    }

    isStopping = true;
    releaseLock();
    log(`🏁 انتهى التشغيل — أُرسل: ${sentThisRun}`, C.c);
    process.exit(0);
}

// ================= القائمة التفاعلية =================
function ask(rl, q) { return new Promise(res => rl.question(q, res)); }

async function openPanel() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    while (true) {
        const s = loadState(), n = loadNumbers();
        console.log(`\n${C.c}${C.b}═══ بوت الإرسال v14.0 (+${ACCOUNT.phone}) ═══${C.r}`);
        console.log(`${C.gray}الأرقام: ${n.length} | اليوم: ${s.sentToday}/${CONFIG.limitPerDay} | الفاصل: ${CONFIG.delayMinSec}-${CONFIG.delayMaxSec}ث${C.r}`);
        console.log('1) ربط الحساب بكود الهاتف (pair)');
        console.log('2) تشغيل الإرسال اليومي');
        console.log(`3) إرسال تجريبي (${CONFIG.testLimit} رسائل)`);
        console.log('4) إضافة رقم أو عدة أرقام مستلمين');
        console.log('5) عرض التقرير وحفظ report.txt');
        console.log('6) تعديل الحد اليومي (الليمت - أي رقم)');
        console.log('7) تعديل الفاصل الزمني (ثوانٍ)');
        console.log('8) حفظ نسخة احتياطية');
        console.log('9) مسح الأرقام الفاشلة لإعادة المحاولة');
        console.log('10) تعديل نص الرسالة (message.txt)');
        console.log('11) تصفير عداد اليوم فقط');
        console.log('12) مسح جلسة الربط وإعادة الربط');
        console.log('0) خروج');

        const ch = (await ask(rl, '\nاختر رقم: ')).trim();
        if (ch === '0') { rl.close(); process.exit(0); }
        if (ch === '1') { rl.close(); await createSocket('pair'); return; }
        if (ch === '2') { rl.close(); await runSender(false); return; }
        if (ch === '3') { rl.close(); await runSender(true); return; }
        if (ch === '4') {
            const raw = await ask(rl, 'أدخل الرقم أو الأرقام مفصولة بمسافة أو فاصلة: ');
            addNumbers(raw.split(/[\s,،]+/));
        }
        if (ch === '5') printReport();
        if (ch === '6') {
            const v = parseInt(await ask(rl, 'الحد اليومي الجديد (أي رقم >= 1): '), 10);
            if (Number.isInteger(v) && v >= 1) { saveConfig({ limitPerDay: v }); log(`✅ تم تحديث الحد اليومي إلى ${v}`, C.g); }
            else log('❌ أدخل رقمًا صحيحًا (1 أو أكثر).', C.red);
        }
        if (ch === '7') {
            const mn = parseInt(await ask(rl, 'أقل انتظار بالثواني: '), 10);
            const mx = parseInt(await ask(rl, 'أقصى انتظار بالثواني: '), 10);
            if (mn >= 5 && mx >= mn) { saveConfig({ delayMinSec: mn, delayMaxSec: mx }); log(`✅ تم تحديث الفاصل إلى ${mn}-${mx}ث`, C.g); }
            else log('❌ قيم غير صالحة (أقل انتظار 5 ثوانٍ).', C.red);
        }
        if (ch === '8') createBackup();
        if (ch === '9') {
            const st = loadState();
            for (const [k, v] of Object.entries(st.targets)) if (v.status === 'failed') delete st.targets[k];
            saveState(st);
            log('🧹 تم مسح الأرقام الفاشلة.', C.c);
        }
        if (ch === '10') {
            const msg = await ask(rl, 'اكتب نص الرسالة الجديدة (استخدم \\n لسطر جديد): ');
            if (msg.trim()) {
                fs.writeFileSync(CONFIG.messageFile, msg.replace(/\\n/g, '\n'), 'utf8');
                log('✅ تم حفظ نص الرسالة في message.txt', C.g);
            }
        }
        if (ch === '11') {
            const st = loadState();
            st.sentToday = 0;
            st.date = todayStr();
            saveState(st);
            log('🔄 تم تصفير عداد اليوم فقط.', C.y);
        }
        if (ch === '12') {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
            log('🗑️ تم مسح الجلسة القديمة.', C.y);
        }
    }
}

// ================= أوامر CLI =================
const [, , cmd = 'panel', ...args] = process.argv;

(async () => {
    switch (cmd.toLowerCase()) {
        case 'pair': await createSocket('pair'); break;
        case 'run': await runSender(false); break;
        case 'test': await runSender(true); break;
        case 'add': addNumbers(args.join(' ').split(/[\s,،]+/)); break;
        case 'report': printReport(); break;
        case 'backup': createBackup(); break;
        case 'limit': {
            const v = parseInt(args[0], 10);
            if (Number.isInteger(v) && v >= 1) { saveConfig({ limitPerDay: v }); log(`✅ تم تحديث الحد اليومي إلى: ${v}`, C.g); }
            else console.error(`${C.red}❌ مثال: node index.js limit 100${C.r}`);
            break;
        }
        case 'testlimit': {
            const v = parseInt(args[0], 10);
            if (Number.isInteger(v) && v >= 1) { saveConfig({ testLimit: v }); log(`✅ تم تحديث حد الاختبار إلى: ${v}`, C.g); }
            else console.error(`${C.red}❌ مثال: node index.js testlimit 10${C.r}`);
            break;
        }
        case 'delay': {
            const mn = parseInt(args[0], 10), mx = parseInt(args[1], 10);
            if (mn >= 5 && mx >= mn) { saveConfig({ delayMinSec: mn, delayMaxSec: mx }); log(`✅ الفاصل: ${mn}-${mx}ث`, C.g); }
            else console.error(`${C.red}❌ مثال: node index.js delay 60 120${C.r}`);
            break;
        }
        case 'reset-today': {
            const s = loadState();
            s.sentToday = 0; s.date = todayStr(); saveState(s);
            log('🔄 تم تصفير عداد اليوم فقط.', C.y);
            break;
        }
        case 'optout': {
            const p = cleanPhone(args[0]);
            if (!p) break;
            const s = loadState();
            if (!s.doNotContact.includes(p)) { s.doNotContact.push(p); saveState(s); }
            log(`🔕 تم إيقاف الإرسال للرقم ${p}`, C.y);
            break;
        }
        case 'unopt': {
            const p = cleanPhone(args[0]);
            const s = loadState();
            s.doNotContact = s.doNotContact.filter(x => x !== p);
            saveState(s);
            log(`✅ تمت إزالة ${p} من قائمة الإيقاف.`, C.g);
            break;
        }
        case 'clear-failed': {
            const s = loadState();
            for (const [k, v] of Object.entries(s.targets)) if (v.status === 'failed') delete s.targets[k];
            saveState(s);
            log('🧹 تم مسح الأرقام الفاشلة لإعادة المحاولة.', C.c);
            break;
        }
        case 'reset':
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
            log('🗑️ تم مسح الجلسة. اربط من جديد بالأمر: node index.js pair', C.y);
            break;
        case 'panel':
        default:
            await openPanel();
    }
})();
