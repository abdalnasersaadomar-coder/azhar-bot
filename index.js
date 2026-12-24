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

// ================= ألوان Termux =================
const C = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    cyan: '\x1b[36m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
    magenta: '\x1b[35m',
    blue: '\x1b[34m',
    gray: '\x1b[90m'
};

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
    "ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري.\n\n" +
    "🎓 جروب تانية ثانوي أزهر\n\n" +
    "🔗 رابط الانضمام للجروب:\n" +
    "https://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n" +
    "(إذا لا ترغب في استلام رسائل أخرى، أرسل كلمة: إيقاف)";

const DEFAULT_RULES =
    "📜 *قوانين الجروب*\n" +
    "1️⃣ الاحترام المتبادل بين جميع الطلاب.\n" +
    "2️⃣ الالتزام بالمحتوى التعليمي والدراسي.\n" +
    "3️⃣ منع الإعلانات والروابط العشوائية.\n" +
    "4️⃣ عدم التكرار أو إزعاج الأعضاء.";

const DEFAULT_WELCOME =
    "أهلاً بك يا {user} في *{group}* 🌹\n" +
    "نتمنى لك رحلة دراسية موفقة!\n" +
    "اكتب `!menu` لعرض الأوامر والألعاب أو `!rules` للقوانين.";

const OPT_OUT_WORDS = ['إيقاف', 'ايقاف', 'إلغاء', 'الغاء', 'وقف', 'لا', 'stop', 'unsubscribe'];

// ================= بيانات الألعاب والأذكار =================
const TRIVIA_BANK = [
    { q: 'ما هي أطول سورة في القرآن الكريم؟', a: ['البقرة', 'سورة البقرة'] },
    { q: 'كم عدد سور القرآن الكريم؟', a: ['114', '١١٤'] },
    { q: 'ما هي عاصمة مصر؟', a: ['القاهرة'] },
    { q: 'كم عدد أركان الإسلام؟', a: ['5', '٥', 'خمسة'] },
    { q: 'من هو مؤلف كتاب "الأجرومية" في النحو؟', a: ['ابن آجروم', 'ابن اجروم'] },
    { q: 'ما هي أكبر قارة في العالم؟', a: ['آسيا', 'اسيا'] },
    { q: 'ما هو الرمز الكيميائي للماء؟', a: ['h2o'] },
    { q: 'كم عدد أركان الإيمان؟', a: ['6', '٦', 'ستة'] },
    { q: 'ما هي السورة التي لا تبدأ بالبسملة؟', a: ['التوبة', 'سورة التوبة'] },
    { q: 'من هو أول الخلفاء الراشدين؟', a: ['أبو بكر', 'ابو بكر', 'أبو بكر الصديق', 'ابو بكر الصديق'] },
    { q: 'كم عدد الكواكب في المجموعة الشمسية؟', a: ['8', '٨', 'ثمانية'] },
    { q: 'ما هو العنصر الكيميائي الذي رمزه Fe؟', a: ['الحديد', 'حديد'] },
    { q: 'في أي سنة هجرية كانت غزوة بدر؟', a: ['2', '٢', 'الثانية'] },
    { q: 'ما هو أقرب كوكب للشمس؟', a: ['عطارد'] },
    { q: 'ما هي السورة الملقبة بقلب القرآن؟', a: ['يس', 'سورة يس'] }
];

const AZKAR_LIST = [
    'سبحان الله وبحمده، سبحان الله العظيم 🌿',
    'اللهم صلِّ وسلم وبارك على نبينا محمد ﷺ',
    'أستغفر الله العظيم وأتوب إليه 🤲',
    'لا حول ولا قوة إلا بالله العلي العظيم 💫',
    'الحمد لله حمداً كثيراً طيباً مباركاً فيه 🌸',
    'لا إله إلا أنت سبحانك إني كنت من الظالمين 🤍',
    'اللهم إني أسألك علماً نافعاً، ورزقاً طيباً، وعملاً متقبلاً 📚'
];

const QUOTES_LIST = [
    'مَن طلب العلا سهر الليالي — خطوة صغيرة كل يوم تصنع فرقاً كبيراً ✨',
    'النجاح لا يحتاج إلى سحر، بل إلى استمرار وتنظيم وتوكل على الله 🌹',
    'لا تؤجل مذاكرة اليوم إلى الغد، فالوقت هو أغلى ما تملك ⏳',
    'تعب المذاكرة مؤقت، لكن فرحة النجاح تبقى معك طويلاً 🎓',
    'ابدأ بما تستطيع، ومن حيث أنت، وسيرزقك الله التوفيق 💡'
];

const CONFIG_FILE = 'config.json';
const AUTH_DIR = 'auth';
const STATE_FILE = 'state.json';
const GROUPS_FILE = 'groups.json';
const SCORES_FILE = 'scores.json';
const LOCK_FILE = 'bot.lock';
const LOG_FILE = 'bot.log';
const REPORT_FILE = 'report.txt';
const BACKUP_DIR = 'backups';
const START_TIME = Date.now();

function readJson(file, fallback) {
    if (!fs.existsSync(file)) return fallback;
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (_) {
        return fallback;
    }
}

function atomicWrite(file, content) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, file);
}

const initialCustom = readJson(CONFIG_FILE, {});
const CONFIG = { ...DEFAULT_CONFIG, ...initialCustom };

function loadMessageText() {
    if (fs.existsSync(CONFIG.messageFile)) {
        const text = fs.readFileSync(CONFIG.messageFile, 'utf8').trim();
        if (text) return text;
    }
    const custom = readJson(CONFIG_FILE, {});
    return custom.messageText || DEFAULT_MESSAGE;
}
CONFIG.messageText = loadMessageText();

function saveConfigPatch(patch) {
    const current = readJson(CONFIG_FILE, {});
    const updated = { ...DEFAULT_CONFIG, ...current, ...patch };
    atomicWrite(CONFIG_FILE, JSON.stringify(updated, null, 2) + '\n');
    Object.assign(CONFIG, updated);
    CONFIG.messageText = loadMessageText();
}

function defaultGroupData() {
    return {
        welcomeEnabled: false,
        welcomeText: DEFAULT_WELCOME,
        rules: DEFAULT_RULES,
        antiLink: false,
        badWords: [],
        warnings: {},
        notes: {},
        adminLog: []
    };
}

function loadGroups() {
    return readJson(GROUPS_FILE, {});
}

function saveGroups(groups) {
    atomicWrite(GROUPS_FILE, JSON.stringify(groups, null, 2));
}

function getGroupSettings(groupJid) {
    const groups = loadGroups();
    if (!groups[groupJid]) {
        groups[groupJid] = defaultGroupData();
        saveGroups(groups);
    } else {
        groups[groupJid] = { ...defaultGroupData(), ...groups[groupJid] };
    }
    return groups[groupJid];
}

function updateGroupSettings(groupJid, patch) {
    const groups = loadGroups();
    groups[groupJid] = { ...defaultGroupData(), ...(groups[groupJid] || {}), ...patch };
    saveGroups(groups);
    return groups[groupJid];
}

