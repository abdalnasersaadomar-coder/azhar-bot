'use strict';

const makeWASocket = require('@whiskeysockets/baileys').default;
const {
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    fetchLatestBaileysVersion,
    delay
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

// ================= الإعدادات الأساسية =================
const DEFAULT_ACCOUNTS = [
    {
        id: 'acc1',
        name: 'الأساسي - مصري',
        phone: '201207309047',
        enabled: true,
        dailyLimit: 25
    }
];

const CONFIG = {
    defaultLimitPerDay: 25,     // الحد اليومي الافتراضي لكل حساب
    testLimit: 5,               // إجمالي رسائل وضع التجربة
    delayMinSec: 60,            // أقل فاصل زمني بين كل رسالة من نفس الحساب (ثانية)
    delayMaxSec: 120,           // أكبر فاصل زمني بين كل رسالة من نفس الحساب (ثانية)
    composingMinSec: 2,         // أقل مدة إظهار "جاري الكتابة..."
    composingMaxSec: 5,         // أكبر مدة إظهار "جاري الكتابة..."
    pauseAfterMessages: 8,      // استراحة إضافية لكل حساب بعد كل X رسائل
    pauseMinSec: 240,           // أقل مدة استراحة (4 دقائق)
    pauseMaxSec: 480,           // أكبر مدة استراحة (8 دقائق)
    workStartHour: 9,           // بداية ساعات الإرسال (9 صباحاً)
    workEndHour: 21,            // نهاية ساعات الإرسال (9 مساءً)
    defaultCountryCode: '20',   // مصر: لتحويل 01XXXXXXXXX تلقائياً إلى 201XXXXXXXXX
    checkOnWhatsApp: true,      // يُعطَّل تلقائياً للحساب إذا أرجع bad-request
    sendOptOutReply: true,      // إرسال رد تأكيد لطيف مرة واحدة لمن يرسل "إيقاف"
    maxConsecutiveErrors: 3,    // إيقاف تلقائي للحساب عند 3 أخطاء متتالية
    pairMaxRestarts: 3,
    reconnectMaxAttempts: 4,
    connectTimeoutMs: 120000,
    maxLogBytes: 5 * 1024 * 1024,
    numbersFile: 'numbers.txt',
    accountsFile: 'accounts.json',
    messageFile: 'message.txt'
};

// صياغات متعددة + دعم Spintax {خيار1|خيار2} لتقليل تكرار النص حرفياً
const DEFAULT_MESSAGE_TEMPLATES = [
    "{📢|🎓|✨} دعوة لطلاب الصف الثاني الثانوي الأزهري\n\n" +
    "{السلام عليكم ورحمة الله وبركاته|أهلاً وسهلاً بكم زملاءنا الأعزاء} 🌹\n\n" +
    "ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري:\n" +
    "🎓 *جروب تانية ثانوي أزهر*\n\n" +
    "هدفنا نجمع زملاءنا في مكان واحد لتبادل:\n" +
    "📚 الملخصات والمذكرات التعليمية.\n" +
    "📝 المراجعات والمعلومات الدراسية.\n" +
    "💡 المناقشات وتبادل الفوائد.\n" +
    "🤝 التعاون ومساعدة بعضنا في رحلتنا الدراسية.\n\n" +
    "🔗 رابط الانضمام للجروب:\n" +
    "https://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n" +
    "✨ وجودك معانا إضافة لينا، ونتمنى لك دوام التوفيق والنجاح.\n\n" +
    "إدارة الجروب 🌹\n\n" +
    "(إذا لا ترغب في استلام رسائل أخرى، أرسل كلمة: إيقاف)"
];

const OPT_OUT_WORDS = ['إيقاف', 'ايقاف', 'إلغاء', 'الغاء', 'وقف', 'لا', 'stop', 'unsubscribe'];
const OPT_OUT_REPLY_TEXT = 'تم إيقاف إرسال الرسائل إليك بنجاح، نعتذر عن أي إزعاج ونتمنى لك التوفيق 🌹';

const AUTH_DIR = 'auth';
const STATE_FILE = 'state.json';
const STATE_BACKUP_FILE = 'state.bak.json';
const LOCK_FILE = 'bot.lock';
const LOG_FILE = 'bot.log';

const C = {
    reset: '\x1b[0m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
    cyan: '\x1b[36m',
    gray: '\x1b[90m',
    bold: '\x1b[1m'
};

const logger = pino({ level: 'silent' });
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const todayStr = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

fs.mkdirSync(AUTH_DIR, { recursive: true });

let isStopping = false;
let cachedWaVersion = null;
const sessions = new Map();

// ================= أدوات مساعدة عامة =================
function rotateLogIfNeeded() {
    try {
        if (!fs.existsSync(LOG_FILE)) return;
        const size = fs.statSync(LOG_FILE).size;
        if (size > CONFIG.maxLogBytes) {
            const oldFile = `${LOG_FILE}.old`;
            try { fs.unlinkSync(oldFile); } catch (_) {}
            fs.renameSync(LOG_FILE, oldFile);
        }
    } catch (_) {}
}

function log(msg, level = 'info') {
    const now = new Date();
    const time = `${todayStr()} ${now.toTimeString().slice(0, 8)}`;
    const plain = String(msg).replace(/\x1b\[[0-9;]*m/g, '');
    const color = level === 'error' ? C.red : level === 'warn' ? C.yellow : level === 'ok' ? C.green : '';
    console.log(color ? `${color}${msg}${C.reset}` : msg);
    try {
        rotateLogIfNeeded();
        fs.appendFileSync(LOG_FILE, `[${time}] ${plain}\n`, 'utf8');
    } catch (_) {}
}

function atomicWrite(file, content, createBackup = false) {
    if (createBackup && fs.existsSync(file)) {
        try { fs.copyFileSync(file, STATE_BACKUP_FILE); } catch (_) {}
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, file);
}

function normalizePhone(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (CONFIG.defaultCountryCode === '20' && /^01[0125]\d{8}$/.test(digits)) {
        digits = '20' + digits.slice(1);
    }
    if (digits.length < 10 || digits.length > 15) return null;
    return digits;
}

function loadAccounts() {
    if (fs.existsSync(CONFIG.accountsFile)) {
        try {
            const list = JSON.parse(fs.readFileSync(CONFIG.accountsFile, 'utf8'));
            if (Array.isArray(list) && list.length > 0) {
                return list.map(a => ({
                    id: String(a.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, ''),
                    name: String(a.name || a.id || '').trim(),
                    phone: normalizePhone(a.phone) || String(a.phone || '').replace(/\D/g, ''),
                    enabled: a.enabled !== false,
                    dailyLimit: Math.max(1, Number(a.dailyLimit) || CONFIG.defaultLimitPerDay)
                })).filter(a => a.id && a.phone);
            }
        } catch (err) {
            log(`⚠ تعذر قراءة ${CONFIG.accountsFile}: ${err.message}`, 'warn');
        }
    }
    return DEFAULT_ACCOUNTS.map(a => ({ ...a }));
}

function saveAccounts(accounts) {
    atomicWrite(CONFIG.accountsFile, JSON.stringify(accounts, null, 2));
}

function loadMessageTemplates() {
    if (fs.existsSync(CONFIG.messageFile)) {
        try {
            const raw = fs.readFileSync(CONFIG.messageFile, 'utf8').trim();
            if (raw) {
                const parts = raw.split(/\r?\n={3,}\r?\n/).map(p => p.trim()).filter(Boolean);
                if (parts.length > 0) return parts;
            }
        } catch (err) {
            log(`⚠ تعذر قراءة ${CONFIG.messageFile}: ${err.message}`, 'warn');
        }
    }
    return DEFAULT_MESSAGE_TEMPLATES;
}

function buildMessage(templates, contact) {
    let tpl = templates[rand(0, templates.length - 1)];
    const name = (contact?.name || '').trim();

    if (tpl.includes('{name}')) {
        tpl = tpl.replace(/\{name\}/g, name || 'زميلنا');
    }

    tpl = tpl.replace(/\{([^{}|]+(?:\|[^{}|]+)+)\}/g, (_, group) => {
        const choices = group.split('|');
        return choices[rand(0, choices.length - 1)].trim();
    });

    return tpl.trim();
}

function parseStateFile(file, accounts) {
    const raw = fs.readFileSync(file, 'utf8');
    const s = JSON.parse(raw);
    const today = todayStr();

    s.targets = s.targets || {};
    s.doNotContact = Array.isArray(s.doNotContact) ? s.doNotContact : [];
    s.repliedOptOut = Array.isArray(s.repliedOptOut) ? s.repliedOptOut : [];
    s.sentTodayByAccount = (s.sentTodayByAccount && typeof s.sentTodayByAccount === 'object')
        ? s.sentTodayByAccount
        : {};

    if (typeof s.sentToday === 'number' && Object.keys(s.sentTodayByAccount).length === 0 && accounts[0]) {
        s.sentTodayByAccount[accounts[0].id] = s.sentToday;
    }

    if (s.date !== today) {
        s.date = today;
        s.sentTodayByAccount = {};
        s.sentToday = 0;
    }

    for (const acc of accounts) {
        s.sentTodayByAccount[acc.id] = Number(s.sentTodayByAccount[acc.id]) || 0;
    }
    return s;
}

function loadState(accounts = loadAccounts()) {
    for (const file of [STATE_FILE, STATE_BACKUP_FILE]) {
        if (!fs.existsSync(file)) continue;
        try {
            const s = parseStateFile(file, accounts);
            if (file === STATE_BACKUP_FILE) {
                log(`⚠ تم استعادة الحالة تلقائياً من النسخة الاحتياطية ${STATE_BACKUP_FILE}.`, 'warn');
            }
            return s;
        } catch (err) {
            log(`⚠ تعذر قراءة ${file}: ${err.message}`, 'warn');
        }
    }
    const sentTodayByAccount = {};
    for (const acc of accounts) sentTodayByAccount[acc.id] = 0;
    return {
        date: todayStr(),
        sentToday: 0,
        sentTodayByAccount,
        targets: {},
        doNotContact: [],
        repliedOptOut: []
    };
}

function saveState(state) {
    state.sentToday = Object.values(state.sentTodayByAccount || {})
        .reduce((sum, n) => sum + (Number(n) || 0), 0);
    atomicWrite(STATE_FILE, JSON.stringify(state, null, 2), true);
}

function loadNumbers() {
    if (!fs.existsSync(CONFIG.numbersFile)) {
        log(`❌ ملف ${CONFIG.numbersFile} غير موجود!`, 'error');
        process.exit(1);
    }
    const lines = fs.readFileSync(CONFIG.numbersFile, 'utf8').split(/\r?\n/);
    const map = new Map();
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split(/[,;|]/);
        const phone = normalizePhone(parts[0]);
        if (!phone) continue;
        const name = (parts[1] || '').trim();
        if (!map.has(phone)) {
            map.set(phone, { phone, name });
        } else if (name && !map.get(phone).name) {
            map.get(phone).name = name;
        }
    }
    return [...map.values()];
}

function isWithinWorkingHours() {
    const hour = new Date().getHours();
    return hour >= CONFIG.workStartHour && hour < CONFIG.workEndHour;
}

function msUntilNextWorkStart() {
    const now = new Date();
    const next = new Date(now);
    next.setHours(CONFIG.workStartHour, 0, 5, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    return next.getTime() - now.getTime();
}

function acquireLock() {
    if (fs.existsSync(LOCK_FILE)) {
        const pid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8'), 10);
        let alive = false;
        if (!Number.isNaN(pid)) {
            try { process.kill(pid, 0); alive = true; } catch (_) {}
        }
        if (alive && pid !== process.pid) {
            log(`🛑 البوت شغال بالفعل (PID: ${pid})`, 'error');
            process.exit(1);
        }
    }
    fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
}

function releaseLock() {
    try {
        if (fs.existsSync(LOCK_FILE)) {
            const pid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8'), 10);
            if (pid === process.pid || Number.isNaN(pid)) fs.unlinkSync(LOCK_FILE);
        }
    } catch (_) {}
}

function getAuthPath(accountId) {
    return path.join(AUTH_DIR, accountId);
}

function isRegistered(accountId) {
    const credsPath = path.join(getAuthPath(accountId), 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    try {
        const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
        return Boolean(creds.registered || creds.me?.id);
    } catch (_) {
        return false;
    }
}

function resetAuth(targetId = null) {
    const accounts = loadAccounts();
    if (!targetId || targetId === 'all') {
        for (const acc of accounts) {
            const dir = getAuthPath(acc.id);
            if (fs.existsSync(dir)) {
                fs.rmSync(dir, { recursive: true, force: true });
                log(`🧹 تم حذف جلسة [${acc.id}] ${acc.name} بنجاح.`, 'ok');
            }
        }
        return;
    }
    const acc = accounts.find(a => a.id === targetId);
    const dir = getAuthPath(targetId);
    if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        log(`🧹 تم حذف جلسة [${targetId}] ${acc ? acc.name : ''} بنجاح.`, 'ok');
    } else {
        log(`ℹ لا توجد جلسة محفوظة لـ [${targetId}].`, 'warn');
    }
}

function cleanupSocket(sock) {
    if (!sock) return;
    try { sock.ev.removeAllListeners(); } catch (_) {}
    try { sock.end(); } catch (_) {}
}

// ================= إدارة اتصال واتساب =================
async function getWaVersion() {
    if (cachedWaVersion) return cachedWaVersion;
    try {
        const latest = await fetchLatestBaileysVersion();
        cachedWaVersion = latest.version;
    } catch (_) {}
    return cachedWaVersion;
}

async function openSocket(account, requestCode = false) {
    const authPath = getAuthPath(account.id);
    fs.mkdirSync(authPath, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authPath);
    const version = await getWaVersion();

    const sock = makeWASocket({
        version,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger)
        },
        printQRInTerminal: false,
        logger,
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
        defaultQueryTimeoutMs: 60000,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 30000,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false
    });

    sock.ev.on('creds.update', saveCreds);

    if (requestCode && !sock.authState.creds.registered) {
        await delay(1500);
        const code = await sock.requestPairingCode(account.phone);
        const formatted = code.match(/.{1,4}/g)?.join('-') || code;
        console.log(`\n${C.cyan}════════════════════════════════════════${C.reset}`);
        console.log(`${C.bold}🔑 رمز الاقتران ([${account.id}] ${account.name} - +${account.phone}):${C.reset}`);
        console.log(`   👉  ${C.green}${C.bold}${formatted}${C.reset}`);
        console.log('📲 واتساب ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف');
        console.log(`${C.cyan}════════════════════════════════════════${C.reset}\n`);
    }

    return sock;
}

