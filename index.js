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

// ================= الإعدادات =================
const ACCOUNT = {
    id: 'acc1',
    name: 'الأساسي - مصري',
    phone: '201207309047'
};

const CONFIG = {
    limitPerDay: 25,           // الحد اليومي المخفّض للرسائل
    testLimit: 5,              // عدد رسائل وضع التجربة
    delayMinSec: 60,           // أقل فاصل زمني بين كل رسالة (ثانية)
    delayMaxSec: 120,          // أكبر فاصل زمني بين كل رسالة (ثانية)
    composingMinSec: 2,
    composingMaxSec: 4,
    workStartHour: 9,          // بداية ساعات الإرسال (9 صباحاً)
    workEndHour: 21,           // نهاية ساعات الإرسال (9 مساءً)
    maxConsecutiveErrors: 3,   // إيقاف تلقائي عند 3 أخطاء متتالية
    pairMaxRestarts: 3,
    connectTimeoutMs: 120000,
    numbersFile: 'numbers.txt'
};

const MESSAGE_TEXT =
    "📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\n" +
    "السلام عليكم ورحمة الله وبركاته 🌹\n\n" +
    "إلى زملائنا طلاب الصف الثاني الثانوي الأزهري، ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري.\n\n" +
    "🎓 جروب تانية ثانوي أزهر\n\n" +
    "هدفنا إننا نجمع زملاءنا في مكان واحد لتبادل:\n" +
    "📚 الملخصات والمذكرات التعليمية.\n" +
    "📝 المراجعات والمعلومات الدراسية.\n" +
    "💡 المناقشات وتبادل الفوائد.\n" +
    "🤝 التعاون ومساعدة بعضنا في رحلتنا الدراسية.\n\n" +
    "🔗 رابط الانضمام للجروب:\n" +
    "https://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n" +
    "✨ وجودك معانا إضافة لينا، ونتمنى لك دوام التوفيق والنجاح.\n\n" +
    "إدارة الجروب 🌹\n\n" +
    "(إذا لا ترغب في استلام رسائل أخرى، أرسل كلمة: إيقاف)";

const OPT_OUT_WORDS = ['إيقاف', 'ايقاف', 'إلغاء', 'الغاء', 'وقف', 'لا', 'stop', 'unsubscribe'];

const AUTH_DIR = 'auth';
const STATE_FILE = 'state.json';
const LOCK_FILE = 'bot.lock';
const LOG_FILE = 'bot.log';

const logger = pino({ level: 'silent' });
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const todayStr = () => new Date().toISOString().slice(0, 10);

fs.mkdirSync(AUTH_DIR, { recursive: true });

let isStopping = false;
let currentSock = null;

// ================= أدوات مساعدة =================
function log(msg) {
    const time = new Date().toISOString().replace('T', ' ').slice(0, 19);
    console.log(msg);
    try {
        fs.appendFileSync(LOG_FILE, `[${time}] ${msg}\n`, 'utf8');
    } catch (_) {}
}

function atomicWrite(file, content) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, file);
}

function loadState() {
    if (fs.existsSync(STATE_FILE)) {
        try {
            const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
            if (s.date !== todayStr()) {
                s.date = todayStr();
                s.sentToday = 0;
            }
            s.targets = s.targets || {};
            s.doNotContact = Array.isArray(s.doNotContact) ? s.doNotContact : [];
            s.sentToday = Number(s.sentToday) || 0;
            return s;
        } catch (err) {
            log(`⚠ تعذر قراءة ${STATE_FILE}: ${err.message}`);
        }
    }
    return { date: todayStr(), sentToday: 0, targets: {}, doNotContact: [] };
}

function saveState(state) {
    atomicWrite(STATE_FILE, JSON.stringify(state, null, 2));
}

function loadNumbers() {
    if (!fs.existsSync(CONFIG.numbersFile)) {
        console.error(`❌ ملف ${CONFIG.numbersFile} غير موجود!`);
        process.exit(1);
    }
    return [...new Set(
        fs.readFileSync(CONFIG.numbersFile, 'utf8')
            .split(/\r?\n/)
            .map(s => s.replace(/\D/g, ''))
            .filter(s => s.length >= 10 && s.length <= 15)
    )];
}