function pushAdminLog(groupJid, entry) {
    const settings = getGroupSettings(groupJid);
    const time = new Date().toISOString().slice(11, 16);
    const logs = [`[${time}] ${entry}`, ...(settings.adminLog || [])].slice(0, 15);
    updateGroupSettings(groupJid, { adminLog: logs });
}

function addScore(groupJid, userJid, points = 1) {
    const scores = readJson(SCORES_FILE, {});
    scores[groupJid] = scores[groupJid] || {};
    const key = userJid.split('@')[0].split(':')[0];
    scores[groupJid][key] = (scores[groupJid][key] || 0) + points;
    atomicWrite(SCORES_FILE, JSON.stringify(scores, null, 2));
    return scores[groupJid][key];
}

const logger = pino({ level: 'silent' });
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const todayStr = () => new Date().toISOString().slice(0, 10);
const sameUser = (a, b) =>
    Boolean(a && b) &&
    a.split('@')[0].split(':')[0] === b.split('@')[0].split(':')[0];

fs.mkdirSync(AUTH_DIR, { recursive: true });

let isStopping = false;
let isPaused = false;
let currentMode = 'idle';
let sessionCtx = { sock: null, alive: false, reconnecting: false };
const botReplyIds = new Set();
const activeGames = new Map(); // groupJid -> { type, answers, question }
const muteTimers = new Map();  // groupJid -> timeout

// ================= أدوات مساعدة =================
function log(msg, color = '') {
    const time = new Date().toISOString().replace('T', ' ').slice(0, 19);
    console.log(color ? `${color}${msg}${C.reset}` : msg);
    try {
        const plain = msg.replace(/\x1b\[[0-9;]*m/g, '');
        fs.appendFileSync(LOG_FILE, `[${time}] ${plain}\n`, 'utf8');
    } catch (_) {}
}

function progressBar(current, total, width = 16) {
    const ratio = total > 0 ? Math.min(1, current / total) : 0;
    const filled = Math.round(ratio * width);
    return `${'█'.repeat(filled)}${'░'.repeat(width - filled)} ${Math.round(ratio * 100)}%`;
}

function formatUptime() {
    const sec = Math.floor((Date.now() - START_TIME) / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}س ${m}د ${s}ث`;
}

function parseDurationMs(str) {
    if (!str) return null;
    const m = str.trim().toLowerCase().match(/^(\d+)(s|m|h|ث|د|س)$/);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    if (n <= 0) return null;
    const unit = m[2];
    if (unit === 's' || unit === 'ث') return n * 1000;
    if (unit === 'm' || unit === 'د') return n * 60000;
    if (unit === 'h' || unit === 'س') return n * 3600000;
    return null;
}

function loadState() {
    const s = readJson(STATE_FILE, { date: todayStr(), sentToday: 0, targets: {}, doNotContact: [] });
    if (s.date !== todayStr()) {
        s.date = todayStr();
        s.sentToday = 0;
    }
    s.targets = s.targets || {};
    s.doNotContact = Array.isArray(s.doNotContact) ? s.doNotContact : [];
    s.sentToday = Number(s.sentToday) || 0;
    return s;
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
    return { ok: true, msg: `✅ تمت إضافة الرقم \`${num}\` بنجاح.` };
}

function blockNumber(raw) {
    const num = cleanPhone(raw);
    if (!num) return { ok: false, msg: '❌ رقم غير صالح.' };
    const state = loadState();
    if (!state.doNotContact.includes(num)) {
        state.doNotContact.push(num);
        saveState(state);
        return { ok: true, msg: `🚫 تمت إضافة \`${num}\` لقائمة عدم الإزعاج.` };
    }
    return { ok: true, msg: `ℹ️ الرقم موجود بالفعل.` };
}

function unblockNumber(raw) {
    const num = cleanPhone(raw);
    if (!num) return { ok: false, msg: '❌ رقم غير صالح.' };
    const state = loadState();
    state.doNotContact = state.doNotContact.filter(n => n !== num);
    saveState(state);
    return { ok: true, msg: `✅ تمت إزالة \`${num}\` من قائمة عدم الإزعاج.` };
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
    return `♻️ تم مسح حالة الفشل عن *${count}* رقم.`;
}

function setDailyLimit(raw) {
    const val = parseInt(String(raw || '').trim(), 10);
    if (!Number.isInteger(val) || val < 1 || val > 500) {
        return { ok: false, msg: '❌ أدخل رقماً بين 1 و 500. مثال: `limit 30`' };
    }
    saveConfigPatch({ limitPerDay: val });
    return { ok: true, msg: `✅ تم تحديث الحد اليومي إلى *${val}* رسالة/يوم.` };
}

function setDelayRange(minRaw, maxRaw) {
    const min = parseInt(String(minRaw || '').trim(), 10);
    const max = parseInt(String(maxRaw || '').trim(), 10);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 5 || max < min) {
        return { ok: false, msg: '❌ قيم غير صالحة. مثال: `delay 45 90`' };
    }
    saveConfigPatch({ delayMinSec: min, delayMaxSec: max });
    return { ok: true, msg: `⏱️ تم تحديث الفاصل الزمني إلى *${min}–${max}* ثانية.` };
}

function createBackup() {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dir = path.join(BACKUP_DIR, stamp);
    fs.mkdirSync(dir, { recursive: true });
    let copied = 0;
    for (const f of [STATE_FILE, CONFIG_FILE, GROUPS_FILE, SCORES_FILE, CONFIG.numbersFile, CONFIG.messageFile]) {
        if (fs.existsSync(f)) {
            fs.copyFileSync(f, path.join(dir, path.basename(f)));
            copied++;
        }
    }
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
            console.error(`${C.red}🛑 البوت شغال بالفعل (PID: ${pid})${C.reset}`);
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
        log(`🧹 تم حذف جلسة ${ACCOUNT.name} بنجاح.`, C.yellow);
    } else {
        console.log(`${C.gray}ℹ لا توجد جلسة محفوظة حالياً.${C.reset}`);
    }
}

// ================= البطاقات (واتساب) =================
function buildSelfMenuCard() {
    const { numbers, state, sent, remaining } = getSummary();
    const runState = isPaused ? '⏸️ متوقف مؤقتاً' : `🟢 نشط (${currentMode})`;
    return (
        `╔══════════════════════╗\n` +
        `║  ⚡ *لوحة تحكم البوت v12*  ║\n` +
        `╚══════════════════════╝\n` +
        `📱 +${ACCOUNT.phone}  |  🚦 ${runState}\n` +
        `⏱️ ${formatUptime()}  |  📊 ${state.sentToday}/${CONFIG.limitPerDay}\n` +
        `📈 ${progressBar(sent, numbers.length, 12)}\n` +
        `──────────────────────\n` +
        `▸ \`status\` | \`pause\` | \`resume\` | \`ping\`\n` +
        `▸ \`limit 30\` | \`delay 45 90\` | \`config\`\n` +
        `▸ \`add 2010...\` | \`block 2010...\` | \`unopt 2010...\`\n` +
        `▸ \`optout\` | \`clearfailed\` | \`report\` | \`backup\`\n` +
        `──────────────────────\n` +
        `💡 _اكتب \`!menu\` داخل أي جروب لعرض أوامر الإدارة والألعاب._`
    );
}