function waitForOpen(sock, timeoutMs = CONFIG.connectTimeoutMs) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            sock.ev.off('connection.update', onUpdate);
            reject(new Error('انتهى وقت انتظار الاتصال'));
        }, timeoutMs);

        const cleanup = () => {
            clearTimeout(timer);
            sock.ev.off('connection.update', onUpdate);
        };

        const onUpdate = ({ connection, lastDisconnect }) => {
            if (connection === 'open') {
                cleanup();
                resolve('open');
            } else if (connection === 'close') {
                cleanup();
                const code = lastDisconnect?.error?.output?.statusCode;
                if (code === DisconnectReason.restartRequired || code === 515) {
                    resolve('restart');
                } else if (code === DisconnectReason.loggedOut || code === 401) {
                    reject(new Error('تم تسجيل الخروج أو رفض الجلسة (401)'));
                } else if (code === DisconnectReason.badSession) {
                    reject(new Error('جلسة تالفة — نفّذ reset ثم أعد الربط'));
                } else {
                    reject(new Error(`انقطع الاتصال (كود: ${code ?? 'غير معروف'})`));
                }
            }
        };

        sock.ev.on('connection.update', onUpdate);
    });
}

async function connectWithRestart(account, requestCode = false) {
    let sock = await openSocket(account, requestCode);
    for (let attempt = 0; attempt <= CONFIG.pairMaxRestarts; attempt++) {
        const status = await waitForOpen(sock);
        if (status === 'open') return sock;

        if (status === 'restart') {
            log(`🔄 [${account.id}] استلام كود 515 — جاري إعادة الفتح لإكمال الاتصال...`, 'warn');
            cleanupSocket(sock);
            await delay(1200);
            sock = await openSocket(account, false);
        }
    }
    cleanupSocket(sock);
    throw new Error(`[${account.id}] تجاوز الحد الأقصى لمحاولات إعادة الفتح بعد 515`);
}