function isWithinWorkingHours() {
    const hour = new Date().getHours();
    return hour >= CONFIG.workStartHour && hour < CONFIG.workEndHour;
}

function acquireLock() {
    if (fs.existsSync(LOCK_FILE)) {
        const pid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8'), 10);
        let alive = false;
        if (!Number.isNaN(pid)) {
            try { process.kill(pid, 0); alive = true; } catch (_) {}
        }
        if (alive && pid !== process.pid) {
            console.error(`🛑 البوت شغال بالفعل (PID: ${pid})`);
            process.exit(1);
        }
    }
    fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
}

function releaseLock() {
    try { fs.unlinkSync(LOCK_FILE); } catch (_) {}
}

function getAuthPath() {
    return path.join(AUTH_DIR, ACCOUNT.id);
}

function isRegistered() {
    const credsPath = path.join(getAuthPath(), 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    try {
        const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
        return Boolean(creds.registered || creds.me?.id);
    } catch (_) {
        return false;
    }
}

function resetAuth() {
    const dir = getAuthPath();
    if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        log(`🧹 تم حذف جلسة ${ACCOUNT.name} بنجاح.`);
    } else {
        console.log(`ℹ لا توجد جلسة محفوظة حالياً.`);
    }
}

// ================= واتساب =================
async function openSocket(requestCode = false) {
    const authPath = getAuthPath();
    fs.mkdirSync(authPath, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authPath);

    let version;
    try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
    } catch (_) {}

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
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false
    });

    sock.ev.on('creds.update', saveCreds);

    if (requestCode && !sock.authState.creds.registered) {
        await delay(1500);
        const code = await sock.requestPairingCode(ACCOUNT.phone);
        const formatted = code.match(/.{1,4}/g)?.join('-') || code;
        console.log('\n════════════════════════════════════════');
        console.log(`🔑 رمز الاقتران (${ACCOUNT.name} - +${ACCOUNT.phone}):`);
        console.log(`   👉  ${formatted}`);
        console.log('📲 واتساب ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف');
        console.log('════════════════════════════════════════\n');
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

async function connectWithRestart(requestCode = false) {
    let sock = await openSocket(requestCode);
    for (let attempt = 0; attempt <= CONFIG.pairMaxRestarts; attempt++) {
        const status = await waitForOpen(sock);
        if (status === 'open') return sock;

        if (status === 'restart') {
            log(`🔄 تم استلام كود 515 — جاري إعادة الفتح لإكمال الاتصال...`);
            try { sock.end(); } catch (_) {}
            await delay(1200);
            sock = await openSocket(false);
        }
    }
    try { sock.end(); } catch (_) {}
    throw new Error('تجاوز الحد الأقصى لمحاولات إعادة الفتح بعد 515');
}

// مستمع إلغاء الاشتراك التلقائي (opt-out)
function attachOptOutListener(sock, state) {
    sock.ev.on('messages.upsert', ({ messages }) => {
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
            const matched = OPT_OUT_WORDS.some(w => text === w.toLowerCase());
            if (!matched) continue;

            const senderNum = jid.split('@')[0].replace(/\D/g, '');
            if (senderNum && !state.doNotContact.includes(senderNum)) {
                state.doNotContact.push(senderNum);
                saveState(state);
                log(`🚫 تم إضافة ${senderNum} لقائمة عدم الإزعاج بناءً على طلبه.`);
            }
        }
    });
}

// ================= الأوامر =================
async function pairAccount() {
    if (isRegistered()) {
        log(`✅ الحساب ${ACCOUNT.name} (+${ACCOUNT.phone}) مربوط بالفعل.`);
        return;
    }

    log(`▶ بدء ربط ${ACCOUNT.name} (+${ACCOUNT.phone})...`);
    try {
        const sock = await connectWithRestart(true);
        currentSock = sock;
        log(`✅ تم ربط ${ACCOUNT.name} بنجاح!`);
        await delay(1500);
        try { sock.end(); } catch (_) {}
        currentSock = null;
    } catch (e) {
        log(`❌ فشل الربط: ${e.message}`);
    }
}