function buildGroupMenuCard(groupName = 'الجروب') {
    return (
        `╔══════════════════════╗\n` +
        `║  🛡️ *مركز الجروب v12*  ║\n` +
        `╚══════════════════════╝\n` +
        `🏷️ *${groupName}*\n` +
        `──────────────────────\n` +
        `📌 *عام ومفيد (للجميع):*\n` +
        `▸ \`!info\` | \`!rules\` | \`!ping\`\n` +
        `▸ \`!ذكر\` (أذكار) | \`!حكمة\` (تحفيز)\n` +
        `▸ \`!notes\` | \`!getnote <عنوان>\`\n\n` +
        `🎮 *الألعاب والتحديات:*\n` +
        `▸ \`!سؤال\` — مسابقة ثقافية وأزهرية\n` +
        `▸ \`!حساب\` — تحدي رياضيات سريع\n` +
        `▸ \`!نرد\` | \`!عملة\`\n` +
        `▸ \`!حجرة <حجر|ورقة|مقص>\`\n` +
        `▸ \`!top\` — المتصدرون في النقاط\n\n` +
        `👑 *إدارة وحماية (للمشرفين):*\n` +
        `▸ \`!open\` | \`!close [30m/2h]\`\n` +
        `▸ \`!warn\` | \`!warnings\` | \`!unwarn\`\n` +
        `▸ \`!antilink on|off\` — منع الروابط\n` +
        `▸ \`!addbad <كلمة>\` | \`!delbad\` | \`!badwords\`\n` +
        `▸ \`!welcome on|off\` | \`!setwelcome <نص>\`\n` +
        `▸ \`!setrules <نص>\` | \`!note عنوان | نص\` | \`!delnote\`\n` +
        `▸ \`!link\` | \`!subject\` | \`!desc\` | \`!adminlog\`\n` +
        `▸ \`!kick\` | \`!promote\` | \`!demote\`\n` +
        `──────────────────────`
    );
}

function buildStatusCard() {
    const { numbers, state, sent, skipped, failed, remaining } = getSummary();
    return (
        `📊 *تقرير الحالة*\n` +
        `──────────────────────\n` +
        `🚦 الحالة: ${isPaused ? '⏸️ متوقف مؤقتاً' : `🟢 نشط (${currentMode})`}\n` +
        `📈 ${progressBar(sent + skipped, numbers.length, 14)}\n` +
        `📋 الإجمالي: *${numbers.length}* | ✅ تم: *${sent}*\n` +
        `📤 اليوم: *${state.sentToday}/${CONFIG.limitPerDay}* | ⏳ متبقي: *${remaining}*\n` +
        `⏭️ مش واتساب: *${skipped}* | ❌ فشل: *${failed}* | 🚫 إيقاف: *${state.doNotContact.length}*\n` +
        `──────────────────────`
    );
}

function buildConfigCard() {
    const hoursLabel = CONFIG.enableWorkingHours
        ? `${CONFIG.workStartHour}:00 - ${CONFIG.workEndHour}:00`
        : '24 ساعة';
    return (
        `⚙️ *الإعدادات الحالية*\n` +
        `▸ الحد اليومي: *${CONFIG.limitPerDay}* رسالة\n` +
        `▸ الفاصل الزمني: *${CONFIG.delayMinSec}–${CONFIG.delayMaxSec}* ثانية\n` +
        `▸ ساعات العمل: *${hoursLabel}*\n` +
        `▸ مصدر الرسالة: \`${fs.existsSync(CONFIG.messageFile) ? CONFIG.messageFile : 'الافتراضي'}\``
    );
}

// ================= واتساب =================
async function openSocket(requestCode = false) {
    const authPath = getAuthPath();
    fs.mkdirSync(authPath, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authPath);

    let version;
    try { version = (await fetchLatestBaileysVersion()).version; } catch (_) {}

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
        console.log(`\n${C.cyan}════════════════════════════════════════${C.reset}`);
        console.log(`${C.yellow}🔑 رمز الاقتران (+${ACCOUNT.phone}):${C.reset}  ${C.bold}${C.green}${formatted}${C.reset}`);
        console.log(`${C.gray}📲 الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف${C.reset}`);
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
                if (code === DisconnectReason.restartRequired || code === 515) resolve('restart');
                else if (code === DisconnectReason.loggedOut || code === 401) reject(new Error('تم تسجيل الخروج (401)'));
                else reject(new Error(`انقطع الاتصال (كود: ${code ?? 'غير معروف'})`));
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
            log('🔄 استلام 515 — إعادة الفتح...', C.yellow);
            try { sock.end(); } catch (_) {}
            await delay(1200);
            sock = await openSocket(false);
        }
    }
    try { sock.end(); } catch (_) {}
    throw new Error('تجاوز محاولات إعادة الفتح بعد 515');
}

function isSelfChat(sock, remoteJid) {
    if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') return false;
    return (
        sameUser(remoteJid, ACCOUNT.phone) ||
        sameUser(remoteJid, sock.user?.id) ||
        sameUser(remoteJid, sock.user?.lid)
    );
}

async function sendReply(sock, jid, content) {
    try {
        const sent = await sock.sendMessage(jid, content);
        if (sent?.key?.id) {
            botReplyIds.add(sent.key.id);
            if (botReplyIds.size > 300) botReplyIds.delete(botReplyIds.values().next().value);
        }
    } catch (e) {
        log(`⚠ فشل إرسال رد: ${e.message}`, C.yellow);
    }
}

function getTargetParticipant(msg) {
    const ctx = msg.message?.extendedTextMessage?.contextInfo;
    if (ctx?.mentionedJid?.length) return ctx.mentionedJid[0];
    if (ctx?.participant) return ctx.participant;
    return null;
}