function attachOptOutListener(account, sock, state) {
    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages || []) {
            if (!msg.message || msg.key?.fromMe) continue;
            const jid = msg.key?.remoteJid || '';
            if (jid.endsWith('@g.us') || jid === 'status@broadcast') continue;

            const text = (
                msg.message.conversation ||
                msg.message.extendedTextMessage?.text ||
                ''
            ).trim().toLowerCase();

            if (!text) continue;
            if (!OPT_OUT_WORDS.some(w => text === w.toLowerCase())) continue;

            const senderNum = normalizePhone(jid.split('@')[0]);
            if (!senderNum) continue;

            let changed = false;
            if (!state.doNotContact.includes(senderNum)) {
                state.doNotContact.push(senderNum);
                changed = true;
                log(`🚫 [${account.id}] إضافة ${senderNum} لقائمة عدم الإزعاج بناءً على طلبه.`, 'warn');
            }

            if (CONFIG.sendOptOutReply && !state.repliedOptOut.includes(senderNum)) {
                state.repliedOptOut.push(senderNum);
                changed = true;
                try {
                    await sock.sendMessage(jid, { text: OPT_OUT_REPLY_TEXT });
                } catch (_) {}
            }

            if (changed) saveState(state);
        }
    });
}

function attachAutoReconnect(account, state) {
    const ctx = sessions.get(account.id);
    if (!ctx || !ctx.sock) return;

    ctx.sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
        if (connection !== 'close' || isStopping || !ctx.alive || ctx.reconnecting) return;

        const code = lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.loggedOut || code === 401) {
            ctx.alive = false;
            log(`🛑 [${account.id}] تم تسجيل الخروج من الحساب (401) — إيقاف هذه الجلسة فقط.`, 'error');
            return;
        }

        ctx.reconnecting = true;
        log(`⚠ [${account.id}] انقطع الاتصال (كود: ${code}) — جاري إعادة التوصيل...`, 'warn');

        let ok = false;
        for (let attempt = 1; attempt <= CONFIG.reconnectMaxAttempts; attempt++) {
            if (isStopping) break;
            const backoffMs = Math.min(attempt * 6000, 30000) + rand(500, 2500);
            await delay(backoffMs);
            try {
                cleanupSocket(ctx.sock);
                const newSock = await connectWithRestart(account, false);
                ctx.sock = newSock;
                ctx.reconnecting = false;
                attachOptOutListener(account, newSock, state);
                attachAutoReconnect(account, state);
                log(`✅ [${account.id}] تم إعادة الاتصال بنجاح (محاولة ${attempt}).`, 'ok');
                ok = true;
                break;
            } catch (e) {
                log(`⚠ [${account.id}] فشل إعادة الاتصال (${attempt}/${CONFIG.reconnectMaxAttempts}): ${e.message}`, 'warn');
            }
        }

        if (!ok) {
            ctx.reconnecting = false;
            ctx.alive = false;
            log(`❌ [${account.id}] فشل كل محاولات إعادة الاتصال — إيقاف هذا الحساب.`, 'error');
        }
    });
}

