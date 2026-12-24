import makeWASocket, {
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    fetchLatestBaileysVersion,
    delay
} from '@whiskeysockets/baileys';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import readline from 'readline';

// ================= الإعدادات الافتراضية =================
const ACCOUNT = {
    id: 'acc1',
    name: 'الأساسي - مصري',
    phone: '201207309047'
};

const DEFAULT_CONFIG = {
    limitPerDay: 25,
    testLimit: 5,
    delayMinSec: 60,
    delayMaxSec: 120,
    composingMinSec: 2,
    composingMaxSec: 4,
    enableWorkingHours: false, // 24 ساعة
    workStartHour: 0,
    workEndHour: 24,
    checkOnWhatsApp: true,
    maxConsecutiveErrors: 3,
    pairMaxRestarts: 3,
    reconnectMaxAttempts: 3,
    connectTimeoutMs: 120000,
    numbersFile: 'numbers.txt',
    messageFile: 'message.txt'
};

const DEFAULT_MESSAGE =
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

const CONFIG_FILE = 'config.json';
const AUTH_DIR = 'auth';
const STATE_FILE = 'state.json';
const LOCK_FILE = 'bot.lock';
const LOG_FILE = 'bot.log';
const REPORT_FILE = 'report.txt';
const BACKUP_DIR = 'backups';
const START_TIME = Date.now();

function readCustomConfig() {
    if (!fs.existsSync(CONFIG_FILE)) return {};
    try {
        return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    } catch (err) {
        console.error(`⚠ تعذر قراءة ${CONFIG_FILE}: ${err.message}`);
        return {};
    }
}

function loadMessageText(filePath) {
    const file = filePath || DEFAULT_CONFIG.messageFile;
    if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, 'utf8').trim();
        if (text) return text;
    }
    const custom = readCustomConfig();
    return custom.messageText || DEFAULT_MESSAGE;
}

const initialCustom = readCustomConfig();
const CONFIG = { ...DEFAULT_CONFIG, ...initialCustom };
CONFIG.messageText = loadMessageText(CONFIG.messageFile);

function saveConfigPatch(patch) {
    const current = readCustomConfig();
    const updated = { ...DEFAULT_CONFIG, ...current, ...patch };
    atomicWrite(CONFIG_FILE, JSON.stringify(updated, null, 2) + '\n');
    Object.assign(CONFIG, updated);
    CONFIG.messageText = loadMessageText(CONFIG.messageFile);
}

const logger = pino({ level: 'silent' });
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const todayStr = () => new Date().toISOString().slice(0, 10);

fs.mkdirSync(AUTH_DIR, { recursive: true });

let isStopping = false;
let isPaused = false;
let currentMode = 'idle';
let sessionCtx = { sock: null, alive: false, reconnecting: false };
const botReplyIds = new Set();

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

function formatUptime() {
    const sec = Math.floor((Date.now() - START_TIME) / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}س ${m}د ${s}ث`;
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
    if (!fs.existsSync(CONFIG.numbersFile)) return [];
    return [...new Set(
        fs.readFileSync(CONFIG.numbersFile, 'utf8')
            .split(/\r?\n/)
            .map(s => s.replace(/\D/g, ''))
            .filter(s => s.length >= 10 && s.length <= 15)
    )];
}

function cleanPhone(raw) {
    const num = String(raw || '').replace(/\D/g, '');
    return num.length >= 10 && num.length <= 15 ? num : null;
}

function addNumber(raw) {
    const num = cleanPhone(raw);
    if (!num) return { ok: false, msg: '❌ رقم غير صالح. مثال: `add 2010XXXXXXXX`' };
    const existing = loadNumbers();
    if (existing.includes(num)) return { ok: true, msg: `ℹ️ الرقم \`${num}\` موجود بالفعل.` };
    fs.appendFileSync(CONFIG.numbersFile, `\n${num}`, 'utf8');
    log(`✅ تم إضافة الرقم ${num} إلى ${CONFIG.numbersFile}.`);
    return { ok: true, msg: `✅ تمت إضافة الرقم \`${num}\` بنجاح.` };
}

function blockNumber(raw) {
    const num = cleanPhone(raw);
    if (!num) return { ok: false, msg: '❌ رقم غير صالح. مثال: `block 2010XXXXXXXX`' };
    const state = loadState();
    if (!state.doNotContact.includes(num)) {
        state.doNotContact.push(num);
        saveState(state);
        log(`🚫 تم إضافة ${num} لقائمة عدم الإزعاج.`);
        return { ok: true, msg: `🚫 تمت إضافة \`${num}\` لقائمة عدم الإزعاج.` };
    }
    return { ok: true, msg: `ℹ️ الرقم \`${num}\` موجود بالفعل في القائمة.` };
}

