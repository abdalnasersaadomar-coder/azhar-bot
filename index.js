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
const ACCOUNTS = [
    { id: 'acc1', name: 'الأساسي - مصري', phone: '201207309047' },
    { id: 'acc2', name: 'احتياطي 1 - لاوس', phone: '8562052709624' },
    { id: 'acc3', name: 'احتياطي 2 - لاوس', phone: '8562056463689' },
    { id: 'acc4', name: 'احتياطي 3 - لاوس', phone: '8562052243772' },
    { id: 'acc5', name: 'bot - أردني', phone: '962777333087' }
];

const CONFIG = {
    delayMinSec: 35,
    delayMaxSec: 75,
    composingMinSec: 2,
    composingMaxSec: 5,
    limitPerAccount: 75,
    testLimit: 10,
    numbersFile: 'numbers.txt'
};

const MESSAGE_VARIANTS = [
    "📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\nالسلام عليكم ورحمة الله وبركاته 🌹\n\nإلى زملائنا طلاب الصف الثاني الثانوي الأزهري، ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري.\n\n🎓 جروب تانية ثانوي أزهر\n\nهدفنا إننا نجمع زملاءنا في مكان واحد لتبادل:\n📚 الملخصات والمذكرات التعليمية.\n📝 المراجعات والمعلومات الدراسية.\n💡 المناقشات وتبادل الفوائد.\n🤝 التعاون ومساعدة بعضنا في رحلتنا الدراسية.\n\nنسعى لتكوين مجتمع طلابي مميز، قائم على التعاون والاحترام والاستفادة.\n\n🔗 رابط الانضمام للجروب:\nhttps://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n✨ وجودك معانا إضافة لينا، ونتمنى لك دوام التوفيق والنجاح.\n\nإدارة الجروب 🌹",

    "📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\nالسلام عليكم ورحمة الله وبركاته 🌷\n\nإلى زملائنا طلاب الصف الثاني الثانوي الأزهري، ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري.\n\n🎓 جروب تانية ثانوي أزهر\n\nهدفنا إننا نجمع زملاءنا في مكان واحد لتبادل:\n📚 الملخصات والمذكرات التعليمية\n📝 المراجعات والمعلومات الدراسية\n💡 المناقشات وتبادل الفوائد\n🤝 التعاون ومساعدة بعضنا في رحلتنا الدراسية\n\nنسعى لتكوين مجتمع طلابي مميز، قائم على التعاون والاحترام والاستفادة.\n\n🔗 رابط الانضمام للجروب:\nhttps://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n✨ وجودك معانا إضافة لينا، ونتمنى لك دوام التوفيق والنجاح.\n\nإدارة الجروب 🌹",

    "📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\nالسلام عليكم ورحمة الله وبركاته 🌸\n\nإلى زملائنا طلاب الصف الثاني الثانوي الأزهري، ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري.\n\n🎓 جروب تانية ثانوي أزهر\n\nهدفنا إننا نجمع زملاءنا في مكان واحد لتبادل:\n📚 الملخصات والمذكرات التعليمية.\n📝 المراجعات والمعلومات الدراسية.\n💡 المناقشات وتبادل الفوائد.\n🤝 التعاون ومساعدة بعضنا في رحلتنا الدراسية.\n\nنسعى لتكوين مجتمع طلابي مميز، قائم على التعاون والاحترام والاستفادة.\n\n🔗 رابط الانضمام للجروب:\nhttps://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n✨ وجودك معانا إضافة لينا، ونتمنى لك دوام التوفيق والنجاح.\n\nإدارة الجروب 🌹",

    "📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\nالسلام عليكم ورحمة الله وبركاته 🌹\n\nإلى زملائنا طلاب الصف الثاني الثانوي الأزهري، ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري.\n\n🎓 جروب تانية ثانوي أزهر\n\nهدفنا إننا نجمع زملاءنا في مكان واحد لتبادل:\n📚 الملخصات والمذكرات التعليمية.\n📝 المراجعات والمعلومات الدراسية.\n💡 المناقشات وتبادل الفوائد.\n🤝 التعاون ومساعدة بعضنا في رحلتنا الدراسية.\n\nنسعى لتكوين مجتمع طلابي مميز، قائم على التعاون والاحترام والاستفادة.\n\n🔗 رابط الانضمام للجروب:\nhttps://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n✨ وجودك معانا إضافة لينا، ونتمنى لك دوام التوفيق والنجاح.\n\nإدارة الجروب 🌷",

    "📢 دعوة لطلاب الصف الثاني الثانوي الأزهري\n\nالسلام عليكم ورحمة الله وبركاته 🌹\n\nإلى زملائنا طلاب الصف الثاني الثانوي الأزهري، ندعوكم للانضمام إلى جروبنا التعليمي المخصص لطلاب الصف الثاني الثانوي الأزهري.\n\n🎓 جروب تانية ثانوي أزهر\n\nهدفنا إننا نجمع زملاءنا في مكان واحد لتبادل:\n📚 الملخصات والمذكرات التعليمية.\n📝 المراجعات والمعلومات الدراسية.\n💡 المناقشات وتبادل الفوائد.\n🤝 التعاون ومساعدة بعضنا في رحلتنا الدراسية.\n\nنسعى لتكوين مجتمع طلابي مميز، قائم على التعاون والاحترام والاستفادة.\n\n🔗 رابط الانضمام للجروب:\nhttps://chat.whatsapp.com/Di77Y4bbdyiByvQmUvIYeg?s=cl&p=a&iam=2\n\n✨ وجودك معانا إضافة لينا، ونتمنى لك دوام التوفيق والنجاح.\n\nإدارة الجروب 🌹\n—"
];