// ================= الأوامر والتقارير =================
async function pairAccount(account) {
    if (isRegistered(account.id)) {
        log(`✅ [${account.id}] ${account.name} (+${account.phone}) مربوط بالفعل.`, 'ok');
        return;
    }

    log(`▶ بدء ربط [${account.id}] ${account.name} (+${account.phone})...`);
    try {
        const sock = await connectWithRestart(account, true);
        log(`✅ [${account.id}] تم ربط ${account.name} بنجاح!`, 'ok');
        await delay(1500);
        cleanupSocket(sock);
    } catch (e) {
        log(`❌ [${account.id}] فشل الربط: ${e.message}`, 'error');
    }
}

async function pairAll(targetId = null) {
    const accounts = loadAccounts();
    const list = targetId ? accounts.filter(a => a.id === targetId) : accounts;
    if (list.length === 0) {
        log(`❌ لا يوجد حساب بالمعرّف: ${targetId}`, 'error');
        return;
    }
    for (const acc of list) {
        await pairAccount(acc);
    }
}

function showStatus() {
    const accounts = loadAccounts();
    const numbers = loadNumbers();
    const state = loadState(accounts);
    const targets = state.targets || {};

    const sent = Object.values(targets).filter(t => t.status === 'sent').length;
    const skipped = Object.values(targets).filter(t => t.status === 'skipped').length;
    const failed = Object.values(targets).filter(t => t.status === 'failed').length;
    const remaining = numbers.filter(n => !targets[n.phone] && !state.doNotContact.includes(n.phone)).length;

    const activeAccs = accounts.filter(a => a.enabled && isRegistered(a.id));
    const totalLimit = activeAccs.reduce((sum, a) => sum + a.dailyLimit, 0);
    const totalSentToday = accounts.reduce((sum, a) => sum + (state.sentTodayByAccount[a.id] || 0), 0);

    console.log(`\n${C.cyan}══════════════════════════════════════════════${C.reset}`);
    console.log(`📅 التاريخ: ${state.date} | 🕒 ساعات العمل: ${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00`);
    console.log(`👥 الحسابات (${accounts.length}) | القادرة على الإرسال اليوم: ${activeAccs.length}`);
    for (const acc of accounts) {
        const reg = isRegistered(acc.id) ? `${C.green}مربوط${C.reset}` : `${C.gray}غير مربوط${C.reset}`;
        const en = acc.enabled ? '' : ` ${C.yellow}[موقوف]${C.reset}`;
        const count = state.sentTodayByAccount[acc.id] || 0;
        console.log(`   • [${acc.id}] ${acc.name} (+${acc.phone}) — ${reg}${en} | اليوم: ${count}/${acc.dailyLimit}`);
    }
    console.log(`${C.gray}──────────────────────────────────────────────${C.reset}`);
    console.log(`📊 إجمالي رسائل اليوم: ${C.bold}${totalSentToday}/${totalLimit || CONFIG.defaultLimitPerDay}${C.reset}`);
    console.log(`📋 إجمالي الأرقام الصالحة: ${numbers.length}`);
    console.log(`✅ تم الإرسال: ${sent}`);
    console.log(`⏭  مش على واتساب: ${skipped}`);
    console.log(`🚫 قائمة عدم الإزعاج: ${state.doNotContact.length}`);
    console.log(`❌ فشل: ${failed}`);
    console.log(`⏳ متبقي: ${remaining}`);
    console.log(`${C.cyan}══════════════════════════════════════════════${C.reset}\n`);
}