function unblockNumber(raw) {
    const num = cleanPhone(raw);
    if (!num) return { ok: false, msg: '❌ رقم غير صالح. مثال: `unopt 2010XXXXXXXX`' };
    const state = loadState();
    const before = state.doNotContact.length;
    state.doNotContact = state.doNotContact.filter(n => n !== num);
    if (state.doNotContact.length !== before) {
        saveState(state);
        log(`✅ تم إزالة ${num} من قائمة عدم الإزعاج.`);
        return { ok: true, msg: `✅ تمت إزالة \`${num}\` من قائمة عدم الإزعاج.` };
    }
    return { ok: true, msg: `ℹ️ الرقم \`${num}\` غير موجود في القائمة.` };
}

function clearFailedTargets() {
    const state = loadState();
    let count = 0;
    for (const [num, info] of Object.entries(state.targets)) {
        if (info?.status === 'failed') {
            delete state.targets[num];
            count++;
        }
    }
    saveState(state);
    log(`♻ تم مسح حالة الفشل عن ${count} رقم.`);
    return `♻️ تم مسح حالة الفشل عن *${count}* رقم (جاهزون لإعادة المحاولة).`;
}

function setDailyLimit(raw) {
    const val = parseInt(String(raw || '').trim(), 10);
    if (!Number.isInteger(val) || val < 1 || val > 500) {
        return { ok: false, msg: '❌ أدخل رقماً بين 1 و 500.\nمثال: `limit 30`' };
    }
    saveConfigPatch({ limitPerDay: val });
    log(`✅ تم تغيير الحد اليومي إلى ${val} رسالة/يوم.`);
    return { ok: true, msg: `✅ تم تحديث الحد اليومي إلى *${val}* رسالة/يوم وحفظه تلقائياً.` };
}

function setDelayRange(minRaw, maxRaw) {
    const min = parseInt(String(minRaw || '').trim(), 10);
    const max = parseInt(String(maxRaw || '').trim(), 10);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 5 || max < min) {
        return { ok: false, msg: '❌ قيم غير صالحة.\nمثال: `delay 45 90`' };
    }
    saveConfigPatch({ delayMinSec: min, delayMaxSec: max });
    log(`✅ تم تغيير الفاصل الزمني إلى ${min}–${max} ثانية.`);
    return { ok: true, msg: `⏱️ تم تحديث الفاصل الزمني إلى *${min}–${max}* ثانية.` };
}

function createBackup() {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dir = path.join(BACKUP_DIR, stamp);
    fs.mkdirSync(dir, { recursive: true });
    let copied = 0;
    for (const f of [STATE_FILE, CONFIG_FILE, CONFIG.numbersFile, CONFIG.messageFile]) {
        if (fs.existsSync(f)) {
            fs.copyFileSync(f, path.join(dir, path.basename(f)));
            copied++;
        }
    }
    log(`💾 تم إنشاء نسخة احتياطية (${copied} ملفات) في: ${dir}`);
    return `💾 تم حفظ نسخة احتياطية (*${copied}* ملفات)\n📁 \`${dir}\``;
}

function getSummary() {
    const numbers = loadNumbers();
    const state = loadState();
    const targets = state.targets || {};

    const sent = Object.values(targets).filter(t => t.status === 'sent').length;
    const skipped = Object.values(targets).filter(t => t.status === 'skipped').length;
    const failed = Object.values(targets).filter(t => t.status === 'failed').length;
    const remaining = numbers.filter(n => !targets[n] && !state.doNotContact.includes(n)).length;

    return { numbers, state, sent, skipped, failed, remaining };
}

function isWithinWorkingHours() {
    if (!CONFIG.enableWorkingHours) return true;
    const hour = new Date().getHours();
    return hour >= CONFIG.workStartHour && hour < CONFIG.workEndHour;
}

function msUntilTomorrow() {
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 1, 0);
    return Math.max(60000, tomorrow.getTime() - now.getTime());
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
        console.log('ℹ لا توجد جلسة محفوظة حالياً.');
    }
}