const AUTH_DIR = 'auth';
const STATE_FILE = 'state.json';
const LOCK_FILE = 'bot.lock';
const logger = pino({ level: 'silent' });
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const todayStr = () => new Date().toISOString().slice(0, 10);

fs.mkdirSync(AUTH_DIR, { recursive: true });

// ================= أدوات =================
function atomicWrite(file, content) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, file);
}

function loadState() {
    if (fs.existsSync(STATE_FILE)) {
        try {
            const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
            if (s.date !== todayStr()) {
                s.date = todayStr();
                s.accountSentToday = {};
            }
            s.targets = s.targets || {};
            s.accountSentToday = s.accountSentToday || {};
            return s;
        } catch (_) {}
    }
    return { date: todayStr(), targets: {}, accountSentToday: {} };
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

function acquireLock() {
    if (fs.existsSync(LOCK_FILE)) {
        const pid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8'), 10);
        let alive = false;
        try { process.kill(pid, 0); alive = true; } catch (_) {}
        if (alive && pid !== process.pid) {
            console.error(`🛑 البوت شغال بالفعل (PID: ${pid})`);
            process.exit(1);
        }
    }
    fs.writeFileSync(LOCK_FILE, String(process.pid));
}

function releaseLock() {
    try { fs.unlinkSync(LOCK_FILE); } catch (_) {}
}

// ================= واتساب =================
async function openSocket(acc, requestCode = false) {
    const { state, saveCreds } = await useMultiFileAuthState(path.join(AUTH_DIR, acc.id));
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
        const phone = acc.phone.replace(/[^0-9]/g, '');
        await delay(1500);
        const code = await sock.requestPairingCode(phone);
        const formatted = code.match(/.{1,4}/g)?.join('-') || code;
        console.log('\n════════════════════════════════════════');
        console.log(`🔑 رمز الاقتران (${acc.name} - +${phone}):`);
        console.log(`   👉  ${formatted}`);
        console.log('📲 الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف');
        console.log('════════════════════════════════════════\n');
    }
    return sock;
}

function waitForOpen(sock, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            sock.ev.off('connection.update', onUpdate);
            reject(new Error('انتهى وقت انتظار الاتصال'));
        }, timeoutMs);

        const onUpdate = ({ connection, lastDisconnect }) => {
            if (connection === 'open') {
                clearTimeout(timer);
                sock.ev.off('connection.update', onUpdate);
                resolve();
            } else if (connection === 'close') {
                const code = lastDisconnect?.error?.output?.statusCode;
                if (code === DisconnectReason.loggedOut) {
                    clearTimeout(timer);
                    sock.ev.off('connection.update', onUpdate);
                    reject(new Error('تم تسجيل الخروج'));
                }
            }
        };
        sock.ev.on('connection.update', onUpdate);
    });
}