function exportCsvReport() {
    const accounts = loadAccounts();
    const state = loadState(accounts);
    const outFile = `report_${todayStr()}.csv`;
    const escapeCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

    const rows = [['phone', 'status', 'account', 'at', 'error'].map(escapeCsv).join(',')];
    for (const [phone, info] of Object.entries(state.targets || {})) {
        rows.push([phone, info.status, info.by || '', info.at || '', info.error || ''].map(escapeCsv).join(','));
    }
    for (const phone of state.doNotContact || []) {
        rows.push([phone, 'opt_out', '', '', ''].map(escapeCsv).join(','));
    }

    fs.writeFileSync(outFile, '\uFEFF' + rows.join('\n'), 'utf8');
    log(`📄 تم تصدير التقرير بنجاح إلى: ${outFile}`, 'ok');
}

async function runBroadcast(mode = 'run', waitForWindow = false) {
    const isTest = mode === 'test';
    const isRetry = mode === 'retry';

    const accounts = loadAccounts();
    const usableAccounts = accounts.filter(a => a.enabled && isRegistered(a.id));

    if (usableAccounts.length === 0) {
        log('❌ لا توجد حسابات مفعّلة ومربوطة! نفّذ: node index.js pair', 'error');
        return;
    }

    if (!isTest && !isWithinWorkingHours()) {
        if (!waitForWindow) {
            log(`🌙 خارج ساعات العمل (${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00). استخدم --wait للانتظار التلقائي.`, 'warn');
            return;
        }
        const waitMs = msUntilNextWorkStart();
        const mins = Math.ceil(waitMs / 60000);
        log(`🕒 خارج ساعات العمل — سيتم الانتظار تلقائياً ${mins} دقيقة حتى الساعة ${CONFIG.workStartHour}:00...`, 'warn');
        const endAt = Date.now() + waitMs;
        while (!isStopping && Date.now() < endAt) {
            await delay(Math.min(30000, Math.max(1000, endAt - Date.now())));
        }
        if (isStopping) return;
    }

    acquireLock();
    const numbers = loadNumbers();
    const state = loadState(accounts);
    const templates = loadMessageTemplates();

    const queue = (isRetry
        ? numbers.filter(n => state.targets[n.phone]?.status === 'failed')
        : numbers.filter(n => !state.targets[n.phone])
    ).filter(n => !state.doNotContact.includes(n.phone));

    log(`\n📋 الأرقام: ${numbers.length} | قائمة التشغيل (${mode}): ${queue.length} | الحسابات النشطة: ${usableAccounts.length} | القوالب: ${templates.length}`);
    if (queue.length === 0) {
        log('✅ لا توجد أرقام في قائمة التشغيل الحالية.', 'ok');
        releaseLock();
        return;
    }

    sessions.clear();
    for (const acc of usableAccounts) {
        const limit = isTest ? Math.min(CONFIG.testLimit, acc.dailyLimit) : acc.dailyLimit;
        const sentAcc = state.sentTodayByAccount[acc.id] || 0;
        if (sentAcc >= limit) {
            log(`🛑 [${acc.id}] وصل للحد اليومي (${sentAcc}/${limit}) — سيتم تخطيه اليوم.`, 'warn');
            continue;
        }
        try {
            log(`🔌 جاري الاتصال بـ [${acc.id}] ${acc.name}...`);
            const sock = await connectWithRestart(acc, false);
            sessions.set(acc.id, {
                account: acc,
                sock,
                limit,
                alive: true,
                reconnecting: false,
                checkOnWhatsAppEnabled: CONFIG.checkOnWhatsApp,
                consecutiveErrors: 0,
                sentInSession: 0,
                nextAllowedAt: 0
            });
            attachOptOutListener(acc, sock, state);
            attachAutoReconnect(acc, state);
            log(`✅ [${acc.id}] متصل وجاهز.`, 'ok');
        } catch (e) {
            log(`❌ [${acc.id}] فشل الاتصال: ${e.message}`, 'error');
        }
    }

    const activeContexts = () => [...sessions.values()].filter(ctx => {
        if (!ctx.alive) return false;
        return (state.sentTodayByAccount[ctx.account.id] || 0) < ctx.limit;
    });

    if (activeContexts().length === 0) {
        log('🛑 لا توجد جلسات نشطة قادرة على الإرسال حالياً.', 'warn');
        releaseLock();
        return;
    }

    let queueIdx = 0;
    let processed = 0;
    let totalSentInRun = 0;
    let rrCursor = 0;

    while (!isStopping && queueIdx < queue.length) {
        if (!isTest && !isWithinWorkingHours()) {
            log(`🌙 انتهت ساعات العمل — إيقاف آمن وحفظ التقدم.`, 'warn');
            break;
        }
        if (isTest && totalSentInRun >= CONFIG.testLimit) {
            log(`🧪 انتهى وضع التجربة (${CONFIG.testLimit} رسائل).`, 'ok');
            break;
        }

        const eligible = activeContexts();
        if (eligible.length === 0) {
            log('🛑 كل الحسابات النشطة وصلت للحد اليومي أو توقفت.', 'warn');
            break;
        }

        const now = Date.now();
        let chosen = null;
        for (let i = 0; i < eligible.length; i++) {
            const candidate = eligible[(rrCursor + i) % eligible.length];
            if (!candidate.reconnecting && now >= candidate.nextAllowedAt) {
                chosen = candidate;
                rrCursor = (rrCursor + i + 1) % eligible.length;
                break;
            }
        }

        if (!chosen) {
            await delay(1000);
            continue;
        }

        const contact = queue[queueIdx++];
        const num = contact.phone;
        if (state.doNotContact.includes(num)) continue;

        const acc = chosen.account;
        const jidInput = `${num}@s.whatsapp.net`;
        let targetJid = jidInput;
        let step = 'init';

        try {
            if (chosen.checkOnWhatsAppEnabled) {
                step = 'onWhatsApp';
                try {
                    const res = await chosen.sock.onWhatsApp(num);
                    const check = Array.isArray(res) ? res[0] : null;
                    if (!check?.exists) {
                        state.targets[num] = { status: 'skipped', by: acc.id, at: new Date().toISOString() };
                        saveState(state);
                        processed++;
                        chosen.consecutiveErrors = 0;
                        chosen.nextAllowedAt = Date.now() + rand(4, 8) * 1000;
                        log(`[${acc.id}] ${num} ⏭ مش على واتساب`);
                        continue;
                    }
                    targetJid = check.jid || jidInput;
                } catch (checkErr) {
                    const msg = checkErr?.message || String(checkErr);
                    if (/bad-request|400/i.test(msg)) {
                        chosen.checkOnWhatsAppEnabled = false;
                        log(`⚠ [${acc.id}] onWhatsApp أرجعت bad-request — سيتم تخطي الفحص تلقائياً لهذا الحساب.`, 'warn');
                    } else {
                        throw checkErr;
                    }
                }
            }

            try {
                await chosen.sock.sendPresenceUpdate('composing', targetJid);
                await delay(rand(CONFIG.composingMinSec, CONFIG.composingMaxSec) * 1000);
            } catch (_) {}

            step = 'sendMessage';
            const messageText = buildMessage(templates, contact);
            await chosen.sock.sendMessage(targetJid, { text: messageText });
            await chosen.sock.sendPresenceUpdate('paused', targetJid).catch(() => {});

            state.sentTodayByAccount[acc.id] = (state.sentTodayByAccount[acc.id] || 0) + 1;
            state.targets[num] = {
                status: 'sent',
                by: acc.id,
                jid: targetJid,
                at: new Date().toISOString()
            };
            saveState(state);
            processed++;
            totalSentInRun++;
            chosen.sentInSession += 1;
            chosen.consecutiveErrors = 0;

            let waitSec = rand(CONFIG.delayMinSec, CONFIG.delayMaxSec);
            let restNote = '';
            if (CONFIG.pauseAfterMessages > 0 && chosen.sentInSession % CONFIG.pauseAfterMessages === 0) {
                waitSec = rand(CONFIG.pauseMinSec, CONFIG.pauseMaxSec);
                restNote = ` (استراحة أمان)`;
            }

            chosen.nextAllowedAt = Date.now() + waitSec * 1000;
            log(`[${acc.id}] ${num} ✅ (${state.sentTodayByAccount[acc.id]}/${chosen.limit}) | ${processed}/${queue.length} | انتظار ${waitSec}ث${restNote}`, 'ok');
        } catch (err) {
            chosen.consecutiveErrors += 1;
            const code = err?.output?.statusCode || err?.data?.statusCode || '';
            const codeText = code ? ` (${code})` : '';
            log(`[${acc.id}] ${num} ❌ [${step}] ${err.message}${codeText} (أخطاء متتالية: ${chosen.consecutiveErrors}/${CONFIG.maxConsecutiveErrors})`, 'error');

            if (/banned|blocked|forbidden|logged out|401|429/i.test(`${err.message} ${code}`)) {
                log(`🛑 [${acc.id}] تنبيه حرج من واتساب — إيقاف هذا الحساب فقط لحمايته!`, 'error');
                chosen.alive = false;
                queueIdx--;
                continue;
            }

            state.targets[num] = {
                status: 'failed',
                by: acc.id,
                step,
                error: err.message,
                at: new Date().toISOString()
            };
            saveState(state);

            if (chosen.consecutiveErrors >= CONFIG.maxConsecutiveErrors) {
                log(`🛑 [${acc.id}] إيقاف تلقائي لهذا الحساب بعد ${CONFIG.maxConsecutiveErrors} أخطاء متتالية.`, 'error');
                chosen.alive = false;
            } else {
                chosen.nextAllowedAt = Date.now() + rand(15, 30) * 1000;
            }
        }
    }

    log('\n✅ انتهت الجلسة.', 'ok');
    for (const ctx of sessions.values()) {
        ctx.alive = false;
        cleanupSocket(ctx.sock);
        ctx.sock = null;
    }
    releaseLock();
}