// ================= نصوص لوحة التحكم (واتساب) =================
function buildMenuCard() {
    const { numbers, state, sent, remaining } = getSummary();
    const runState = isPaused ? '⏸️ متوقف مؤقتاً' : `🟢 نشط (${currentMode})`;
    const hoursLabel = CONFIG.enableWorkingHours
        ? `${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00`
        : '24 ساعة';

    return (
        `┏━━━━━━━━━━━━━━━━━━━━┓\n` +
        `┃  ⚡ *لوحة تحكم البوت v10*  ┃\n` +
        `┗━━━━━━━━━━━━━━━━━━━━┛\n` +
        `📱 *الحساب:* +${ACCOUNT.phone}\n` +
        `🚦 *الحالة:* ${runState}\n` +
        `⏱️ *مدة التشغيل:* ${formatUptime()}\n` +
        `📊 *اليوم:* ${state.sentToday}/${CONFIG.limitPerDay}  |  *المتبقي:* ${remaining}\n` +
        `✅ *تم:* ${sent}  |  *الإجمالي:* ${numbers.length}\n` +
        `🕒 *ساعات العمل:* ${hoursLabel}\n` +
        `──────────────────────\n` +
        `🎛️ *أوامر التحكم الفوري:*\n` +
        `▸ \`status\` — إحصائيات تفصيلية\n` +
        `▸ \`pause\` — إيقاف الإرسال مؤقتاً\n` +
        `▸ \`resume\` — استئناف الإرسال\n` +
        `▸ \`ping\` — فحص اتصال البوت\n\n` +
        `⚙️ *أوامر الإعدادات:*\n` +
        `▸ \`limit 30\` — تغيير الحد اليومي\n` +
        `▸ \`delay 45 90\` — تغيير الانتظار (ث)\n` +
        `▸ \`config\` — عرض الإعدادات الحالية\n\n` +
        `📋 *إدارة الأرقام والملفات:*\n` +
        `▸ \`add 2010...\` — إضافة رقم\n` +
        `▸ \`block 2010...\` — حظر رقم محلياً\n` +
        `▸ \`unopt 2010...\` — إزالة من الإيقاف\n` +
        `▸ \`optout\` — قائمة عدم الإزعاج\n` +
        `▸ \`clearfailed\` — تصفير الفاشلين\n` +
        `▸ \`report\` — تقرير كامل\n` +
        `▸ \`backup\` — نسخة احتياطية\n` +
        `──────────────────────\n` +
        `💡 _اكتب أي أمر مباشرة هنا في محادثة نفسك._`
    );
}

function buildStatusCard() {
    const { numbers, state, sent, skipped, failed, remaining } = getSummary();
    const runState = isPaused ? '⏸️ متوقف مؤقتاً' : `🟢 نشط (${currentMode})`;
    const pct = numbers.length ? Math.round(((sent + skipped) / numbers.length) * 100) : 0;

    return (
        `📊 *تقرير الحالة التفصيلي*\n` +
        `──────────────────────\n` +
        `🚦 الحالة: *${runState}*\n` +
        `📅 التاريخ: \`${state.date}\`\n` +
        `⏱️ وقت التشغيل: ${formatUptime()}\n` +
        `📈 التقدم العام: *${pct}%*\n` +
        `──────────────────────\n` +
        `📋 إجمالي الأرقام: *${numbers.length}*\n` +
        `✅ تم الإرسال: *${sent}*\n` +
        `📤 رسائل اليوم: *${state.sentToday}/${CONFIG.limitPerDay}*\n` +
        `⏭️ مش على واتساب: *${skipped}*\n` +
        `❌ فاشلة: *${failed}*\n` +
        `🚫 عدم إزعاج: *${state.doNotContact.length}*\n` +
        `⏳ متبقي: *${remaining}*\n` +
        `──────────────────────`
    );
}

function buildConfigCard() {
    const hoursLabel = CONFIG.enableWorkingHours
        ? `${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00`
        : '24 ساعة (مستمر)';
    const msgSrc = fs.existsSync(CONFIG.messageFile) ? CONFIG.messageFile : 'النص الافتراضي';
    return (
        `⚙️ *الإعدادات الحالية*\n` +
        `──────────────────────\n` +
        `▸ الحد اليومي: *${CONFIG.limitPerDay}* رسالة\n` +
        `▸ حد التجربة: *${CONFIG.testLimit}* رسائل\n` +
        `▸ الفاصل الزمني: *${CONFIG.delayMinSec}–${CONFIG.delayMaxSec}* ثانية\n` +
        `▸ ساعات العمل: *${hoursLabel}*\n` +
        `▸ فحص onWhatsApp: *${CONFIG.checkOnWhatsApp ? 'مفعّل' : 'موقوف'}*\n` +
        `▸ حد الأخطاء المتتالية: *${CONFIG.maxConsecutiveErrors}*\n` +
        `▸ مصدر الرسالة: \`${msgSrc}\`\n` +
        `──────────────────────`
    );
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
            log('🔄 تم استلام كود 515 — جاري إعادة الفتح لإكمال الاتصال...');
            try { sock.end(); } catch (_) {}
            await delay(1200);
            sock = await openSocket(false);
        }
    }
    try { sock.end(); } catch (_) {}
    throw new Error('تجاوز الحد الأقصى لمحاولات إعادة الفتح بعد 515');
}

