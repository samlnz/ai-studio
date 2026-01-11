import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import { Telegraf, Markup } from 'telegraf';
import fetch from 'node-fetch';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;
const APP_URL = process.env.APP_URL || 'https://pssbingo.vercel.app';
const PORT = process.env.PORT || 3001;
const DATA_FILE = path.join(__dirname, 'data', 'deposits.json');

const bot = BOT_TOKEN ? new Telegraf(BOT_TOKEN) : null;

async function loadDeposits() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    return JSON.parse(raw || '[]');
  } catch (e) {
    return [];
  }
}

async function saveDeposits(list) {
  try {
    await fs.mkdir(path.join(__dirname, 'data'), { recursive: true });
    await fs.writeFile(DATA_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save deposits:', e);
  }
}

if (bot) {
  bot.start((ctx) => {
    return ctx.reply('Welcome to SyncBingo. Forward your receipt to register a deposit.', {
      reply_markup: {
        inline_keyboard: [[{ text: 'Launch App', web_app: { url: APP_URL } }]]
      }
    });
  });

  bot.on('message', async (ctx) => {
    try {
      const msg = ctx.message;
      const text = msg.text || '';
      const forwarded = !!(msg.forward_from || msg.forward_from_chat || msg.forward_sender_name);

      if (forwarded || /transfer|upi|txid|reference|receipt/i.test(text)) {
        const deposits = await loadDeposits();
        const id = Date.now();
        const record = {
          id,
          from: ctx.from ? { id: ctx.from.id, name: `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim() } : null,
          text: text || '[Receipt Attached]',
          date: new Date().toISOString(),
          approved: false
        };
        deposits.push(record);
        await saveDeposits(deposits);

        await ctx.reply('✅ Received. Verification in progress.');
        if (ADMIN_CHAT_ID) {
          bot.telegram.sendMessage(ADMIN_CHAT_ID, `New Deposit (${id}) from ${record.from?.name}\n\n${record.text}`).catch(() => {});
        }
        return;
      }
    } catch (e) {
      console.error('Bot message error', e);
    }
  });

  bot.launch().catch(err => console.error('Bot launch error:', err));
}

const app = express();
app.use(cors());
app.use(express.json());

// Dist is in the root, bot.js is in /server/
const distPath = path.resolve(__dirname, '../dist');

// Serve static assets
app.use(express.static(distPath));

const ADMIN_USER = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASSWORD || 'password';

function requireAdminAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Basic ')) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Admin"');
    return res.status(401).send('Unauthorized');
  }
  const [user, pass] = Buffer.from(auth.split(' ')[1], 'base64').toString().split(':');
  if (user === ADMIN_USER && pass === ADMIN_PASS) return next();
  return res.status(403).send('Forbidden');
}

app.get('/admin/deposits', async (req, res) => {
  const list = await loadDeposits();
  res.json(list);
});

app.post('/admin/approve/:id', requireAdminAuth, async (req, res) => {
  const id = Number(req.params.id);
  const deposits = await loadDeposits();
  const idx = deposits.findIndex(d => d.id === id);
  if (idx === -1) return res.status(404).send('Not found');
  deposits[idx].approved = true;
  await saveDeposits(deposits);
  
  if (bot && deposits[idx].from?.id) {
    bot.telegram.sendMessage(deposits[idx].from.id, `✅ Your deposit ${id} approved.`).catch(() => {});
  }
  res.json({ ok: true });
});

// Catch-all to serve index.html for React Router
app.get('*', (req, res) => {
  res.sendFile(path.join(distPath, 'index.html'), (err) => {
    if (err) {
      res.status(500).send("Please run 'npm run build' to generate frontend assets.");
    }
  });
});

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