// ================= إدارة الحسابات =================
async function addAccountInteractive(ask) {
    const accounts = loadAccounts();
    const defaultId = `acc${accounts.length + 1}`;
    const id = ((await ask(`معرّف الحساب (الافتراضي: ${defaultId}): `)).trim() || defaultId).replace(/[^a-zA-Z0-9_-]/g, '');
    if (accounts.some(a => a.id === id)) {
        log(`❌ المعرّف ${id} مستخدم بالفعل.`, 'error');
        return;
    }
    const name = (await ask('اسم الحساب (مثال: الثاني - مصري): ')).trim() || id;
    const rawPhone = (await ask('رقم الهاتف (مثال: 010XXXXXXXX أو 2010XXXXXXXX): ')).trim();
    const phone = normalizePhone(rawPhone);
    if (!phone) {
        log('❌ رقم الهاتف غير صحيح.', 'error');
        return;
    }
    const limitRaw = (await ask(`الحد اليومي لهذا الحساب (الافتراضي: ${CONFIG.defaultLimitPerDay}): `)).trim();
    const dailyLimit = Math.max(1, Number(limitRaw) || CONFIG.defaultLimitPerDay);

    accounts.push({ id, name, phone, enabled: true, dailyLimit });
    saveAccounts(accounts);
    log(`➕ تم إضافة الحساب [${id}] ${name} (+${phone}) بحد يومي ${dailyLimit}.`, 'ok');
}