function isSelfChat(sock, remoteJid) {
    if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') return false;
    const chatUser = remoteJid.split('@')[0].split(':')[0];
    const myId = (sock.user?.id || '').split('@')[0].split(':')[0];
    const myLid = (sock.user?.lid || '').split('@')[0].split(':')[0];
    return (
        chatUser === ACCOUNT.phone ||
        (myId && chatUser === myId) ||
        (myLid && chatUser === myLid)
    );
}

async function sendPanelReply(sock, jid, text) {
    try {
        const sent = await sock.sendMessage(jid, { text });
        if (sent?.key?.id) {
            botReplyIds.add(sent.key.id);
            if (botReplyIds.size > 200) {
                const first = botReplyIds.values().next().value;
                botReplyIds.delete(first);
            }
        }
    } catch (e) {
        log(`⚠ فشل إرسال رد لوحة التحكم: ${e.message}`);
    }
}

async function handleSelfCommand(sock, jid, rawText) {
    const clean = rawText.trim().replace(/^[./!]/, '');
    const parts = clean.split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const arg1 = parts[1];
    const arg2 = parts[2];

    if (['menu', 'help', 'القائمة', 'اوامر', 'أوامر'].includes(cmd)) {
        return sendPanelReply(sock, jid, buildMenuCard());
    }
    if (['status', 'stat', 'حالة', 'الحالة'].includes(cmd)) {
        return sendPanelReply(sock, jid, buildStatusCard());
    }
    if (['report', 'تقرير'].includes(cmd)) {
        exportReport();
        return sendPanelReply(sock, jid, buildStatusCard() + `\n💾 تم حفظ نسخة في \`${REPORT_FILE}\``);
    }
    if (['config', 'اعدادات', 'إعدادات'].includes(cmd)) {
        return sendPanelReply(sock, jid, buildConfigCard());
    }
    if (['ping', 'فحص'].includes(cmd)) {
        return sendPanelReply(sock, jid, `🟢 *البوت شغال ومتصل*\n⏱️ مدة التشغيل: ${formatUptime()}\n🚦 الوضع: ${isPaused ? 'متوقف مؤقتاً' : currentMode}`);
    }
    if (['pause', 'ايقاف', 'إيقاف'].includes(cmd)) {
        isPaused = true;
        log('⏸️ تم إيقاف الإرسال مؤقتاً من لوحة تحكم واتساب.');
        return sendPanelReply(sock, jid, '⏸️ *تم إيقاف الإرسال مؤقتاً.*\nأرسل `resume` للاستئناف في أي وقت.');
    }
    if (['resume', 'استئناف', 'تشغيل'].includes(cmd)) {
        isPaused = false;
        log('▶️ تم استئناف الإرسال من لوحة تحكم واتساب.');
        return sendPanelReply(sock, jid, '▶️ *تم استئناف الإرسال بنجاح.*');
    }
    if (['limit', 'حد'].includes(cmd)) {
        const res = setDailyLimit(arg1);
        return sendPanelReply(sock, jid, res.msg);
    }
    if (['delay', 'انتظار'].includes(cmd)) {
        const res = setDelayRange(arg1, arg2);
        return sendPanelReply(sock, jid, res.msg);
    }
    if (['add', 'اضف', 'أضف'].includes(cmd)) {
        const res = addNumber(arg1);
        return sendPanelReply(sock, jid, res.msg);
    }
    if (['block', 'حظر'].includes(cmd)) {
        const res = blockNumber(arg1);
        return sendPanelReply(sock, jid, res.msg);
    }
    if (['unopt', 'سماح'].includes(cmd)) {
        const res = unblockNumber(arg1);
        return sendPanelReply(sock, jid, res.msg);
    }
    if (['optout', 'المستبعدين'].includes(cmd)) {
        const state = loadState();
        if (state.doNotContact.length === 0) {
            return sendPanelReply(sock, jid, 'ℹ️ قائمة عدم الإزعاج فارغة حالياً.');
        }
        const preview = state.doNotContact.slice(0, 30).map(n => `• \`${n}\``).join('\n');
        return sendPanelReply(sock, jid, `🚫 *قائمة عدم الإزعاج (${state.doNotContact.length}):*\n${preview}`);
    }
    if (['clearfailed', 'clear-failed'].includes(cmd)) {
        const msg = clearFailedTargets();
        return sendPanelReply(sock, jid, msg);
    }
    if (['backup', 'نسخة'].includes(cmd)) {
        const msg = createBackup();
        return sendPanelReply(sock, jid, msg);
    }
}