// ================= أوامر شات نفسك =================
async function handleSelfCommand(sock, jid, rawText) {
    const parts = rawText.trim().replace(/^[./!]/, '').split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const arg1 = parts[1], arg2 = parts[2];

    if (['menu', 'help', 'القائمة', 'اوامر', 'أوامر'].includes(cmd)) return sendReply(sock, jid, { text: buildSelfMenuCard() });
    if (['status', 'stat', 'حالة', 'الحالة'].includes(cmd)) return sendReply(sock, jid, { text: buildStatusCard() });
    if (['report', 'تقرير'].includes(cmd)) { exportReport(); return sendReply(sock, jid, { text: buildStatusCard() }); }
    if (['config', 'اعدادات', 'إعدادات'].includes(cmd)) return sendReply(sock, jid, { text: buildConfigCard() });
    if (['ping', 'فحص'].includes(cmd)) return sendReply(sock, jid, { text: `🟢 *متصل* | ⏱️ ${formatUptime()} | 🚦 ${isPaused ? 'متوقف مؤقتاً' : currentMode}` });
    if (['pause', 'ايقاف', 'إيقاف'].includes(cmd)) { isPaused = true; return sendReply(sock, jid, { text: '⏸️ تم إيقاف الإرسال مؤقتاً.' }); }
    if (['resume', 'استئناف', 'تشغيل'].includes(cmd)) { isPaused = false; return sendReply(sock, jid, { text: '▶️ تم استئناف الإرسال.' }); }
    if (['limit', 'حد'].includes(cmd)) return sendReply(sock, jid, { text: setDailyLimit(arg1).msg });
    if (['delay', 'انتظار'].includes(cmd)) return sendReply(sock, jid, { text: setDelayRange(arg1, arg2).msg });
    if (['add', 'اضف', 'أضف'].includes(cmd)) return sendReply(sock, jid, { text: addNumber(arg1).msg });
    if (['block', 'حظر'].includes(cmd)) return sendReply(sock, jid, { text: blockNumber(arg1).msg });
    if (['unopt', 'سماح'].includes(cmd)) return sendReply(sock, jid, { text: unblockNumber(arg1).msg });
    if (['clearfailed', 'clear-failed'].includes(cmd)) return sendReply(sock, jid, { text: clearFailedTargets() });
    if (['backup', 'نسخة'].includes(cmd)) return sendReply(sock, jid, { text: createBackup() });
    if (['optout', 'المستبعدين'].includes(cmd)) {
        const s = loadState();
        return sendReply(sock, jid, {
            text: s.doNotContact.length ? `🚫 *عدم الإزعاج (${s.doNotContact.length}):*\n${s.doNotContact.slice(0, 30).map(n => `• \`${n}\``).join('\n')}` : 'ℹ️ القائمة فارغة.'
        });
    }
}

// ================= الجروبات: حماية + إدارة + ألعاب + دراسة =================
async function handleGroupMessage(sock, msg, rawText) {
    const groupJid = msg.key.remoteJid;
    const senderJid = msg.key.participant || groupJid;
    const trimmed = rawText.trim();
    const settings = getGroupSettings(groupJid);

    // 1. فحص إجابة لعبة نشطة بدون بادئة
    if (activeGames.has(groupJid) && !/^[./!]/.test(trimmed)) {
        const game = activeGames.get(groupJid);
        const norm = trimmed.toLowerCase();
        if (game.answers.some(ans => norm === String(ans).toLowerCase())) {
            activeGames.delete(groupJid);
            const total = addScore(groupJid, senderJid, 1);
            const userTag = `@${senderJid.split('@')[0].split(':')[0]}`;
            return sendReply(sock, groupJid, {
                text: `🎉 أحسنت يا ${userTag}! إجابة صحيحة: *${game.answers[0]}*\n🏆 نقاطك: *${total}*`,
                mentions: [senderJid]
            });
        }
    }

    // 2. جلب معلومات الجروب والمشرفين عند الحاجة
    const isCommand = /^[./!]/.test(trimmed);
    const hasLink = /(https?:\/\/|www\.|chat\.whatsapp\.com|t\.me\/)/i.test(trimmed);
    const hasBadWord = (settings.badWords || []).some(w => trimmed.toLowerCase().includes(w.toLowerCase()));

    if (!isCommand && !((settings.antiLink && hasLink) || hasBadWord)) return;

    const meta = await sock.groupMetadata(groupJid);
    const participants = meta.participants || [];
    const admins = participants.filter(p => p.admin === 'admin' || p.admin === 'superadmin');
    const isSenderAdmin = msg.key.fromMe || admins.some(a => sameUser(a.id, senderJid));
    const isBotAdmin = admins.some(a => sameUser(a.id, sock.user?.id) || sameUser(a.id, sock.user?.lid) || sameUser(a.id, ACCOUNT.phone));

    // حماية تلقائية (لغير المشرفين)
    if (!isCommand && !isSenderAdmin && isBotAdmin) {
        if (settings.antiLink && hasLink) {
            await sock.sendMessage(groupJid, { delete: msg.key }).catch(() => {});
            return sendReply(sock, groupJid, { text: `🚫 يُمنع إرسال الروابط في الجروب.` });
        }
        if (hasBadWord) {
            await sock.sendMessage(groupJid, { delete: msg.key }).catch(() => {});
            return sendReply(sock, groupJid, { text: `⚠️ تم حذف رسالة لمخالفتها كلمات الجروب الممنوعة.` });
        }
        return;
    }

    if (!isCommand) return;

    const clean = trimmed.slice(1).trim();
    const firstSpace = clean.search(/\s/);
    const cmd = (firstSpace === -1 ? clean : clean.slice(0, firstSpace)).toLowerCase();
    const rest = firstSpace === -1 ? '' : clean.slice(firstSpace + 1).trim();

    // --- أوامر عامة ---
    if (['menu', 'help', 'اوامر', 'أوامر'].includes(cmd)) return sendReply(sock, groupJid, { text: buildGroupMenuCard(meta.subject) });
    if (['ping', 'فحص'].includes(cmd)) return sendReply(sock, groupJid, { text: `🟢 *شغال* | ⏱️ ${formatUptime()}` });
    if (['rules', 'قوانين', 'القوانين'].includes(cmd)) return sendReply(sock, groupJid, { text: settings.rules });
    if (['ذكر', 'اذكار', 'أذكار', 'azkar'].includes(cmd)) return sendReply(sock, groupJid, { text: `🕌 ${pick(AZKAR_LIST)}` });
    if (['حكمة', 'تحفيز', 'quote'].includes(cmd)) return sendReply(sock, groupJid, { text: `💡 ${pick(QUOTES_LIST)}` });
    if (['info', 'جروب', 'معلومات'].includes(cmd)) {
        const created = meta.creation ? new Date(meta.creation * 1000).toISOString().slice(0, 10) : '—';
        return sendReply(sock, groupJid, {
            text:
                `📌 *معلومات الجروب*\n` +
                `🏷️ الاسم: *${meta.subject}*\n` +
                `👥 الأعضاء: *${participants.length}* | 👑 المشرفون: *${admins.length}*\n` +
                `🚦 الحالة: ${meta.announce ? '🔒 مغلق' : '🔓 مفتوح'}\n` +
                `🔗 منع الروابط: ${settings.antiLink ? 'مفعّل' : 'موقوف'} | 👋 الترحيب: ${settings.welcomeEnabled ? 'مفعّل' : 'موقوف'}\n` +
                `📅 الإنشاء: \`${created}\``
        });
    }

    // --- مفكرة المذاكرة (قراءة للجميع) ---
    if (['notes', 'ملخصات', 'ملاحظات'].includes(cmd)) {
        const keys = Object.keys(settings.notes || {});
        if (!keys.length) return sendReply(sock, groupJid, { text: 'ℹ️ لا توجد ملاحظات محفوظة. المشرف يضيفها بأمر: `!note عنوان | نص`' });
        return sendReply(sock, groupJid, { text: `📚 *ملاحظات الجروب:*\n${keys.map(k => `• \`${k}\``).join('\n')}\n\nللقراءة: \`!getnote <العنوان>\`` });
    }
    if (['getnote', 'ملاحظة'].includes(cmd)) {
        const note = (settings.notes || {})[rest];
        if (!note) return sendReply(sock, groupJid, { text: '❌ لم يتم العثور على هذه الملاحظة.' });
        return sendReply(sock, groupJid, { text: `📝 *${rest}*\n──────────────\n${note}` });
    }

    // --- الألعاب والتحديات ---
    if (['سؤال', 'trivia', 'quiz'].includes(cmd)) {
        const item = pick(TRIVIA_BANK);
        activeGames.set(groupJid, { type: 'trivia', answers: item.a, question: item.q });
        return sendReply(sock, groupJid, { text: `🧠 *سؤال سريع:*\n${item.q}\n\n_أرسل الإجابة مباشرة في الشات!_` });
    }
    if (['حساب', 'math'].includes(cmd)) {
        const a = rand(10, 50), b = rand(2, 25);
        const isAdd = Math.random() > 0.4;
        const ans = isAdd ? a + b : a * b;
        const q = isAdd ? `${a} + ${b}` : `${a} × ${rand(2, 9)}`;
        const finalAns = isAdd ? a + b : Number(q.split('×')[0].trim()) * Number(q.split('×')[1].trim());
        activeGames.set(groupJid, { type: 'math', answers: [String(finalAns)], question: q });
        return sendReply(sock, groupJid, { text: `🔢 *تحدي رياضيات:*\nكم ناتج: *${q}* ؟` });
    }
    if (['نرد', 'dice'].includes(cmd)) {
        return sendReply(sock, groupJid, { text: `🎲 النتيجة: *${rand(1, 6)}*` });
    }
    if (['عملة', 'coin'].includes(cmd)) {
        return sendReply(sock, groupJid, { text: `🪙 النتيجة: *${Math.random() > 0.5 ? 'ملك' : 'كتابة'}*` });
    }
    if (['حجرة', 'rps'].includes(cmd)) {
        const choices = ['حجر', 'ورقة', 'مقص'];
        const userChoice = rest;
        if (!choices.includes(userChoice)) return sendReply(sock, groupJid, { text: 'ℹ️ اكتب: `!حجرة حجر` أو `ورقة` أو `مقص`' });
        const botChoice = pick(choices);
        let result = 'تعادل! 🤝';
        if ((userChoice === 'حجر' && botChoice === 'مقص') || (userChoice === 'ورقة' && botChoice === 'حجر') || (userChoice === 'مقص' && botChoice === 'ورقة')) {
            result = 'أنت كسبت! 🎉 (+1 نقطة)';
            addScore(groupJid, senderJid, 1);
        } else if (userChoice !== botChoice) {
            result = 'أنا كسبت! 😎';
        }
        return sendReply(sock, groupJid, { text: `اختيارك: *${userChoice}* | اختياري: *${botChoice}*\n${result}` });
    }
    if (['top', 'المتصدرين', 'ترتيب'].includes(cmd)) {
        const allScores = readJson(SCORES_FILE, {});
        const groupScores = Object.entries(allScores[groupJid] || {}).sort((a, b) => b[1] - a[1]).slice(0, 10);
        if (!groupScores.length) return sendReply(sock, groupJid, { text: 'ℹ️ لا توجد نقاط بعد. ابدأ بلعبة `!سؤال` أو `!حساب`!' });
        const medals = ['🥇', '🥈', '🥉'];
        const text = groupScores.map(([u, sc], i) => `${medals[i] || '•'} @${u} — *${sc}* نقطة`).join('\n');
        const mentions = groupScores.map(([u]) => `${u}@s.whatsapp.net`);
        return sendReply(sock, groupJid, { text: `🏆 *متصدرو الجروب*\n──────────────\n${text}`, mentions });
    }

    // --- أوامر المشرفين ---
    const adminCmds = [
        'open', 'فتح', 'close', 'قفل', 'link', 'رابط', 'subject', 'اسم', 'desc', 'وصف',
        'setrules', 'welcome', 'ترحيب', 'setwelcome', 'kick', 'طرد', 'promote', 'ترقية', 'demote', 'تخفيض',
        'warn', 'تحذير', 'warnings', 'تحذيرات', 'unwarn', 'antilink', 'addbad', 'delbad', 'badwords',
        'note', 'delnote', 'adminlog', 'سجل'
    ];
    if (!adminCmds.includes(cmd)) return;
    if (!isSenderAdmin) return sendReply(sock, groupJid, { text: '⛔ هذا الأمر متاح للمشرفين فقط.' });

    if (['adminlog', 'سجل'].includes(cmd)) {
        const logs = settings.adminLog || [];
        return sendReply(sock, groupJid, { text: logs.length ? `🧾 *السجل الإداري:*\n${logs.slice(0, 10).join('\n')}` : 'ℹ️ السجل فارغ حالياً.' });
    }
    if (cmd === 'setrules') {
        if (!rest) return sendReply(sock, groupJid, { text: '❌ اكتب: `!setrules <النص>`' });
        updateGroupSettings(groupJid, { rules: rest });
        pushAdminLog(groupJid, 'تحديث القوانين');
        return sendReply(sock, groupJid, { text: '✅ تم تحديث قوانين الجروب.' });
    }
    if (cmd === 'note') {
        const [title, ...bodyParts] = rest.split('|');
        const body = bodyParts.join('|').trim();
        if (!title?.trim() || !body) return sendReply(sock, groupJid, { text: '❌ الاستخدام: `!note العنوان | النص`' });
        const notes = { ...(settings.notes || {}), [title.trim()]: body };
        updateGroupSettings(groupJid, { notes });
        return sendReply(sock, groupJid, { text: `✅ تم حفظ الملاحظة: *${title.trim()}*` });
    }
    if (cmd === 'delnote') {
        const notes = { ...(settings.notes || {}) };
        if (!notes[rest]) return sendReply(sock, groupJid, { text: '❌ الملاحظة غير موجودة.' });
        delete notes[rest];
        updateGroupSettings(groupJid, { notes });
        return sendReply(sock, groupJid, { text: `🗑️ تم حذف الملاحظة: *${rest}*` });
    }
    if (['welcome', 'ترحيب'].includes(cmd)) {
        const on = ['on', 'تفعيل', 'تشغيل'].includes(rest.toLowerCase());
        updateGroupSettings(groupJid, { welcomeEnabled: on });
        return sendReply(sock, groupJid, { text: on ? '✅ تم تفعيل الترحيب.' : '⏸️ تم إيقاف الترحيب.' });
    }
    if (cmd === 'setwelcome') {
        if (!rest) return sendReply(sock, groupJid, { text: '❌ اكتب النص. المتغيرات: `{user}` و `{group}`' });
        updateGroupSettings(groupJid, { welcomeText: rest, welcomeEnabled: true });
        return sendReply(sock, groupJid, { text: '✅ تم حفظ وتفعيل الترحيب الجديد.' });
    }
    if (cmd === 'antilink') {
        const on = ['on', 'تفعيل', 'تشغيل'].includes(rest.toLowerCase());
        updateGroupSettings(groupJid, { antiLink: on });
        pushAdminLog(groupJid, `منع الروابط: ${on ? 'مفعّل' : 'موقوف'}`);
        return sendReply(sock, groupJid, { text: on ? '🛡️ تم تفعيل منع الروابط التلقائي.' : '⏸️ تم إيقاف منع الروابط.' });
    }
    if (cmd === 'addbad') {
        if (!rest) return sendReply(sock, groupJid, { text: '❌ اكتب: `!addbad <الكلمة>`' });
        const words = [...new Set([...(settings.badWords || []), rest.toLowerCase()])];
        updateGroupSettings(groupJid, { badWords: words });
        return sendReply(sock, groupJid, { text: `✅ تمت إضافة الكلمة لقائمة الفلتر.` });
    }
    if (cmd === 'delbad') {
        const words = (settings.badWords || []).filter(w => w !== rest.toLowerCase());
        updateGroupSettings(groupJid, { badWords: words });
        return sendReply(sock, groupJid, { text: `✅ تمت إزالة الكلمة من الفلتر.` });
    }
    if (cmd === 'badwords') {
        const words = settings.badWords || [];
        return sendReply(sock, groupJid, { text: words.length ? `🚫 *الكلمات الممنوعة (${words.length}):*\n${words.map(w => `• ${w}`).join('\n')}` : 'ℹ️ القائمة فارغة.' });
    }

    // أوامر تتطلب أن يكون البوت مشرفاً
    if (!isBotAdmin) return sendReply(sock, groupJid, { text: '⚠️ يجب ترقية البوت لمشرف (Admin) أولاً.' });

    if (['open', 'فتح'].includes(cmd)) {
        if (muteTimers.has(groupJid)) { clearTimeout(muteTimers.get(groupJid)); muteTimers.delete(groupJid); }
        await sock.groupSettingUpdate(groupJid, 'not_announcement');
        pushAdminLog(groupJid, 'فتح الجروب');
        return sendReply(sock, groupJid, { text: '🔓 تم فتح الجروب للجميع.' });
    }
    if (['close', 'قفل'].includes(cmd)) {
        await sock.groupSettingUpdate(groupJid, 'announcement');
        const durMs = parseDurationMs(rest);
        if (durMs) {
            if (muteTimers.has(groupJid)) clearTimeout(muteTimers.get(groupJid));
            const t = setTimeout(async () => {
                try {
                    await sock.groupSettingUpdate(groupJid, 'not_announcement');
                    await sendReply(sock, groupJid, { text: '🔓 انتهى وقت القفل المؤقت — تم فتح الجروب!' });
                } catch (_) {}
                muteTimers.delete(groupJid);
            }, durMs);
            muteTimers.set(groupJid, t);
            pushAdminLog(groupJid, `قفل مؤقت (${rest})`);
            return sendReply(sock, groupJid, { text: `🔒 تم قفل الجروب لمدة *${rest}* وسيُفتح تلقائياً.` });
        }
        pushAdminLog(groupJid, 'قفل الجروب');
        return sendReply(sock, groupJid, { text: '🔒 تم قفل الشات للمشرفين فقط.' });
    }
    if (['link', 'رابط'].includes(cmd)) {
        const code = await sock.groupInviteCode(groupJid);
        return sendReply(sock, groupJid, { text: `🔗 *رابط الجروب:*\nhttps://chat.whatsapp.com/${code}` });
    }
    if (['subject', 'اسم'].includes(cmd)) {
        if (!rest) return sendReply(sock, groupJid, { text: '❌ اكتب الاسم الجديد.' });
        await sock.groupUpdateSubject(groupJid, rest);
        return sendReply(sock, groupJid, { text: `✅ تم تغيير اسم الجروب إلى: *${rest}*` });
    }
    if (['desc', 'وصف'].includes(cmd)) {
        if (!rest) return sendReply(sock, groupJid, { text: '❌ اكتب الوصف الجديد.' });
        await sock.groupUpdateDescription(groupJid, rest);
        return sendReply(sock, groupJid, { text: '✅ تم تحديث وصف الجروب.' });
    }

    const target = getTargetParticipant(msg);
    if (['warn', 'تحذير', 'warnings', 'تحذيرات', 'unwarn', 'kick', 'طرد', 'promote', 'ترقية', 'demote', 'تخفيض'].includes(cmd)) {
        if (!target) return sendReply(sock, groupJid, { text: '❌ اعمل منشن للعضو أو رد على رسالته.' });
        const targetKey = target.split('@')[0].split(':')[0];
        const warnings = { ...(settings.warnings || {}) };

        if (['warnings', 'تحذيرات'].includes(cmd)) {
            return sendReply(sock, groupJid, { text: `⚠️ تحذيرات @${targetKey}: *${warnings[targetKey] || 0}/3*`, mentions: [target] });
        }
        if (cmd === 'unwarn') {
            delete warnings[targetKey];
            updateGroupSettings(groupJid, { warnings });
            return sendReply(sock, groupJid, { text: `✅ تم مسح تحذيرات @${targetKey}.`, mentions: [target] });
        }
        if (['warn', 'تحذير'].includes(cmd)) {
            warnings[targetKey] = (warnings[targetKey] || 0) + 1;
            updateGroupSettings(groupJid, { warnings });
            pushAdminLog(groupJid, `تحذير ${warnings[targetKey]}/3 لعضو`);
            if (warnings[targetKey] >= 3) {
                delete warnings[targetKey];
                updateGroupSettings(groupJid, { warnings });
                await sock.groupParticipantsUpdate(groupJid, [target], 'remove');
                return sendReply(sock, groupJid, { text: `🚫 تم إزالة @${targetKey} بعد الوصول لـ 3 تحذيرات.`, mentions: [target] });
            }
            return sendReply(sock, groupJid, { text: `⚠️ تم توجيه تحذير إلى @${targetKey} (*${warnings[targetKey]}/3*).`, mentions: [target] });
        }

        const action = ['kick', 'طرد'].includes(cmd) ? 'remove' : ['promote', 'ترقية'].includes(cmd) ? 'promote' : 'demote';
        await sock.groupParticipantsUpdate(groupJid, [target], action);
        pushAdminLog(groupJid, `تنفيذ ${action}`);
        return sendReply(sock, groupJid, { text: `✅ تم تنفيذ الأمر بنجاح.` });
    }
}