async function toggleAccountInteractive(ask) {
    const accounts = loadAccounts();
    const target = (await ask('اكتب معرّف الحساب لتفعيله/إيقافه (مثل acc2): ')).trim();
    const acc = accounts.find(a => a.id === target);
    if (!acc) {
        log(`❌ لا يوجد حساب بالمعرّف: ${target}`, 'error');
        return;
    }
    acc.enabled = !acc.enabled;
    saveAccounts(accounts);
    log(`${acc.enabled ? '🟢 تم تفعيل' : '🟡 تم إيقاف'} الحساب [${acc.id}] ${acc.name}.`, 'ok');
}

// ================= القائمة التفاعلية =================
async function menu() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(res => rl.question(q, res));

    while (true) {
        const accounts = loadAccounts();
        console.log(`\n${C.cyan}╔══════════════════════════════════════════╗${C.reset}`);
        console.log(`${C.bold}║     بوت تانية ثانوي أزهر v9.0 (متطور)    ║${C.reset}`);
        console.log(`║      الحسابات المضافة: ${String(accounts.length).padEnd(18)}║`);
        console.log(`${C.cyan}╠══════════════════════════════════════════╣${C.reset}`);
        console.log('║ 1) ربط الحسابات (Pairing Code)           ║');
        console.log('║ 2) تجربة سريعة (5 رسائل إجمالي)          ║');
        console.log('║ 3) تشغيل الإرسال اليومي (كل الأرقام)     ║');
        console.log('║ 4) إعادة محاولة الأرقام الفاشلة          ║');
        console.log('║ 5) عرض الحالة والتقدم لكل حساب           ║');
        console.log('║ 6) إضافة رقم / حساب جديد                 ║');
        console.log('║ 7) تفعيل / إيقاف حساب مؤقتاً             ║');
        console.log('║ 8) تصدير تقرير Excel (CSV)               ║');
        console.log('║ 9) حذف جلسة حساب لإعادة الربط            ║');
        console.log('║ 0) خروج                                  ║');
        console.log(`${C.cyan}╚══════════════════════════════════════════╝${C.reset}`);
        const choice = (await ask('👉 اختر رقم: ')).trim();

        if (choice === '1') {
            const target = (await ask('اكتب معرّف الحساب (مثل acc2) أو Enter لربط الكل: ')).trim() || null;
            rl.close();
            return pairAll(target);
        }
        if (choice === '2') { rl.close(); return runBroadcast('test'); }
        if (choice === '3') { rl.close(); return runBroadcast('run', false); }
        if (choice === '4') { rl.close(); return runBroadcast('retry'); }
        if (choice === '5') { showStatus(); continue; }
        if (choice === '6') { await addAccountInteractive(ask); continue; }
        if (choice === '7') { await toggleAccountInteractive(ask); continue; }
        if (choice === '8') { exportCsvReport(); continue; }
        if (choice === '9') {
            const target = (await ask('معرّف الحساب المراد حذفه (أو all للكل): ')).trim();
            resetAuth(target || null);
            continue;
        }
        if (choice === '0') { rl.close(); process.exit(0); }
        log('❌ اختيار غير صحيح.', 'error');
    }
}