function attachMessageHandlers(sock, state) {
    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages || []) {
            if (!msg.message) continue;
            if (msg.key?.id && botReplyIds.has(msg.key.id)) continue;

            const jid = msg.key?.remoteJid || '';
            if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') continue;

            const text = (
                msg.message.conversation ||
                msg.message.extendedTextMessage?.text ||
                ''
            ).trim();
            if (!text) continue;

            // لوحة تحكم الواتساب (مراسلة نفسك)
            if (msg.key?.fromMe && isSelfChat(sock, jid)) {
                await handleSelfCommand(sock, jid, text);
                continue;
            }

            // مستمع عدم الإزعاج للرسائل الواردة من الآخرين
            if (!msg.key?.fromMe) {
                const lower = text.toLowerCase();
                if (OPT_OUT_WORDS.some(w => lower === w.toLowerCase())) {
                    const senderNum = jid.split('@')[0].replace(/\D/g, '');
                    if (senderNum && !state.doNotContact.includes(senderNum)) {
                        state.doNotContact.push(senderNum);
                        saveState(state);
                        log(`🚫 تم إضافة ${senderNum} لقائمة عدم الإزعاج بناءً على طلبه.`);
                    }
                }
            }
        }
    });
}

function attachAutoReconnect(state) {
    if (!sessionCtx.sock) return;
    sessionCtx.sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
        if (connection !== 'close' || isStopping || !sessionCtx.alive || sessionCtx.reconnecting) {
            return;
        }

        const code = lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.loggedOut || code === 401) {
            sessionCtx.alive = false;
            log('🛑 تم تسجيل الخروج من الحساب (401) — إيقاف الجلسة.');
            return;
        }

        sessionCtx.reconnecting = true;
        log(`⚠ انقطع الاتصال (كود: ${code}) — جاري إعادة التوصيل...`);

        let ok = false;
        for (let attempt = 1; attempt <= CONFIG.reconnectMaxAttempts; attempt++) {
            if (isStopping) break;
            await delay(attempt * 5000);
            try {
                const newSock = await connectWithRestart(false);
                sessionCtx.sock = newSock;
                sessionCtx.reconnecting = false;
                attachMessageHandlers(newSock, state);
                attachAutoReconnect(state);
                log(`✅ تم إعادة الاتصال بنجاح (محاولة ${attempt}).`);
                ok = true;
                break;
            } catch (e) {
                log(`⚠ فشل إعادة الاتصال (${attempt}/${CONFIG.reconnectMaxAttempts}): ${e.message}`);
            }
        }

        if (!ok) {
            sessionCtx.reconnecting = false;
            sessionCtx.alive = false;
            log('❌ فشل كل محاولات إعادة الاتصال.');
        }
    });
}

// ================= الأوامر والتقارير =================
async function pairAccount() {
    if (isRegistered()) {
        log(`✅ الحساب ${ACCOUNT.name} (+${ACCOUNT.phone}) مربوط بالفعل.`);
        return;
    }

    log(`▶ بدء ربط ${ACCOUNT.name} (+${ACCOUNT.phone})...`);
    try {
        const sock = await connectWithRestart(true);
        sessionCtx.sock = sock;
        log(`✅ تم ربط ${ACCOUNT.name} بنجاح!`);
        await delay(1500);
        try { sock.end(); } catch (_) {}
        sessionCtx.sock = null;
    } catch (e) {
        log(`❌ فشل الربط: ${e.message}`);
    }
}

function showStatus() {
    const { numbers, state, sent, skipped, failed, remaining } = getSummary();
    const hoursLabel = CONFIG.enableWorkingHours
        ? `${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00`
        : '24 ساعة (مستمر)';

    console.log('\n════════════════════════════════════════');
    console.log(`📱 الحساب: ${ACCOUNT.name} (+${ACCOUNT.phone})`);
    console.log(`🔗 الحالة: ${isRegistered() ? '🟢 مربوط' : '⚪ غير مربوط'}`);
    console.log(`📅 التاريخ: ${state.date}`);
    console.log(`🕒 ساعات العمل: ${hoursLabel}`);
    console.log(`📊 رسائل اليوم: ${state.sentToday}/${CONFIG.limitPerDay}`);
    console.log(`⏱ الفاصل: ${CONFIG.delayMinSec}–${CONFIG.delayMaxSec} ثانية`);
    console.log(`📋 إجمالي الأرقام: ${numbers.length}`);
    console.log(`✅ تم الإرسال: ${sent}`);
    console.log(`⏭  مش على واتساب: ${skipped}`);
    console.log(`🚫 قائمة عدم الإزعاج: ${state.doNotContact.length}`);
    console.log(`❌ فشل: ${failed}`);
    console.log(`⏳ متبقي: ${remaining}`);
    console.log('════════════════════════════════════════\n');
}