function attachAllHandlers(sock, state) {
    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages || []) {
            if (!msg.message) continue;
            if (msg.key?.id && botReplyIds.has(msg.key.id)) continue;

            const jid = msg.key?.remoteJid || '';
            if (!jid || jid === 'status@broadcast') continue;

            const text = (msg.message.conversation || msg.message.extendedTextMessage?.text || '').trim();
            if (!text) continue;

            try {
                if (jid.endsWith('@g.us')) {
                    await handleGroupMessage(sock, msg, text);
                    continue;
                }
                if (msg.key?.fromMe && isSelfChat(sock, jid)) {
                    await handleSelfCommand(sock, jid, text);
                    continue;
                }
                if (!msg.key?.fromMe && OPT_OUT_WORDS.some(w => text.toLowerCase() === w.toLowerCase())) {
                    const senderNum = jid.split('@')[0].replace(/\D/g, '');
                    if (senderNum && !state.doNotContact.includes(senderNum)) {
                        state.doNotContact.push(senderNum);
                        saveState(state);
                        log(`🚫 إضافة ${senderNum} لقائمة عدم الإزعاج.`, C.yellow);
                    }
                }
            } catch (e) {
                log(`⚠ خطأ معالجة رسالة: ${e.message}`, C.yellow);
            }
        }
    });

    sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
        if (action !== 'add' || !id?.endsWith('@g.us')) return;
        const settings = getGroupSettings(id);
        if (!settings.welcomeEnabled) return;
        try {
            const meta = await sock.groupMetadata(id);
            for (const p of participants || []) {
                const welcomeMsg = settings.welcomeText
                    .replace(/\{user\}/g, `@${p.split('@')[0].split(':')[0]}`)
                    .replace(/\{group\}/g, meta.subject || 'الجروب');
                await sendReply(sock, id, { text: welcomeMsg, mentions: [p] });
            }
        } catch (_) {}
    });
}