// ================= الأوامر =================
async function pairAll() {
    console.log(`\n🔗 بدء ربط ${ACCOUNTS.length} حسابات...\n`);
    for (const acc of ACCOUNTS) {
        const credsPath = path.join(AUTH_DIR, acc.id, 'creds.json');
        if (fs.existsSync(credsPath)) {
            console.log(`✅ ${acc.name} مربوط بالفعل — تخطي.`);
            continue;
        }
        console.log(`▶️ ربط: ${acc.name} (+${acc.phone})`);
        try {
            const sock = await openSocket(acc, true);
            await waitForOpen(sock);
            console.log(`✅ تم ربط ${acc.name} بنجاح!`);
            try { sock.end(); } catch (_) {}
        } catch (e) {
            console.error(`❌ فشل ربط ${acc.name}: ${e.message}`);
        }
        await delay(3000);
    }
    console.log('\n🎉 انتهى الربط.');
}

function showStatus() {
    const numbers = loadNumbers();
    const state = loadState();
    const targets = state.targets || {};
    const sent = Object.values(targets).filter(t => t.status === 'sent').length;
    const skipped = Object.values(targets).filter(t => t.status === 'skipped').length;
    const failed = Object.values(targets).filter(t => t.status === 'failed').length;

    console.log('\n════════════════════════════════════════');
    console.log(`📋 إجمالي الأرقام: ${numbers.length}`);
    console.log(`✅ تم الإرسال: ${sent}`);
    console.log(`⏭️  مش على واتساب: ${skipped}`);
    console.log(`❌ فشل: ${failed}`);
    console.log(`⏳ متبقي: ${numbers.length - sent - skipped}`);
    console.log('— رسائل اليوم لكل حساب —');
    ACCOUNTS.forEach(acc => {
        console.log(`   • ${acc.name}: ${state.accountSentToday[acc.id] || 0}/${CONFIG.limitPerAccount}`);
    });
    console.log('════════════════════════════════════════\n');
}

async function runBroadcast(isTest = false) {
    acquireLock();
    const numbers = loadNumbers();
    const state = loadState();
    const targets = state.targets;
    const remaining = numbers.filter(n => !targets[n]);

    console.log(`\n📋 الإجمالي: ${numbers.length} | متبقي: ${remaining.length}`);
    if (remaining.length === 0) {
        console.log('✅ كل الأرقام تمت معالجتها!');
        releaseLock();
        return;
    }

    const limit = isTest ? CONFIG.testLimit : CONFIG.limitPerAccount;
    const sessions = [];

    for (let i = 0; i < ACCOUNTS.length; i++) {
        const acc = ACCOUNTS[i];
        if (!fs.existsSync(path.join(AUTH_DIR, acc.id, 'creds.json'))) {
            console.log(`⏭️ تخطي ${acc.name}: غير مربوط.`);
            continue;
        }
        console.log(`🔌 توصيل ${acc.name}...`);
        try {
            const sock = await openSocket(acc);
            await waitForOpen(sock);
            const session = {
                acc,
                index: i,
                sock,
                alive: true,
                message: MESSAGE_VARIANTS[i % MESSAGE_VARIANTS.length]
            };
            sessions.push(session);

            // إعادة توصيل تلقائية
            const attachReconnect = (s) => {
                s.sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
                    if (connection === 'close') {
                        const code = lastDisconnect?.error?.output?.statusCode;
                        if (code === DisconnectReason.loggedOut) {
                            s.alive = false;
                            console.log(`🛑 ${s.acc.name} خرج من الحساب — استبعاد.`);
                            return;
                        }
                        if (!s.alive) return;
                        console.log(`⚠️ ${s.acc.name} انقطع (${code}) — جاري إعادة التوصيل...`);
                        await delay(5000);
                        try {
                            const newSock = await openSocket(s.acc);
                            await waitForOpen(newSock);
                            s.sock = newSock;
                            attachReconnect(s);
                            console.log(`✅ تم إعادة توصيل ${s.acc.name}`);
                        } catch (e) {
                            console.error(`❌ فشل إعادة توصيل ${s.acc.name}: ${e.message}`);
                            s.alive = false;
                        }
                    }
                });
            };
            attachReconnect(session);
        } catch (e) {
            console.error(`❌ فشل توصيل ${acc.name}: ${e.message}`);
        }
    }

    if (sessions.length === 0) {
        console.error('❌ مفيش أي حساب مربوط! اختار 1 من القائمة أولاً.');
        releaseLock();
        return;
    }

    console.log(`\n🔁 التبديل شغال بين ${sessions.length} حسابات (حد ${limit}/حساب)...\n`);

    let rr = 0, processed = 0;

    for (const num of remaining) {
        if (targets[num]) continue; // قفل عالمي ضد التكرار

        let chosen = null;
        for (let t = 0; t < sessions.length; t++) {
            const cand = sessions[rr % sessions.length];
            rr++;
            if (!cand.alive) continue;
            if ((state.accountSentToday[cand.acc.id] || 0) < limit) {
                chosen = cand;
                break;
            }
        }

        if (!chosen) {
            console.log('\n🛑 كل الحسابات وصلت للحد اليومي.');
            break;
        }

        const jidInput = `${num}@s.whatsapp.net`;
        try {
            const [check] = await chosen.sock.onWhatsApp(jidInput);
            if (!check?.exists) {
                targets[num] = { status: 'skipped', at: new Date().toISOString() };
                saveState(state);
                console.log(`[${chosen.acc.id}] ${num} ⏭️ مش على واتساب`);
                processed++;
                await delay(rand(4, 8) * 1000);
                continue;
            }

            const targetJid = check.jid || jidInput;

            try {
                await chosen.sock.sendPresenceUpdate('composing', targetJid);
                await delay(rand(CONFIG.composingMinSec, CONFIG.composingMaxSec) * 1000);
            } catch (_) {}

            await chosen.sock.sendMessage(targetJid, { text: chosen.message });
            await chosen.sock.sendPresenceUpdate('paused', targetJid).catch(() => {});

            state.accountSentToday[chosen.acc.id] = (state.accountSentToday[chosen.acc.id] || 0) + 1;
            targets[num] = {
                status: 'sent',
                account: chosen.acc.id,
                jid: targetJid,
                at: new Date().toISOString()
            };
            saveState(state);
            processed++;
            console.log(`[${chosen.acc.id}] ${num} ✅ (${state.accountSentToday[chosen.acc.id]}/${limit}) | ${processed}/${remaining.length}`);

        } catch (err) {
            console.log(`[${chosen.acc.id}] ${num} ❌ ${err.message}`);
            if (/banned|blocked|forbidden|logged out/i.test(err.message)) {
                console.log(`🛑 ${chosen.acc.name} اتحظر/اتقفل — استبعاد!`);
                chosen.alive = false;
            } else {
                targets[num] = { status: 'failed', error: err.message, at: new Date().toISOString() };
                saveState(state);
            }
        }

        if (isTest && processed >= CONFIG.testLimit) {
            console.log(`\n🧪 انتهى وضع الاختبار (${CONFIG.testLimit} رسالة).`);
            break;
        }

        const waitSec = rand(CONFIG.delayMinSec, CONFIG.delayMaxSec);
        process.stdout.write(`   ⏳ انتظار ${waitSec} ثانية...\r`);
        await delay(waitSec * 1000);
    }

    console.log('\n✅ انتهت الجلسة.');
    for (const s of sessions) { try { s.sock.end(); } catch (_) {} }
    releaseLock();
}