function exportReport() {
    const { numbers, state, sent, skipped, failed, remaining } = getSummary();
    const lines = [
        `تقرير بوت تانية ثانوي أزهر (${todayStr()})`,
        '========================================',
        `الحساب: ${ACCOUNT.name} (+${ACCOUNT.phone})`,
        `إجمالي الأرقام: ${numbers.length}`,
        `تم الإرسال: ${sent}`,
        `رسائل اليوم: ${state.sentToday}/${CONFIG.limitPerDay}`,
        `الفاصل الزمني: ${CONFIG.delayMinSec}–${CONFIG.delayMaxSec} ثانية`,
        `مش على واتساب: ${skipped}`,
        `فشل: ${failed}`,
        `عدم إزعاج (opt-out): ${state.doNotContact.length}`,
        `متبقي: ${remaining}`,
        '========================================'
    ];
    fs.writeFileSync(REPORT_FILE, lines.join('\n') + '\n', 'utf8');
    console.log(`✅ تم حفظ التقرير في ${REPORT_FILE}`);
}

function showOptOut() {
    const state = loadState();
    if (state.doNotContact.length === 0) {
        console.log('ℹ قائمة عدم الإزعاج فارغة حالياً.');
        return;
    }
    console.log(`🚫 الأرقام التي طلبت الإيقاف (${state.doNotContact.length}):`);
    state.doNotContact.forEach(n => console.log(`   • ${n}`));
}

async function waitWhileReconnecting() {
    while (sessionCtx.reconnecting && !isStopping) {
        await delay(1000);
    }
}

async function runPanelOnly() {
    if (!isRegistered()) {
        console.error('❌ الحساب غير مربوط! نفّذ: node index.js pair');
        return;
    }
    acquireLock();
    currentMode = 'panel';
    const state = loadState();
    try {
        const sock = await connectWithRestart(false);
        sessionCtx = { sock, alive: true, reconnecting: false };
        attachMessageHandlers(sock, state);
        attachAutoReconnect(state);
        log('🎛️ لوحة تحكم الواتساب شغالة الآن! افتح شات نفسك واكتب: menu');
        while (!isStopping && sessionCtx.alive) {
            await delay(5000);
        }
    } catch (e) {
        log(`❌ فشل تشغيل لوحة التحكم: ${e.message}`);
    } finally {
        releaseLock();
    }
}