function attachAutoReconnect(state) {
    if (!sessionCtx.sock) return;
    sessionCtx.sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
        if (connection !== 'close' || isStopping || !sessionCtx.alive || sessionCtx.reconnecting) return;
        const code = lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.loggedOut || code === 401) {
            sessionCtx.alive = false;
            log('🛑 تم تسجيل الخروج (401).', C.red);
            return;
        }
        sessionCtx.reconnecting = true;
        log(`⚠ انقطع الاتصال (${code}) — إعادة التوصيل...`, C.yellow);
        let ok = false;
        for (let attempt = 1; attempt <= CONFIG.reconnectMaxAttempts; attempt++) {
            if (isStopping) break;
            await delay(attempt * 5000);
            try {
                const newSock = await connectWithRestart(false);
                sessionCtx.sock = newSock;
                sessionCtx.reconnecting = false;
                attachAllHandlers(newSock, state);
                attachAutoReconnect(state);
                log(`✅ تم إعادة الاتصال.`, C.green);
                ok = true;
                break;
            } catch (e) {
                log(`⚠ فشل (${attempt}/${CONFIG.reconnectMaxAttempts}): ${e.message}`, C.yellow);
            }
        }
        if (!ok) {
            sessionCtx.reconnecting = false;
            sessionCtx.alive = false;
        }
    });
}