// ================= القائمة التفاعلية =================
async function menu() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(res => rl.question(q, res));

    while (true) {
        console.log('\n╔══════════════════════════════════════╗');
        console.log('║      بوت تانية ثانوي أزهر v4.0      ║');
        console.log('╠══════════════════════════════════════╣');
        console.log('║ 1) ربط الحسابات (Pairing Code)       ║');
        console.log('║ 2) تجربة سريعة (10 رسائل فقط)        ║');
        console.log('║ 3) تشغيل الإرسال الكامل              ║');
        console.log('║ 4) عرض الحالة والتقدم                ║');
        console.log('║ 5) خروج                              ║');
        console.log('╚══════════════════════════════════════╝');
        const choice = (await ask('👉 اختر رقم: ')).trim();

        if (choice === '1') { rl.close(); return pairAll(); }
        if (choice === '2') { rl.close(); return runBroadcast(true); }
        if (choice === '3') { rl.close(); return runBroadcast(false); }
        if (choice === '4') { showStatus(); continue; }
        if (choice === '5') { rl.close(); process.exit(0); }
        console.log('❌ اختيار غير صحيح.');
    }
}

process.on('SIGINT', () => { releaseLock(); process.exit(0); });
process.on('SIGTERM', () => { releaseLock(); process.exit(0); });

// تشغيل مباشر حسب الوسيط أو القائمة
(async () => {
    const args = process.argv.slice(2);
    if (args.includes('pair')) return pairAll();
    if (args.includes('test')) return runBroadcast(true);
    if (args.includes('run')) return runBroadcast(false);
    if (args.includes('status')) return showStatus();
    return menu();
})();