async function runBroadcast(mode = 'run') {
    const isTest = mode === 'test';
    const isRetry = mode === 'retry';

    if (!isRegistered()) {
        console.error('❌ الحساب غير مربوط! نفّذ: node index.js pair');
        return;
    }

    if (!isTest && !isWithinWorkingHours()) {
        log(`🌙 خارج ساعات العمل (${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00).`);
        return;
    }

    acquireLock();
    currentMode = mode;
    CONFIG.messageText = loadMessageText(CONFIG.messageFile);
    const numbers = loadNumbers();
    const state = loadState();
    const limit = isTest ? Math.min(CONFIG.testLimit, CONFIG.limitPerDay) : CONFIG.limitPerDay;

    if (state.sentToday >= limit) {
        log(`🛑 وصلت للحد اليومي (${state.sentToday}/${limit}).`);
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

    try {
        console.log(`🔌 جاري الاتصال بـ ${ACCOUNT.name}...`);
        const sock = await connectWithRestart(false);
        sessionCtx = { sock, alive: true, reconnecting: false };
        attachMessageHandlers(sock, state);
        attachAutoReconnect(state);
        log('✅ متصل وجاهز! (اكتب menu في شات نفسك للتحكم)');
    } catch (e) {
        log(`❌ فشل الاتصال: ${e.message}`);
        releaseLock();
        return;
    }

    let checkOnWhatsAppEnabled = CONFIG.checkOnWhatsApp;
    let consecutiveErrors = 0;
    let processed = 0;

    for (const num of queue) {
        while (isPaused && !isStopping && sessionCtx.alive) {
            await delay(2000);
        }
        if (isStopping || !sessionCtx.alive) break;
        await waitWhileReconnecting();
        if (isStopping || !sessionCtx.alive) break;

        if (!isTest && !isWithinWorkingHours()) {
            log('🌙 انتهت ساعات العمل — إيقاف آمن وحفظ التقدم.');
            break;
        }
        const activeLimit = isTest ? Math.min(CONFIG.testLimit, CONFIG.limitPerDay) : CONFIG.limitPerDay;
        if (state.sentToday >= activeLimit) {
            log(`🛑 تم الوصول للحد اليومي (${state.sentToday}/${activeLimit}).`);
            break;
        }
        if (state.doNotContact.includes(num)) continue;

        const jidInput = `${num}@s.whatsapp.net`;
        let targetJid = jidInput;
        let step = 'init';

        try {
            if (checkOnWhatsAppEnabled) {
                step = 'onWhatsApp';
                try {
                    const res = await sessionCtx.sock.onWhatsApp(num);
                    const check = Array.isArray(res) ? res[0] : null;
                    if (!check?.exists) {
                        state.targets[num] = { status: 'skipped', at: new Date().toISOString() };
                        saveState(state);
                        processed++;
                        consecutiveErrors = 0;
                        log(`${num} ⏭ مش على واتساب`);
                        await delay(rand(4, 8) * 1000);
                        continue;
                    }
                    targetJid = check.jid || jidInput;
                } catch (checkErr) {
                    const msg = checkErr?.message || String(checkErr);
                    if (/bad-request|400/i.test(msg)) {
                        checkOnWhatsAppEnabled = false;
                        log('⚠ onWhatsApp أرجعت bad-request — سيتم تخطي الفحص تلقائياً والإرسال مباشرة.');
                    } else {
                        throw checkErr;
                    }
                }
            }

            try {
                await sessionCtx.sock.sendPresenceUpdate('composing', targetJid);
                await delay(rand(CONFIG.composingMinSec, CONFIG.composingMaxSec) * 1000);
            } catch (_) {}

            step = 'sendMessage';
            await sessionCtx.sock.sendMessage(targetJid, { text: CONFIG.messageText });
            await sessionCtx.sock.sendPresenceUpdate('paused', targetJid).catch(() => {});

            state.sentToday += 1;
            state.targets[num] = { status: 'sent', jid: targetJid, at: new Date().toISOString() };
            saveState(state);
            processed++;
            consecutiveErrors = 0;
            log(`${num} ✅ (${state.sentToday}/${activeLimit}) | ${processed}/${queue.length}`);
        } catch (err) {
            consecutiveErrors += 1;
            const code = err?.output?.statusCode || err?.data?.statusCode || '';
            const codeText = code ? ` (${code})` : '';
            log(`${num} ❌ [${step}] ${err.message}${codeText} (أخطاء متتالية: ${consecutiveErrors}/${CONFIG.maxConsecutiveErrors})`);

            if (/banned|blocked|forbidden|logged out|401|429/i.test(`${err.message} ${code}`)) {
                log('🛑 تنبيه حرج من واتساب — إيقاف فوري لحماية الحساب!');
                break;
            }

            state.targets[num] = { status: 'failed', step, error: err.message, at: new Date().toISOString() };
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

        if (state.sentToday < activeLimit && !isStopping && sessionCtx.alive) {
            const waitSec = rand(CONFIG.delayMinSec, CONFIG.delayMaxSec);
            process.stdout.write(`   ⏳ انتظار ${waitSec} ثانية...\r`);
            await delay(waitSec * 1000);
        }
    }

    log('\n✅ انتهت الجلسة.');
    currentMode = 'idle';
    sessionCtx.alive = false;
    if (sessionCtx.sock) {
        try { sessionCtx.sock.end(); } catch (_) {}
        sessionCtx.sock = null;
    }
    releaseLock();
}

async function runDaemon() {
    log('🔄 بدء وضع التشغيل المستمر 24 ساعة (daemon) مع لوحة تحكم واتساب...');
    while (!isStopping) {
        await runBroadcast('run');
        if (isStopping) break;
        const { remaining, state } = getSummary();
        if (remaining === 0) {
            log('🎉 تمت معالجة كل الأرقام! سيفحص مجدداً بعد ساعة.');
            await delay(3600000);
        } else if (state.sentToday >= CONFIG.limitPerDay) {
            const waitMs = msUntilTomorrow();
            log(`⏳ انتهى الحد اليومي (${state.sentToday}/${CONFIG.limitPerDay}). الانتظار ${Math.round(waitMs / 60000)} دقيقة حتى اليوم الجديد...`);
            await delay(waitMs);
        } else {
            log('⏳ إعادة المحاولة بعد 30 دقيقة...');
            await delay(1800000);
        }
    }
}

// ================= القائمة التفاعلية =================
async function menu() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(res => rl.question(q, res));

    while (true) {
        console.log('\n╔══════════════════════════════════════╗');
        console.log('║      بوت تانية ثانوي أزهر v10.0     ║');
        console.log(`║  01207309047 | حد: ${String(CONFIG.limitPerDay).padEnd(3)} | Self-Panel  ║`);
        console.log('╠══════════════════════════════════════╣');
        console.log('║ 1) ربط الحساب (Pairing Code)         ║');
        console.log('║ 2) تجربة سريعة                       ║');
        console.log('║ 3) تشغيل الإرسال اليومي              ║');
        console.log('║ 4) تشغيل مستمر 24 ساعة (daemon)      ║');
        console.log('║ 5) لوحة تحكم واتساب فقط (panel)      ║');
        console.log('║ 6) إعادة محاولة الأرقام الفاشلة      ║');
        console.log('║ 7) تغيير الحد اليومي للرسائل         ║');
        console.log('║ 8) تغيير الفاصل الزمني (ثانية)       ║');
        console.log('║ 9) عرض الحالة والتقدم                ║');
        console.log('║ 10) تصدير تقرير (report.txt)         ║');
        console.log('║ 11) إنشاء نسخة احتياطية (backup)     ║');
        console.log('║ 12) عرض قائمة عدم الإزعاج            ║');
        console.log('║ 13) مسح حالة الفشل عن الأرقام        ║');
        console.log('║ 14) حذف الجلسة لإعادة الربط          ║');
        console.log('║ 0) خروج                              ║');
        console.log('╚══════════════════════════════════════╝');
        const choice = (await ask('👉 اختر رقم: ')).trim();

        if (choice === '1') { rl.close(); return pairAccount(); }
        if (choice === '2') { rl.close(); return runBroadcast('test'); }
        if (choice === '3') { rl.close(); return runBroadcast('run'); }
        if (choice === '4') { rl.close(); return runDaemon(); }
        if (choice === '5') { rl.close(); return runPanelOnly(); }
        if (choice === '6') { rl.close(); return runBroadcast('retry'); }
        if (choice === '7') {
            const val = await ask(`👉 الحد اليومي الجديد (الحالي ${CONFIG.limitPerDay}): `);
            console.log(setDailyLimit(val).msg);
            continue;
        }
        if (choice === '8') {
            const minV = await ask(`👉 أقل انتظار بالثواني (الحالي ${CONFIG.delayMinSec}): `);
            const maxV = await ask(`👉 أكبر انتظار بالثواني (الحالي ${CONFIG.delayMaxSec}): `);
            console.log(setDelayRange(minV, maxV).msg);
            continue;
        }
        if (choice === '9') { showStatus(); continue; }
        if (choice === '10') { exportReport(); continue; }
        if (choice === '11') { console.log(createBackup()); continue; }
        if (choice === '12') { showOptOut(); continue; }
        if (choice === '13') { console.log(clearFailedTargets()); continue; }
        if (choice === '14') { resetAuth(); continue; }
        if (choice === '0') { rl.close(); process.exit(0); }
        console.log('❌ اختيار غير صحيح.');
    }
}

// ================= الإغلاق الآمن =================
function gracefulShutdown(signal) {
    if (isStopping) return;
    isStopping = true;
    sessionCtx.alive = false;
    log(`\n⏹ تم استلام ${signal} — إغلاق آمن...`);
    if (sessionCtx.sock) {
        try { sessionCtx.sock.end(); } catch (_) {}
    }
    releaseLock();
    process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

(async () => {
    const [cmd, arg1, arg2] = process.argv.slice(2);
    if (cmd === 'pair') return pairAccount();
    if (cmd === 'reset') return resetAuth();
    if (cmd === 'test') return runBroadcast('test');
    if (cmd === 'run') return runBroadcast('run');
    if (cmd === 'daemon') return runDaemon();
    if (cmd === 'panel') return runPanelOnly();
    if (cmd === 'retry') return runBroadcast('retry');
    if (cmd === 'status') return showStatus();
    if (cmd === 'config') return console.log(buildConfigCard());
    if (cmd === 'report') return exportReport();
    if (cmd === 'backup') return console.log(createBackup());
    if (cmd === 'optout') return showOptOut();
    if (cmd === 'clear-failed') return console.log(clearFailedTargets());
    if (cmd === 'limit') return console.log(setDailyLimit(arg1).msg);
    if (cmd === 'delay') return console.log(setDelayRange(arg1, arg2).msg);
    if (cmd === 'add') return console.log(addNumber(arg1).msg);
    if (cmd === 'block') return console.log(blockNumber(arg1).msg);
    if (cmd === 'unopt') return console.log(unblockNumber(arg1).msg);
    return menu();
})();