// ================= أوامر التشغيل =================
async function pairAccount() {
    if (isRegistered()) return log(`✅ الحساب مربوط بالفعل.`, C.green);
    try {
        const sock = await connectWithRestart(true);
        sessionCtx.sock = sock;
        log(`✅ تم الربط بنجاح!`, C.green);
        await delay(1500);
        try { sock.end(); } catch (_) {}
        sessionCtx.sock = null;
    } catch (e) {
        log(`❌ فشل الربط: ${e.message}`, C.red);
    }
}

function showStatus() {
    const { numbers, state, sent, skipped, failed, remaining } = getSummary();
    console.log(`\n${C.cyan}╔══════════════════════════════════════╗${C.reset}`);
    console.log(` 📱 +${ACCOUNT.phone} | ${isRegistered() ? C.green + 'مربوط' : C.red + 'غير مربوط'}${C.reset}`);
    console.log(` 📊 اليوم: ${C.yellow}${state.sentToday}/${CONFIG.limitPerDay}${C.reset} | الفاصل: ${CONFIG.delayMinSec}–${CONFIG.delayMaxSec}ث`);
    console.log(` 📈 ${C.green}${progressBar(sent + skipped, numbers.length)}${C.reset}`);
    console.log(` ✅ ${sent} | ⏭ ${skipped} | ❌ ${failed} | ⏳ ${remaining} | 🚫 ${state.doNotContact.length}`);
    console.log(`${C.cyan}╚══════════════════════════════════════╝${C.reset}\n`);
}

function exportReport() {
    const { numbers, state, sent, skipped, failed, remaining } = getSummary();
    const lines = [
        `تقرير البوت (${todayStr()})`,
        `إجمالي: ${numbers.length} | تم: ${sent} | اليوم: ${state.sentToday}/${CONFIG.limitPerDay}`,
        `متخطى: ${skipped} | فاشل: ${failed} | عدم إزعاج: ${state.doNotContact.length} | متبقي: ${remaining}`
    ];
    fs.writeFileSync(REPORT_FILE, lines.join('\n') + '\n', 'utf8');
    console.log(`${C.green}✅ تم حفظ ${REPORT_FILE}${C.reset}`);
}

async function runPanelOnly() {
    if (!isRegistered()) return console.error(`${C.red}❌ نفّذ: node index.js pair${C.reset}`);
    acquireLock();
    currentMode = 'panel+groups';
    const state = loadState();
    try {
        const sock = await connectWithRestart(false);
        sessionCtx = { sock, alive: true, reconnecting: false };
        attachAllHandlers(sock, state);
        attachAutoReconnect(state);
        log('🎛️ بوت الجروبات + الألعاب + لوحة التحكم شغال! اكتب menu في شات نفسك أو !menu في الجروب.', C.green);
        while (!isStopping && sessionCtx.alive) await delay(5000);
    } catch (e) {
        log(`❌ فشل: ${e.message}`, C.red);
    } finally {
        releaseLock();
    }
}

