const { 
    default: makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason,
    fetchLatestBaileysVersion
} = require("@whiskeysockets/baileys")
const fs = require('fs')
const pino = require('pino')
const qrcode = require('qrcode-terminal')

// --- Banco de Dados ---
if (!fs.existsSync('./database.json')) fs.writeFileSync('./database.json', JSON.stringify({ usuarios: {}, grupos: {} }))
let db = JSON.parse(fs.readFileSync('./database.json'))
const saveDB = () => fs.writeFileSync('./database.json', JSON.stringify(db, null, 2))

// --- Configurações ---
const donoNumero = '5511987707368@s.whatsapp.net'
const prefix = '.'      
const prefixDono = '+'  

async function startMyhem() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_myhem')
    const { version } = await fetchLatestBaileysVersion()
    
    const conn = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        auth: state,
        printQRInTerminal: false,
        browser: ["Myhem Bot", "Chrome", "1.0.0"]
    })

    conn.ev.on('creds.update', saveCreds)
    
    conn.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update
        if (qr) qrcode.generate(qr, { small: true })
        if (connection === 'open') console.log('✅ MYHEM CONECTADO E ATIVO!')
        if (connection === 'close') {
            const shouldReconnect = (lastDisconnect.error)?.output?.statusCode !== DisconnectReason.loggedOut
            if (shouldReconnect) startMyhem()
        }
    })

    conn.ev.on('messages.upsert', async chatUpdate => {
        try {
            const mek = chatUpdate.messages[0]
            if (!mek.message || mek.key.fromMe) return
            
            const from = mek.key.remoteJid
            const type = Object.keys(mek.message)[0]
            const sender = mek.key.participant || mek.key.remoteJid
            const isGroup = from.endsWith('@g.us')
            
            const body = (type === 'conversation') ? mek.message.conversation : (type === 'extendedTextMessage') ? mek.message.extendedTextMessage.text : ''
            const isCmd = body.startsWith(prefix)
            const isCmdDono = body.startsWith(prefixDono)
            
            const command = isCmd ? body.slice(prefix.length).trim().split(/ +/).shift().toLowerCase() : 
                            isCmdDono ? body.slice(prefixDono.length).trim().split(/ +/).shift().toLowerCase() : ''
            
            const args = body.trim().split(/ +/).slice(1)
            const q = args.join(' ')

            // --- REGISTRO SEGURO (CONFORME SOLICITADO) ---
            if (!db.usuarios[sender]) {
                db.usuarios[sender] = { msg: 0, adv: 0 }
                saveDB()
            }
            db.usuarios[sender].msg += 1
            
            if (isGroup && !db.grupos[from]) {
                db.grupos[from] = { 
                    ativado: false, 
                    antilink: false 
                }
                saveDB() // Salva imediatamente para evitar erro de undefined
            }

            const isDono = sender === donoNumero
            
            // Variáveis de grupo protegidas
            let groupMetadata = isGroup ? await conn.groupMetadata(from).catch(() => ({})) : {}
            let participants = isGroup ? (groupMetadata.participants || []) : []
            let groupAdmins = participants.filter(v => v.admin !== null).map(v => v.id)
            
            const isAdmin = groupAdmins.includes(sender)
            const isBotAdmin = groupAdmins.includes((conn.user.id.split(':')[0] || conn.user.id) + '@s.whatsapp.net')

            // --- Lógica de Ativação ---
            if (isCmdDono && command === 'ativar') {
                if (!isDono) return
                if (!isGroup) return conn.sendMessage(from, { text: "❌ Comando apenas para grupos." })
                db.grupos[from].ativado = true
                saveDB()
                return conn.sendMessage(from, { text: "✅ *MYHEM BOT ATIVADO!*" })
            }

            if (isCmdDono && command === 'desativar') {
                if (!isDono) return
                db.grupos[from].ativado = false
                saveDB()
                return conn.sendMessage(from, { text: "❌ *MYHEM BOT DESATIVADO!*" })
            }

            // Trava de funcionamento
            if (isGroup && !db.grupos[from].ativado && !isDono) return

            // --- Segurança (Anti-Link) ---
            if (isGroup && db.grupos[from].antilink && body.includes('chat.whatsapp.com')) {
                if (!isAdmin && isBotAdmin) {
                    await conn.sendMessage(from, { delete: mek.key })
                    await conn.groupParticipantsUpdate(from, [sender], "remove")
                    return
                }
            }

            if (!isCmd && !isCmdDono) return

            const criarMenu = (titulo, comandos) => {
                let m = `┌───⊷ 🕷️ 『 **${titulo}** 』\n`
                comandos.forEach(c => m += `│ 🕷️ ${prefix}${c}\n`)
                m += `└──────────────⊷\n`
                return m
            }

            switch (command) {
                case 'menu':
                case 'help':
                    let header = `┏──⊷ 🕷️ 『 **MYHEM BOT** 』\n│ Olá, @${sender.split('@')[0]}\n┗━━━━━━━━━━━━━⊷\n\n`
                    let cat = criarMenu("CATEGORIAS", ["menumemb", "menuadm", "menudono", "seguranca"])
                    conn.sendMessage(from, { text: header + cat, mentions: [sender] })
                    break

                case 'menumemb':
                    conn.sendMessage(from, { text: criarMenu("MEMBROS", ["perfil", "ranking", "ping"]) })
                    break

                case 'perfil':
                    const pp = await conn.profilePictureUrl(sender, 'image').catch(_ => 'https://telegra.ph/file/029fed2991fa9a27f66a7.jpg')
                    conn.sendMessage(from, { image: { url: pp }, caption: `👤 *PERFIL:* @${sender.split('@')[0]}\n🕷️ *Msgs:* ${db.usuarios[sender].msg}`, mentions: [sender] })
                    break

                case 'menuadm':
                    if (!isAdmin && !isDono) return conn.sendMessage(from, { text: "❌ Acesso negado." })
                    conn.sendMessage(from, { text: criarMenu("ADMINISTRAÇÃO", ["ban @user", "marcar", "hidetag"]) })
                    break

                case 'seguranca':
                    if (!isAdmin && !isDono) return
                    conn.sendMessage(from, { text: criarMenu("SEGURANÇA", ["antilink on/off", "adv @user"]) })
                    break

                case 'ban':
                    if (!isAdmin || !isBotAdmin) return
                    let banUser = mek.message.extendedTextMessage?.contextInfo?.mentionedJid[0] || (q.replace(/[^0-9]/g, '') + '@s.whatsapp.net')
                    if (banUser.length < 15) return
                    await conn.groupParticipantsUpdate(from, [banUser], "remove")
                    break

                case 'marcar':
                    if (!isAdmin) return
                    conn.sendMessage(from, { text: q || '📢 Chamada!', mentions: participants.map(v => v.id) })
                    break

                case 'antilink':
                    if (!isAdmin) return
                    db.grupos[from].antilink = (q === 'on')
                    saveDB()
                    conn.sendMessage(from, { text: `🛡️ Anti-link: ${db.grupos[from].antilink ? 'LIGADO' : 'DESLIGADO'}` })
                    break

                case 'dn':
                case 'menudono':
                    if (!isDono) return
                    conn.sendMessage(from, { text: criarMenu("DONO", ["ativar", "desativar", "ping"]) })
                    break

                case 'ping':
                    const s = Date.now()
                    conn.sendMessage(from, { text: `⚡ Latência: ${Date.now() - s}ms` })
                    break
            }
        } catch (e) { 
            console.log("Erro: ", e.message) 
        }
    })
}

startMyhem()