function showStatus() {
    const numbers = loadNumbers();
    const state = loadState();
    const targets = state.targets || {};

    const sent = Object.values(targets).filter(t => t.status === 'sent').length;
    const skipped = Object.values(targets).filter(t => t.status === 'skipped').length;
    const failed = Object.values(targets).filter(t => t.status === 'failed').length;
    const remaining = numbers.filter(n => !targets[n] && !state.doNotContact.includes(n)).length;

    console.log('\n════════════════════════════════════════');
    console.log(`📱 الحساب: ${ACCOUNT.name} (+${ACCOUNT.phone})`);
    console.log(`🔗 الحالة: ${isRegistered() ? '🟢 مربوط' : '⚪ غير مربوط'}`);
    console.log(`📅 التاريخ: ${state.date}`);
    console.log(`🕒 ساعات العمل: ${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00`);
    console.log(`📊 رسائل اليوم: ${state.sentToday}/${CONFIG.limitPerDay}`);
    console.log(`📋 إجمالي الأرقام: ${numbers.length}`);
    console.log(`✅ تم الإرسال: ${sent}`);
    console.log(`⏭  مش على واتساب: ${skipped}`);
    console.log(`🚫 قائمة عدم الإزعاج: ${state.doNotContact.length}`);
    console.log(`❌ فشل: ${failed}`);
    console.log(`⏳ متبقي: ${remaining}`);
    console.log('════════════════════════════════════════\n');
}

async function runBroadcast(mode = 'run') {
    const isTest = mode === 'test';
    const isRetry = mode === 'retry';

    if (!isRegistered()) {
        console.error('❌ الحساب غير مربوط! اختر الربط أولاً (node index.js pair).');
        return;
    }

    if (!isTest && !isWithinWorkingHours()) {
        log(`🌙 خارج ساعات العمل (${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00). جرّب لاحقاً.`);
        return;
    }

    acquireLock();
    const numbers = loadNumbers();
    const state = loadState();
    const limit = isTest ? Math.min(CONFIG.testLimit, CONFIG.limitPerDay) : CONFIG.limitPerDay;

    if (state.sentToday >= limit) {
        log(`🛑 وصلت للحد اليومي (${state.sentToday}/${limit}). كمّل بكرة.`);
        releaseLock();
        return;
    }

    const queue = (isRetry
        ? numbers.filter(n => state.targets[n]?.status === 'failed')
        : numbers.filter(n => !state.targets[n])
    ).filter(n => !state.doNotContact.includes(n));

    log(`\n📋 الإجمالي: ${numbers.length} | قائمة التشغيل (${mode}): ${queue.length} | الحد اليومي: ${limit}`);
    if (queue.length === 0) {
        log('✅ لا توجد أرقام في قائمة التشغيل الحالية.');
        releaseLock();
        return;
    }

    let sock;
    try {
        console.log(`🔌 جاري الاتصال بـ ${ACCOUNT.name}...`);
        sock = await connectWithRestart(false);
        currentSock = sock;
        attachOptOutListener(sock, state);
        log(`✅ متصل وجاهز.`);
    } catch (e) {
        log(`❌ فشل الاتصال: ${e.message}`);
        releaseLock();
        return;
    }

    let consecutiveErrors = 0;
    let processed = 0;

    for (const num of queue) {
        if (isStopping) break;
        if (!isTest && !isWithinWorkingHours()) {
            log(`🌙 انتهت ساعات العمل — إيقاف آمن وحفظ التقدم.`);
            break;
        }
        if (state.sentToday >= limit) {
            log(`🛑 تم الوصول للحد اليومي (${state.sentToday}/${limit}).`);
            break;
        }
        if (state.doNotContact.includes(num)) continue;

        const jidInput = `${num}@s.whatsapp.net`;
        try {
            const [check] = await sock.onWhatsApp(jidInput);
            if (!check?.exists) {
                state.targets[num] = { status: 'skipped', at: new Date().toISOString() };
                saveState(state);
                processed++;
                consecutiveErrors = 0;
                log(`${num} ⏭ مش على واتساب`);
                await delay(rand(4, 8) * 1000);
                continue;
            }

            const targetJid = check.jid || jidInput;
            try {
                await sock.sendPresenceUpdate('composing', targetJid);
                await delay(rand(CONFIG.composingMinSec, CONFIG.composingMaxSec) * 1000);
            } catch (_) {}

            await sock.sendMessage(targetJid, { text: MESSAGE_TEXT });
            await sock.sendPresenceUpdate('paused', targetJid).catch(() => {});

            state.sentToday += 1;
            state.targets[num] = { status: 'sent', jid: targetJid, at: new Date().toISOString() };
            saveState(state);
            processed++;
            consecutiveErrors = 0;
            log(`${num} ✅ (${state.sentToday}/${limit}) | ${processed}/${queue.length}`);
        } catch (err) {
            consecutiveErrors += 1;
            log(`${num} ❌ ${err.message} (أخطاء متتالية: ${consecutiveErrors}/${CONFIG.maxConsecutiveErrors})`);

            if (/banned|blocked|forbidden|logged out|401|429/i.test(err.message)) {
                log(`🛑 تنبيه حرج من واتساب — إيقاف فوري لحماية الحساب!`);
                break;
            }

            state.targets[num] = { status: 'failed', error: err.message, at: new Date().toISOString() };
            saveState(state);

            if (consecutiveErrors >= CONFIG.maxConsecutiveErrors) {
                log(`🛑 إيقاف تلقائي بعد ${CONFIG.maxConsecutiveErrors} أخطاء متتالية لحفظ استقرار الحساب.`);
                break;
            }
        }

        if (isTest && processed >= CONFIG.testLimit) {
            log(`🧪 انتهى وضع التجربة (${CONFIG.testLimit} رسائل).`);
            break;
        }

        if (state.sentToday < limit && !isStopping) {
            const waitSec = rand(CONFIG.delayMinSec, CONFIG.delayMaxSec);
            process.stdout.write(`   ⏳ انتظار ${waitSec} ثانية...\r`);
            await delay(waitSec * 1000);
        }
    }

    log('\n✅ انتهت الجلسة.');
    try { sock.end(); } catch (_) {}
    currentSock = null;
    releaseLock();
}