async function runBroadcast(mode = 'run') {
    const isTest = mode === 'test';
    const isRetry = mode === 'retry';
    if (!isRegistered()) return console.error(`${C.red}❌ نفّذ: node index.js pair${C.reset}`);
    if (!isTest && !isWithinWorkingHours()) return log('🌙 خارج ساعات العمل.', C.yellow);

    acquireLock();
    currentMode = mode;
    CONFIG.messageText = loadMessageText();
    const numbers = loadNumbers();
    const state = loadState();
    const limit = isTest ? Math.min(CONFIG.testLimit, CONFIG.limitPerDay) : CONFIG.limitPerDay;
    if (state.sentToday >= limit) { log(`🛑 وصلت للحد اليومي (${state.sentToday}/${limit}).`, C.yellow); return releaseLock(); }

    const queue = (isRetry ? numbers.filter(n => state.targets[n]?.status === 'failed') : numbers.filter(n => !state.targets[n]))
        .filter(n => !state.doNotContact.includes(n));
    if (!queue.length) { log('✅ لا توجد أرقام في القائمة.', C.green); return releaseLock(); }

    try {
        const sock = await connectWithRestart(false);
        sessionCtx = { sock, alive: true, reconnecting: false };
        attachAllHandlers(sock, state);
        attachAutoReconnect(state);
        log('✅ متصل وجاهز!', C.green);
    } catch (e) {
        log(`❌ فشل الاتصال: ${e.message}`, C.red);
        return releaseLock();
    }

    let checkOnWhatsAppEnabled = CONFIG.checkOnWhatsApp;
    let consecutiveErrors = 0;
    let processed = 0;

    for (const num of queue) {
        while (isPaused && !isStopping && sessionCtx.alive) await delay(2000);
        while (sessionCtx.reconnecting && !isStopping) await delay(1000);
        if (isStopping || !sessionCtx.alive) break;
        const activeLimit = isTest ? Math.min(CONFIG.testLimit, CONFIG.limitPerDay) : CONFIG.limitPerDay;
        if (state.sentToday >= activeLimit || state.doNotContact.includes(num)) {
            if (state.sentToday >= activeLimit) break;
            continue;
        }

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
                        log(`${num} ⏭ مش واتساب`, C.gray);
                        await delay(rand(4, 8) * 1000);
                        continue;
                    }
                    targetJid = check.jid || jidInput;
                } catch (e) {
                    if (/bad-request|400/i.test(e?.message || '')) checkOnWhatsAppEnabled = false;
                    else throw e;
                }
            }
            try { await sessionCtx.sock.sendPresenceUpdate('composing', targetJid); await delay(rand(CONFIG.composingMinSec, CONFIG.composingMaxSec) * 1000); } catch (_) {}
            step = 'sendMessage';
            await sessionCtx.sock.sendMessage(targetJid, { text: CONFIG.messageText });
            await sessionCtx.sock.sendPresenceUpdate('paused', targetJid).catch(() => {});

            state.sentToday += 1;
            state.targets[num] = { status: 'sent', jid: targetJid, at: new Date().toISOString() };
            saveState(state);
            processed++;
            consecutiveErrors = 0;
            log(`${num} ✅ (${state.sentToday}/${activeLimit}) | ${processed}/${queue.length}`, C.green);
        } catch (err) {
            consecutiveErrors += 1;
            const code = err?.output?.statusCode || '';
            log(`${num} ❌ [${step}] ${err.message} ${code} (${consecutiveErrors}/${CONFIG.maxConsecutiveErrors})`, C.red);
            if (/banned|blocked|forbidden|logged out|401|429/i.test(`${err.message} ${code}`)) break;
            state.targets[num] = { status: 'failed', step, error: err.message, at: new Date().toISOString() };
            saveState(state);
            if (consecutiveErrors >= CONFIG.maxConsecutiveErrors) break;
        }

        if (isTest && processed >= CONFIG.testLimit) break;
        if (state.sentToday < activeLimit && !isStopping && sessionCtx.alive) {
            const waitSec = rand(CONFIG.delayMinSec, CONFIG.delayMaxSec);
            process.stdout.write(`${C.gray}   ⏳ انتظار ${waitSec}ث...\r${C.reset}`);
            await delay(waitSec * 1000);
        }
    }

    currentMode = 'idle';
    sessionCtx.alive = false;
    if (sessionCtx.sock) { try { sessionCtx.sock.end(); } catch (_) {} sessionCtx.sock = null; }
    releaseLock();
}

async function runDaemon() {
    while (!isStopping) {
        await runBroadcast('run');
        if (isStopping) break;
        const { remaining, state } = getSummary();
        if (remaining === 0) await runPanelOnly();
        else if (state.sentToday >= CONFIG.limitPerDay) await delay(msUntilTomorrow());
        else await delay(1800000);
    }
}

async function menu() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(res => rl.question(q, res));
    while (true) {
        console.log(`\n${C.cyan}╔══════════════════════════════════════╗${C.reset}`);
        console.log(`${C.cyan}║${C.bold}${C.magenta}     بوت تانية ثانوي أزهر v12.0      ${C.reset}${C.cyan}║${C.reset}`);
        console.log(`${C.cyan}║${C.green}  01207309047 | حد: ${String(CONFIG.limitPerDay).padEnd(3)} | Games+Admin ${C.reset}${C.cyan}║${C.reset}`);
        console.log(`${C.cyan}╠══════════════════════════════════════╣${C.reset}`);
        console.log(` ${C.yellow}1)${C.reset} ربط الحساب   ${C.yellow}2)${C.reset} تجربة سريعة   ${C.yellow}3)${C.reset} إرسال يومي`);
        console.log(` ${C.yellow}4)${C.reset} تشغيل 24 ساعة (daemon)`);
        console.log(` ${C.green}5)${C.reset} ${C.bold}بوت الجروبات + الألعاب + لوحة التحكم (panel)${C.reset}`);
        console.log(` ${C.yellow}6)${C.reset} إعادة الفاشلين   ${C.cyan}7)${C.reset} تغيير الحد   ${C.cyan}8)${C.reset} تغيير الانتظار`);
        console.log(` ${C.blue}9)${C.reset} الحالة   ${C.blue}10)${C.reset} تقرير   ${C.blue}11)${C.reset} نسخة احتياطية`);
        console.log(` ${C.red}12)${C.reset} حذف الجلسة   ${C.gray}0)${C.reset} خروج`);
        console.log(`${C.cyan}╚══════════════════════════════════════╝${C.reset}`);
        const c = (await ask(`${C.green}👉 اختر: ${C.reset}`)).trim();
        if (c === '1') { rl.close(); return pairAccount(); }
        if (c === '2') { rl.close(); return runBroadcast('test'); }
        if (c === '3') { rl.close(); return runBroadcast('run'); }
        if (c === '4') { rl.close(); return runDaemon(); }
        if (c === '5') { rl.close(); return runPanelOnly(); }
        if (c === '6') { rl.close(); return runBroadcast('retry'); }
        if (c === '7') { console.log(setDailyLimit(await ask(`الحد الجديد (${CONFIG.limitPerDay}): `)).msg); continue; }
        if (c === '8') { console.log(setDelayRange(await ask('أقل ثواني: '), await ask('أكبر ثواني: ')).msg); continue; }
        if (c === '9') { showStatus(); continue; }
        if (c === '10') { exportReport(); continue; }
        if (c === '11') { console.log(createBackup()); continue; }
        if (c === '12') { resetAuth(); continue; }
        if (c === '0') { rl.close(); process.exit(0); }
    }
}

function gracefulShutdown(signal) {
    if (isStopping) return;
    isStopping = true;
    sessionCtx.alive = false;
    log(`\n⏹ إغلاق آمن (${signal})...`, C.yellow);
    if (sessionCtx.sock) { try { sessionCtx.sock.end(); } catch (_) {} }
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
    if (cmd === 'clear-failed') return console.log(clearFailedTargets());
    if (cmd === 'limit') return console.log(setDailyLimit(arg1).msg);
    if (cmd === 'delay') return console.log(setDelayRange(arg1, arg2).msg);
    if (cmd === 'add') return console.log(addNumber(arg1).msg);
    if (cmd === 'block') return console.log(blockNumber(arg1).msg);
    if (cmd === 'unopt') return console.log(unblockNumber(arg1).msg);
    return menu();
})();