// ================= الإغلاق الآمن ومعالجة الأخطاء =================
function gracefulShutdown(signal) {
    if (isStopping) return;
    isStopping = true;
    log(`\n⏹ تم استلام ${signal} — إغلاق آمن وحفظ الجلسات...`, 'warn');
    for (const ctx of sessions.values()) {
        ctx.alive = false;
        cleanupSocket(ctx.sock);
    }
    releaseLock();
    process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('uncaughtException', (err) => {
    log(`⚠ خطأ غير متوقع: ${err.message}`, 'error');
});
process.on('unhandledRejection', (err) => {
    log(`⚠ وعد مرفوض غير معالج: ${err?.message || err}`, 'warn');
});

(async () => {
    const args = process.argv.slice(2);
    const cmd = args[0];
    const arg = args[1];
    const waitFlag = args.includes('--wait');

    if (cmd === 'pair') return pairAll(arg && !arg.startsWith('--') ? arg : null);
    if (cmd === 'reset') return resetAuth(arg || null);
    if (cmd === 'test') return runBroadcast('test');
    if (cmd === 'run') return runBroadcast('run', waitFlag);
    if (cmd === 'retry') return runBroadcast('retry', waitFlag);
    if (cmd === 'status') return showStatus();
    if (cmd === 'export') return exportCsvReport();
    return menu();
})();