// ================= القائمة التفاعلية =================
async function menu() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(res => rl.question(q, res));

    while (true) {
        console.log('\n╔══════════════════════════════════════╗');
        console.log('║      بوت تانية ثانوي أزهر v6.0      ║');
        console.log('║        01207309047 (حساب واحد)       ║');
        console.log('╠══════════════════════════════════════╣');
        console.log('║ 1) ربط الحساب (Pairing Code)         ║');
        console.log('║ 2) تجربة سريعة (5 رسائل فقط)         ║');
        console.log('║ 3) تشغيل الإرسال اليومي (حد 25)      ║');
        console.log('║ 4) إعادة محاولة الأرقام الفاشلة      ║');
        console.log('║ 5) عرض الحالة والتقدم                ║');
        console.log('║ 6) حذف الجلسة لإعادة الربط           ║');
        console.log('║ 7) خروج                              ║');
        console.log('╚══════════════════════════════════════╝');
        const choice = (await ask('👉 اختر رقم: ')).trim();

        if (choice === '1') { rl.close(); return pairAccount(); }
        if (choice === '2') { rl.close(); return runBroadcast('test'); }
        if (choice === '3') { rl.close(); return runBroadcast('run'); }
        if (choice === '4') { rl.close(); return runBroadcast('retry'); }
        if (choice === '5') { showStatus(); continue; }
        if (choice === '6') { resetAuth(); continue; }
        if (choice === '7') { rl.close(); process.exit(0); }
        console.log('❌ اختيار غير صحيح.');
    }
}

// ================= الإغلاق الآمن =================
function gracefulShutdown(signal) {
    if (isStopping) return;
    isStopping = true;
    log(`\n⏹ تم استلام ${signal} — إغلاق آمن...`);
    if (currentSock) {
        try { currentSock.end(); } catch (_) {}
    }
    releaseLock();
    process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

(async () => {
    const cmd = process.argv[2];
    if (cmd === 'pair') return pairAccount();
    if (cmd === 'reset') return resetAuth();
    if (cmd === 'test') return runBroadcast('test');
    if (cmd === 'run') return runBroadcast('run');
    if (cmd === 'retry') return runBroadcast('retry');
    if (cmd === 'status') return showStatus();
    return menu();
})();
