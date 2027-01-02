require('dotenv').config();
const ccxt = require('ccxt');
const express = require('express');
const cors = require('cors');
const https = require('https');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const zlib = require('zlib');

const app = express();
app.use(cors());
app.use(express.json());

const POSITIONS_FILE = path.join(__dirname, 'positions.json');
const PAPER_BALANCES_FILE = path.join(__dirname, 'paper_balances.json');
const HISTORY_FILE = path.join(__dirname, 'history.json');
let tradeHistory = [];

try {
  if (fs.existsSync(HISTORY_FILE)) {
    tradeHistory = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')) || [];
  }
} catch (e) {
  tradeHistory = [];
}

function recordTradeHistory(entry) {
  tradeHistory.unshift({
    id: Date.now(),
    time: new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
    ...entry
  });
  if (tradeHistory.length > 50) tradeHistory.pop();
  try {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(tradeHistory, null, 2));
  } catch (e) {}
}

function fetchJson(url) {
  const parseSafe = (text) => {
    const clean = (text || '').trim();
    if (!clean.startsWith('{') && !clean.startsWith('[')) {
      throw new Error('Воркер временно вернул HTML вместо JSON');
    }
    return JSON.parse(clean);
  };

  if (typeof fetch === 'function') {
    return fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ZlataBot/1.0' }
    })
      .then(r => r.text())
      .then(parseSafe);
  }

  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 ZlataBot/1.0' } }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try { resolve(parseSafe(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

// Инициализация 6 бирж из .env
const exchanges = {};

if (process.env.BYBIT_KEY && process.env.BYBIT_SECRET) {
  exchanges['Bybit Spot'] = new ccxt.bybit({
    apiKey: process.env.BYBIT_KEY,
    secret: process.env.BYBIT_SECRET,
    enableRateLimit: true,
    options: { defaultType: 'spot', adjustForTimeDifference: true, recvWindow: 20000 }
  });
  exchanges['Bybit Perp'] = new ccxt.bybit({
    apiKey: process.env.BYBIT_KEY,
    secret: process.env.BYBIT_SECRET,
    enableRateLimit: true,
    options: { defaultType: 'linear', adjustForTimeDifference: true, recvWindow: 20000 }
  });
}

if (process.env.BINGX_API_KEY && process.env.BINGX_SECRET) {
  exchanges['BingX Spot'] = new ccxt.bingx({ apiKey: process.env.BINGX_API_KEY, secret: process.env.BINGX_SECRET, enableRateLimit: true, options: { defaultType: 'spot' } });
  exchanges['BingX Perp'] = new ccxt.bingx({ apiKey: process.env.BINGX_API_KEY, secret: process.env.BINGX_SECRET, enableRateLimit: true, options: { defaultType: 'swap' } });
}

if (process.env.PHEMEX_API_KEY && process.env.PHEMEX_SECRET) {
  exchanges['Phemex Spot'] = new ccxt.phemex({ apiKey: process.env.PHEMEX_API_KEY, secret: process.env.PHEMEX_SECRET, enableRateLimit: true, options: { defaultType: 'spot' } });
  exchanges['Phemex Perp'] = new ccxt.phemex({ apiKey: process.env.PHEMEX_API_KEY, secret: process.env.PHEMEX_SECRET, enableRateLimit: true, options: { defaultType: 'swap' } });
}

if (process.env.TOOBIT_API_KEY && process.env.TOOBIT_SECRET) {
  exchanges['Toobit Spot'] = new ccxt.toobit({ apiKey: process.env.TOOBIT_API_KEY, secret: process.env.TOOBIT_SECRET, enableRateLimit: true, options: { defaultType: 'spot' } });
  exchanges['Toobit Perp'] = new ccxt.toobit({ apiKey: process.env.TOOBIT_API_KEY, secret: process.env.TOOBIT_SECRET, enableRateLimit: true, options: { defaultType: 'swap' } });
}

if (process.env.OKX_KEY && process.env.OKX_SECRET && process.env.OKX_PASS) {
  exchanges['OKX Spot'] = new ccxt.okx({
    apiKey: process.env.OKX_KEY,
    secret: process.env.OKX_SECRET,
    password: process.env.OKX_PASS,
    enableRateLimit: true,
    options: { defaultType: 'spot' }
  });
  exchanges['OKX Perp'] = new ccxt.okx({
    apiKey: process.env.OKX_KEY,
    secret: process.env.OKX_SECRET,
    password: process.env.OKX_PASS,
    enableRateLimit: true,
    options: { defaultType: 'swap' }
  });
}

if (process.env.HYPERLIQUID_WALLET_ADDRESS && process.env.HYPERLIQUID_PRIVATE_KEY) {
  exchanges['Hyperliquid Spot'] = new ccxt.hyperliquid({
    walletAddress: process.env.HYPERLIQUID_WALLET_ADDRESS,
    privateKey: process.env.HYPERLIQUID_PRIVATE_KEY,
    options: { defaultType: 'spot' }
  });
  exchanges['Hyperliquid Perp'] = new ccxt.hyperliquid({
    walletAddress: process.env.HYPERLIQUID_WALLET_ADDRESS,
    privateKey: process.env.HYPERLIQUID_PRIVATE_KEY,
    options: { defaultType: 'swap' }
  });
}
// Публичные клиенты без ключей для чтения стаканов в тестовом режиме (Dry-Run)
if (!exchanges['Bybit Perp']) {
  exchanges['Bybit Spot'] = new ccxt.bybit({ options: { defaultType: 'spot' } });
  exchanges['Bybit Perp'] = new ccxt.bybit({ options: { defaultType: 'linear' } });
}
if (!exchanges['OKX Perp']) {
  exchanges['OKX Spot'] = new ccxt.okx({ options: { defaultType: 'spot' } });
  exchanges['OKX Perp'] = new ccxt.okx({ options: { defaultType: 'swap' } });
}
if (!exchanges['Hyperliquid Perp']) {
  exchanges['Hyperliquid Spot'] = new ccxt.hyperliquid({ options: { defaultType: 'spot' } });
  exchanges['Hyperliquid Perp'] = new ccxt.hyperliquid({ options: { defaultType: 'swap' } });
}

let botConfig = {
  active: false,
  dryRun: true,
  filterType: 'all',
  allowedExchanges: ['Bybit', 'BingX', 'Phemex', 'Toobit', 'OKX', 'Hyperliquid'],
  tradeSizeUsd: 25,
  tradeSizePct: 25,
  minProfitUsd: 0.10,
  maxSlippagePct: 0.08,
  minEntrySpreadPct: 0.65,
  maxSafeSpreadPct: 2.20,
  maxNegativeFundingPct: -0.10,
  stopLossSpreadExpandPct: 0.55,
  maxOpenPositions: 8,
  maxHoldMinutes: 60
};

let paperBalances = {
  bybit: 100,
  okx: 100,
  bingx: 100,
  phemex: 100,
  toobit: 100,
  hyperliquid: 100
};

try {
  if (fs.existsSync(PAPER_BALANCES_FILE)) {
    paperBalances = { ...paperBalances, ...JSON.parse(fs.readFileSync(PAPER_BALANCES_FILE, 'utf8')) };
  }
} catch (e) {}

function savePaperBalances() {
  try {
    fs.writeFileSync(PAPER_BALANCES_FILE, JSON.stringify(paperBalances, null, 2));
  } catch (e) {}
}

function getExId(marketName) {
  return (marketName || '').split(' ')[0].toLowerCase();
}

let stats = { wins: 0, aborts: 0, totalPnl: 0 };
let logs = [];
let cooldown = new Set();
let isRunningCycle = false;
let isMonitoringExits = false;
let activePositions = [];
let lastLocalScanCache = { ts: 0, data: [] };

const liveOrderbooks = {};
let wsTriggerTimer = null;

try {
  if (fs.existsSync(POSITIONS_FILE)) {
    activePositions = JSON.parse(fs.readFileSync(POSITIONS_FILE, 'utf8')) || [];
  }
} catch (e) {
  activePositions = [];
}

function savePositions() {
  try {
    fs.writeFileSync(POSITIONS_FILE, JSON.stringify(activePositions, null, 2));
  } catch (e) {}
}

function addLog(tag, msg) {
  const line = '[' + new Date().toLocaleTimeString('ru-RU', { hour12: false }) + '] [' + tag + '] ' + msg;
  console.log(line);
  logs.push(line);
  if (logs.length > 100) logs.shift();
}

function isExchangeAllowed(marketName) {
  if (!exchanges[marketName]) return false;
  return botConfig.allowedExchanges.some(ex => marketName.toLowerCase().includes(ex.toLowerCase()));
}

function getCcxtSymbol(pair, marketName) {
  if (marketName.includes('Hyperliquid')) {
    const base = pair.split('/')[0];
    return marketName.includes('Perp') ? base + '/USDC:USDC' : base + '/USDC';
  }
  return marketName.includes('Perp') ? pair + ':USDT' : pair;
}

function getQuoteCurrency(marketName) {
  return marketName.includes('Hyperliquid') ? 'USDC' : 'USDT';
}

function getExactFeePct(marketName) {
  const v = (marketName || '').toLowerCase();
  const isPerp = v.includes('perp') || v.includes('swap') || v.includes('fut');

  if (v.includes('hyperliquid')) return isPerp ? 0.045 : 0.070;
  if (v.includes('bingx'))       return isPerp ? 0.050 : 0.100;
  if (v.includes('okx'))         return isPerp ? 0.050 : 0.100;
  if (v.includes('bybit'))       return isPerp ? 0.055 : 0.100;
  if (v.includes('phemex'))      return isPerp ? 0.060 : 0.100;
  if (v.includes('toobit'))      return isPerp ? 0.080 : 0.100;

  return isPerp ? 0.055 : 0.100;
}

function calcOrderBookVWAP(levels, targetUsd, isBuy) {
  let remUsd = targetUsd;
  let totalCoins = 0;
  for (const [price, amount] of levels) {
    const levelUsd = price * amount;
    if (levelUsd >= remUsd) {
      totalCoins += remUsd / price;
      remUsd = 0;
      break;
    } else {
      totalCoins += amount;
      remUsd -= levelUsd;
    }
  }
  if (remUsd > 0 || totalCoins === 0) return null;
  const vwap = targetUsd / totalCoins;
  const bestPrice = levels[0][0];
  const slippagePct = isBuy
    ? ((vwap - bestPrice) / bestPrice) * 100
    : ((bestPrice - vwap) / bestPrice) * 100;
  return { vwap, totalCoins, slippagePct };
}

function calcExitVWAPByCoins(levels, targetCoins) {
  let remCoins = targetCoins;
  let totalUsd = 0;
  for (const [price, amount] of levels) {
    if (amount >= remCoins) {
      totalUsd += remCoins * price;
      remCoins = 0;
      break;
    } else {
      totalUsd += amount * price;
      remCoins -= amount;
    }
  }
  if (remCoins > 0 || targetCoins <= 0) return null;
  return totalUsd / targetCoins;
}

// =========================================================================
// ПОТОКОВЫЙ WEBSOCKET-ДВИЖОК (BYBIT + OKX + BINGX)
// =========================================================================
const WS_TOP_SYMBOLS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'SUIUSDT',
  'AVAXUSDT', 'PEPEUSDT', 'WIFUSDT', 'APTUSDT', 'ARBUSDT', 'OPUSDT',
  'NEARUSDT', 'TONUSDT', 'LINKUSDT', 'ADAUSDT', 'INJUSDT', 'TIAUSDT',
  'SEIUSDT', 'FETUSDT', 'RENDERUSDT', 'ONDOUSDT', 'ENAUSDT', 'STRKUSDT'
];

function updateLiveQuote(pair, marketName, ask, bid) {
  if (!ask || !bid || ask <= 0 || bid <= 0) return;
  if (!liveOrderbooks[pair]) liveOrderbooks[pair] = {};
  liveOrderbooks[pair][marketName] = { ask, bid, ts: Date.now() };

  if (!botConfig.active || isRunningCycle || !isExchangeAllowed(marketName)) return;
  const quotes = liveOrderbooks[pair];
  for (const [otherMarket, otherQ] of Object.entries(quotes)) {
    if (otherMarket === marketName || !isExchangeAllowed(otherMarket)) continue;
    if (Date.now() - otherQ.ts > 5000) continue;
    if (marketName.split(' ')[0] === otherMarket.split(' ')[0]) continue;
    // Только межбиржевой Perp <-> Perp
    if (!marketName.includes('Perp') || !otherMarket.includes('Perp')) continue;

    const spread1 = ((otherQ.bid - ask) / ask) * 100;
    const spread2 = ((bid - otherQ.ask) / otherQ.ask) * 100;
    const maxSp = Math.max(spread1, spread2);

    if (maxSp >= 0.65 && maxSp <= 2.20 && !cooldown.has(pair + marketName + otherMarket)) {
      if (!wsTriggerTimer) {
        wsTriggerTimer = setTimeout(() => {
          wsTriggerTimer = null;
          executeCycle();
        }, 10);
      }
      break;
    }
  }
}

function startBybitWebSocket() {
  if (!exchanges['Bybit Perp']) return;
  const wsUrl = ['wss://', 'stream.bybit.', 'com/v5/public/linear'].join('');
const ws = new WebSocket(wsUrl);
let pingTimer = null;
ws.on('open', () => {
const args = WS_TOP_SYMBOLS.map(s => 'tickers.' + s);
ws.send(JSON.stringify({ op: 'subscribe', args }));
pingTimer = setInterval(() => {
if (ws.readyState === WebSocket.OPEN) {
ws.send(JSON.stringify({ op: 'ping' }));
}
}, 20000);
addLog('WS-ПОТОК', 'Bybit Perp WebSocket подключён (' + WS_TOP_SYMBOLS.length + ' пар)');
});
ws.on('message', (raw) => {
try {
const msg = JSON.parse(raw);
if (msg.topic && msg.topic.startsWith('tickers.') && msg.data) {
const d = msg.data;
const sym = (d.symbol || '').replace('USDT', '/USDT');
const prev = liveOrderbooks[sym]?.['Bybit Perp'] || {};
const ask = d.ask1Price ? Number(d.ask1Price) : prev.ask;
const bid = d.bid1Price ? Number(d.bid1Price) : prev.bid;
if (ask && bid) updateLiveQuote(sym, 'Bybit Perp', ask, bid);
}
} catch (e) {}
});
ws.on('close', () => {
clearInterval(pingTimer);
setTimeout(startBybitWebSocket, 3000);
});
ws.on('error', () => {});
}
function startOkxWebSocket() {
if (!exchanges['OKX Perp']) return;
const wsUrl = ['wss://', 'ws.okx.', 'com:8443/ws/v5/public'].join('');
const ws = new WebSocket(wsUrl);
ws.on('open', () => {
const args = WS_TOP_SYMBOLS.map(s => ({
channel: 'bbo-tbt',
instId: s.replace('USDT', '-USDT-SWAP')
}));
ws.send(JSON.stringify({ op: 'subscribe', args }));
addLog('WS-ПОТОК', 'OKX Perp WebSocket подключён (поток BBO)');
});
ws.on('message', (raw) => {
try {
const msg = JSON.parse(raw);
if (msg.arg?.channel === 'bbo-tbt' && Array.isArray(msg.data) && msg.data[0]) {
  const d = msg.data[0];
  const sym = msg.arg.instId.replace('-USDT-SWAP', '/USDT');
  const ask = d.asks?.[0]?.[0] ? Number(d.asks[0][0]) : 0;
  const bid = d.bids?.[0]?.[0] ? Number(d.bids[0][0]) : 0;

if (ask && bid) updateLiveQuote(sym, 'OKX Perp', ask, bid);
}
} catch (e) {}
});
ws.on('close', () => setTimeout(startOkxWebSocket, 3000));
ws.on('error', () => {});
}
function startBingxWebSocket() {
if (!exchanges['BingX Perp']) return;
const wsUrl = ['wss://', 'open-api-swap.', 'bingx.com', '/swap-market'].join('');
const ws = new WebSocket(wsUrl);
ws.on('open', () => {
WS_TOP_SYMBOLS.forEach((s, idx) => {
const symbol = s.replace('USDT', '-USDT');
ws.send(JSON.stringify({
id: 'bingx-' + idx,
reqType: 'sub',
dataType: symbol + '@bookTicker'
}));
});
addLog('WS-ПОТОК', 'BingX Perp WebSocket подключён (' + WS_TOP_SYMBOLS.length + ' пар @bookTicker)');
});
ws.on('message', (raw) => {
try {
let text = '';
if (Buffer.isBuffer(raw)) {
try {
text = zlib.gunzipSync(raw).toString('utf8');
} catch (e) {
text = raw.toString('utf8');
}
} else {
text = String(raw);
}
if (text === 'Ping') {
ws.send('Pong');
return;
}
const msg = JSON.parse(text);
if (msg.dataType && msg.dataType.endsWith('@bookTicker') && msg.data) {
const d = msg.data;
const sym = msg.dataType.replace('@bookTicker', '').replace('-USDT', '/USDT');
const ask = d.a ? Number(d.a) : 0;
const bid = d.b ? Number(d.b) : 0;
if (ask && bid) updateLiveQuote(sym, 'BingX Perp', ask, bid);
}
} catch (e) {}
});
ws.on('close', () => setTimeout(startBingxWebSocket, 3000));
ws.on('error', () => {});
}
// =========================================================================
// ГИБРИДНЫЙ СКАНЕР (ТОЛЬКО МЕЖБИРЖЕВОЙ PERP <-> PERP, СПРЕД 0.65% - 2.20%)
// =========================================================================
async function refreshRestTickersBackground() {
const activeMarkets = Object.keys(exchanges).filter(name => isExchangeAllowed(name) && name.includes('Perp'));
if (activeMarkets.length < 2) return;
await Promise.allSettled(
activeMarkets.map(async (marketName) => {
const ex = exchanges[marketName];
if (!ex || typeof ex.fetchTickers !== 'function') return;
try {
const tickers = await ex.fetchTickers();
for (const [rawSym, t] of Object.entries(tickers || {})) {
let normPair = null;
if (marketName.includes('Hyperliquid')) {
if (rawSym.endsWith('/USDC:USDC')) {
normPair = rawSym.split('/')[0] + '/USDT';
}
} else if (rawSym.endsWith('/USDT:USDT')) {
normPair = rawSym.replace(':USDT', '');
}
if (!normPair) continue;
const ask = Number(t.ask || 0);
const bid = Number(t.bid || 0);
const vol = Number(t.quoteVolume || 0);
if (ask <= 0 || bid <= 0) continue;
if (vol > 0 && vol < 300000) continue;
if (!liveOrderbooks[normPair]) liveOrderbooks[normPair] = {};
const existing = liveOrderbooks[normPair][marketName];
if (!existing || Date.now() - existing.ts > 1500) {
liveOrderbooks[normPair][marketName] = { ask, bid, ts: Date.now() };
}
}
} catch (e) {}
})
);
}
setInterval(refreshRestTickersBackground, 2000);
async function scanLocalSpreads() {
if (Object.keys(liveOrderbooks).length === 0) {
await refreshRestTickersBackground();
}
const results = [];
const now = Date.now();
const minSp = Number(botConfig.minEntrySpreadPct || 0.65);
const maxSp = Number(botConfig.maxSafeSpreadPct || 2.20);
for (const [pair, marketObj] of Object.entries(liveOrderbooks)) {
const entries = Object.entries(marketObj).filter(([m, q]) => isExchangeAllowed(m) && m.includes('Perp') && now - q.ts < 8000);
if (entries.length < 2) continue;
for (let i = 0; i < entries.length; i++) {
for (let j = 0; j < entries.length; j++) {
if (i === j) continue;
const [buyMarket, buyLeg] = entries[i];
const [sellMarket, sellLeg] = entries[j];
const buyBaseEx = buyMarket.split(' ')[0];
const sellBaseEx = sellMarket.split(' ')[0];
if (buyBaseEx === sellBaseEx) continue;
const spreadPct = ((sellLeg.bid - buyLeg.ask) / buyLeg.ask) * 100;
if (spreadPct >= minSp && spreadPct <= maxSp) {
results.push({
pair,
route: buyMarket + ' → ' + sellMarket,
buyPrice: buyLeg.ask,
sellPrice: sellLeg.bid,
spread: Number(spreadPct.toFixed(3)),
type: 'f_f',
source: 'hybrid-ws'
});
}
}
}
}
results.sort((a, b) => b.spread - a.spread);
lastLocalScanCache = { ts: now, data: results };
return results;
}
// =========================================================================
// МОДУЛЬ ВЫХОДА: ТЕЙК-ПРОФИТ + ЗАЩИТНЫЙ СТОП-ЛОСС ПРИ РАСШИРЕНИИ СПРЕДА
// =========================================================================
async function monitorOpenPositions(forceCloseAll = false) {
if (isMonitoringExits || activePositions.length === 0) return;
isMonitoringExits = true;
try {
const remaining = [];
for (const pos of activePositions) {
const buyEx = exchanges[pos.buyExName];
const sellEx = exchanges[pos.sellExName];
if (!buyEx || !sellEx) {
remaining.push(pos);
continue;
}
try {
const [book1, book2] = await Promise.all([
buyEx.fetchOrderBook(pos.buySymbol, 5),
sellEx.fetchOrderBook(pos.sellSymbol, 5)
]);
const exitBid1 = calcExitVWAPByCoins(book1?.bids || [], pos.coinAmount) || Number(book1?.bids?.[0]?.[0] || 0);
const exitAsk2 = calcExitVWAPByCoins(book2?.asks || [], pos.coinAmount) || Number(book2?.asks?.[0]?.[0] || 0);
if (!exitBid1 || !exitAsk2) {
remaining.push(pos);
continue;
}
const entrySpreadPct = pos.entryBuyPrice
? ((pos.entrySellPrice - pos.entryBuyPrice) / pos.entryBuyPrice) * 100
: 0.65;
const currentSpreadPct = ((exitAsk2 - exitBid1) / exitBid1) * 100;
const holdMinutes = (Date.now() - pos.openedAt) / (1000 * 60);
const holdSeconds = Math.round((Date.now() - pos.openedAt) / 1000);
const pnlLeg1 = (exitBid1 - pos.entryBuyPrice) * pos.coinAmount;
const pnlLeg2 = (pos.entrySellPrice - exitAsk2) * pos.coinAmount;
const exitFeePct = getExactFeePct(pos.buyExName) + getExactFeePct(pos.sellExName);
const exitFeesUsd = pos.tradeSizeUsd * (exitFeePct / 100);
const realizedNetPnl = pnlLeg1 + pnlLeg2 - pos.entryFeesUsd - exitFeesUsd;
pos.currentSpreadPct = Number(currentSpreadPct.toFixed(3));
pos.unrealizedPnl = Number(realizedNetPnl.toFixed(3));
const targetProfit = Math.max(0.08, Number(botConfig.minProfitUsd || 0.10));
const maxMins = Number(botConfig.maxHoldMinutes || 60);
const maxExpand = Number(botConfig.stopLossSpreadExpandPct || 0.55);
const isProfitReached = realizedNetPnl >= targetProfit;
const isStopLoss = (currentSpreadPct - entrySpreadPct) >= maxExpand;
const isTimedOut = holdMinutes >= maxMins;
if (!forceCloseAll && !isProfitReached && !isStopLoss && !isTimedOut) {
remaining.push(pos);
continue;
}
const exitReason = forceCloseAll
? 'Ручное принудительное закрытие'
: isProfitReached
? 'Тейк-профит +' + realizedNetPnl.toFixed(2) + ' USD за ' + holdSeconds + 'с (спред ' + currentSpreadPct.toFixed(3) + '%)'
: isStopLoss
? 'Стоп-лосс: спред расширился на +' + (currentSpreadPct - entrySpreadPct).toFixed(2) + '% (' + currentSpreadPct.toFixed(2) + '%)'
: 'Тайм-аут ' + maxMins + ' мин';
if (pos.dryRun) {
if (realizedNetPnl >= 0) stats.wins++;
else stats.aborts++;
stats.totalPnl += realizedNetPnl;
const buyId = getExId(pos.buyExName);
const sellId = getExId(pos.sellExName);
const halfPnl = realizedNetPnl / 2;
if (paperBalances[buyId] !== undefined) paperBalances[buyId] = Math.max(0, Number((paperBalances[buyId] + halfPnl).toFixed(4)));
if (paperBalances[sellId] !== undefined) paperBalances[sellId] = Math.max(0, Number((paperBalances[sellId] + halfPnl).toFixed(4)));
savePaperBalances();
        recordTradeHistory({
          type: 'Арбитраж: ' + pos.pair,
          amount: Number(realizedNetPnl.toFixed(2)),
          network: pos.route + ' (ТЕСТ)',
          status: 'Выполнено'
        });

addLog(
isProfitReached ? 'ЗАКРЫТО (ТЕСТ +)' : isStopLoss ? 'СТОП-ЛОСС (ТЕСТ)' : 'ТАЙМ-АУТ (ТЕСТ)',
pos.pair + ' (' + pos.route + ') | ' + exitReason + ' | Итог: ' + (realizedNetPnl >= 0 ? '+' : '') + realizedNetPnl.toFixed(2) + ' USD'
);
continue;
}
addLog('ВЫХОД', 'Закрытие ' + pos.coinAmount + ' ' + pos.pair + ' (' + exitReason + ')...');
const params1 = pos.buyExName.includes('Perp') ? { reduceOnly: true } : {};
const params2 = pos.sellExName.includes('Perp') ? { reduceOnly: true } : {};
const [close1, close2] = await Promise.allSettled([
buyEx.createMarketSellOrder(pos.buySymbol, pos.coinAmount, params1),
sellEx.createMarketBuyOrder(pos.sellSymbol, pos.coinAmount, params2)
]);
if (close1.status === 'fulfilled' && close2.status === 'fulfilled') {
if (realizedNetPnl >= 0) stats.wins++;
else stats.aborts++;
stats.totalPnl += realizedNetPnl;
        recordTradeHistory({
          type: 'Арбитраж: ' + pos.pair,
          amount: Number(realizedNetPnl.toFixed(2)),
          network: pos.route + ' (LIVE)',
          status: 'Выполнено'
        });

addLog('УСПЕХ ВЫХОДА', pos.pair + ' закрыт! Чистый итог: ' + (realizedNetPnl >= 0 ? '+' : '') + realizedNetPnl.toFixed(2) + ' USD');
} else {
addLog('ВНИМАНИЕ ВЫХОД', pos.pair + ': Одна из ног не закрылась автоматически (' + (close1.reason?.message || close2.reason?.message || 'ошибка API') + ')!');
remaining.push(pos);
}
} catch (err) {
addLog('ОШИБКА МОНИТОРИНГА', pos.pair + ': ' + err.message);
remaining.push(pos);
}
}
activePositions = remaining;
savePositions();
} finally {
isMonitoringExits = false;
}
}
setInterval(() => monitorOpenPositions(false), 1000);
// =========================================================================
// ПАРАЛЛЕЛЬНЫЙ КОНВЕЙЕР ВХОДА В СДЕЛКУ
// =========================================================================
async function executeCycle() {
if (!botConfig.active || isRunningCycle) return;
if (Object.keys(exchanges).length < 2) return;
if (activePositions.length >= Number(botConfig.maxOpenPositions || 8)) return;
isRunningCycle = true;
const startMs = Date.now();
try {
const list = await scanLocalSpreads();
const minSpread = Number(botConfig.minEntrySpreadPct || 0.65);
const candidates = list.filter(r => {
if (Number(r.spread) < minSpread) return false;
const [buyEx, sellEx] = r.route.split(/→|->/).map(s => s.trim());
const alreadyOpen = activePositions.some(p => p.pair === r.pair);
return !alreadyOpen && isExchangeAllowed(buyEx) && isExchangeAllowed(sellEx) && !cooldown.has(r.pair + r.route);
});
if (!candidates.length) {
isRunningCycle = false;
return;
}
const target = candidates[0];
const [buyExName, sellExName] = target.route.split(/→|->/).map(s => s.trim());
const buyEx = exchanges[buyExName];
const sellEx = exchanges[sellExName];
const buySymbol = getCcxtSymbol(target.pair, buyExName);
const sellSymbol = getCcxtSymbol(target.pair, sellExName);
cooldown.add(target.pair + target.route);
setTimeout(() => cooldown.delete(target.pair + target.route), 45000);
const [buyBook, sellBook, frBuyRes, frSellRes, buyBalRes, sellBalRes] = await Promise.all([
buyEx.fetchOrderBook(buySymbol, 10),
sellEx.fetchOrderBook(sellSymbol, 10),
typeof buyEx.fetchFundingRate === 'function' ? buyEx.fetchFundingRate(buySymbol).catch(() => null) : Promise.resolve(null),
typeof sellEx.fetchFundingRate === 'function' ? sellEx.fetchFundingRate(sellSymbol).catch(() => null) : Promise.resolve(null),
!botConfig.dryRun ? buyEx.fetchBalance() : Promise.resolve(null),
!botConfig.dryRun ? sellEx.fetchBalance() : Promise.resolve(null)
]);
let netFundingPct = 0;
if (frBuyRes) netFundingPct -= Number(frBuyRes?.fundingRate || 0) * 100;
if (frSellRes) netFundingPct += Number(frSellRes?.fundingRate || 0) * 100;
const maxNegFunding = Number(botConfig.maxNegativeFundingPct || -0.10);
if (netFundingPct < maxNegFunding) {
stats.aborts++;
addLog('ЗАЩИТА ФАНДИНГ', target.pair + ': Невыгодный фандинг ' + netFundingPct.toFixed(3) + '%');
isRunningCycle = false;
return;
}
const buyQuote = getQuoteCurrency(buyExName);
const sellQuote = getQuoteCurrency(sellExName);
const buyId = getExId(buyExName);
const sellId = getExId(sellExName);
let freeBuyUsd = 0;
let freeSellUsd = 0;
if (botConfig.dryRun) {
const lockedBuy = activePositions
.filter(p => p.dryRun && (getExId(p.buyExName) === buyId || getExId(p.sellExName) === buyId))
.reduce((sum, p) => sum + p.tradeSizeUsd, 0);
const lockedSell = activePositions
.filter(p => p.dryRun && (getExId(p.buyExName) === sellId || getExId(p.sellExName) === sellId))
.reduce((sum, p) => sum + p.tradeSizeUsd, 0);
freeBuyUsd = Math.max(0, Number(paperBalances[buyId] || 0) - lockedBuy);
freeSellUsd = Math.max(0, Number(paperBalances[sellId] || 0) - lockedSell);
} else {
freeBuyUsd = Number(buyBalRes?.[buyQuote]?.free || 0);
freeSellUsd = Number(sellBalRes?.[sellQuote]?.free || 0);
}
const minAvailableUsd = Math.min(freeBuyUsd, freeSellUsd);
const requestedUsd = Number(botConfig.tradeSizeUsd || botConfig.tradeSizePct) > 0
? Number(botConfig.tradeSizeUsd || botConfig.tradeSizePct)
: 25;
const tradeSizeUsd = Math.min(requestedUsd, Number(process.env.MAX_TRADE_USD || 500));
if (tradeSizeUsd < 10 || minAvailableUsd < tradeSizeUsd * 1.02) {
isRunningCycle = false;
return;
}
const buyCheck = calcOrderBookVWAP(buyBook.asks, tradeSizeUsd, true);
const sellCheck = calcOrderBookVWAP(sellBook.bids, tradeSizeUsd, false);
if (!buyCheck || !sellCheck) {
stats.aborts++;
isRunningCycle = false;
return;
}
if (buyCheck.slippagePct > botConfig.maxSlippagePct || sellCheck.slippagePct > botConfig.maxSlippagePct) {
stats.aborts++;
addLog('ОТМЕНА', target.pair + ': Проскальзывание (' + buyCheck.slippagePct.toFixed(3) + '% / ' + sellCheck.slippagePct.toFixed(3) + '%) > ' + botConfig.maxSlippagePct + '%');
isRunningCycle = false;
return;
}
const realSpreadPct = ((sellCheck.vwap - buyCheck.vwap) / buyCheck.vwap) * 100;
if (realSpreadPct < minSpread) {
isRunningCycle = false;
return;
}
const roundTripFeePct = (getExactFeePct(buyExName) + getExactFeePct(sellExName)) * 2;
const roundTripFeesUsd = tradeSizeUsd * (roundTripFeePct / 100);
const expectedNetProfitUsd = (tradeSizeUsd * (realSpreadPct / 100)) - roundTripFeesUsd;
const effectiveMinProfit = Math.max(0.08, Number(botConfig.minProfitUsd || 0.10));
if (expectedNetProfitUsd < effectiveMinProfit) {
stats.aborts++;
addLog('ЗАЩИТА', target.pair + ': Чистый профит ' + expectedNetProfitUsd.toFixed(2) + ' USD < ' + effectiveMinProfit.toFixed(2) + ' USD');
isRunningCycle = false;
return;
}
const coinAmount = Number(buyEx.amountToPrecision(buySymbol, buyCheck.totalCoins));
const entryFeesUsd = tradeSizeUsd * ((getExactFeePct(buyExName) + getExactFeePct(sellExName)) / 100);
const latencyMs = Date.now() - startMs;
if (botConfig.dryRun) {
activePositions.push({
id: Date.now(),
dryRun: true,
pair: target.pair,
route: target.route,
buyExName,
sellExName,
buySymbol,
sellSymbol,
coinAmount,
tradeSizeUsd,
entryBuyPrice: buyCheck.vwap,
entrySellPrice: sellCheck.vwap,
entryFeesUsd,
currentSpreadPct: Number(realSpreadPct.toFixed(3)),
unrealizedPnl: Number((-entryFeesUsd).toFixed(3)),
openedAt: Date.now()
});
savePositions();
addLog('ВХОД (ТЕСТ)', target.pair + ' (' + target.route + ') | +' + realSpreadPct.toFixed(2) + '% | Ожид. +' + expectedNetProfitUsd.toFixed(2) + ' USD | Реакция: ' + latencyMs + ' мс');
isRunningCycle = false;
return;
}
addLog('ОРДЕР', 'Вход ' + coinAmount + ' ' + target.pair + ' (' + buyExName + ' -> ' + sellExName + ') за ' + latencyMs + ' мс...');
const [buyOrder, sellOrder] = await Promise.allSettled([
buyEx.createMarketBuyOrder(buySymbol, coinAmount),
sellEx.createMarketSellOrder(sellSymbol, coinAmount)
]);
if (buyOrder.status === 'fulfilled' && sellOrder.status === 'rejected') {
addLog('ROLLBACK', sellExName + ' отклонила ордер! Откат на ' + buyExName + '...');
await buyEx.createMarketSellOrder(buySymbol, coinAmount);
stats.aborts++;
} else if (sellOrder.status === 'fulfilled' && buyOrder.status === 'rejected') {
addLog('ROLLBACK', buyExName + ' отклонила ордер! Откат на ' + sellExName + '...');
await sellEx.createMarketBuyOrder(sellSymbol, coinAmount);
stats.aborts++;
} else if (buyOrder.status === 'fulfilled' && sellOrder.status === 'fulfilled') {
activePositions.push({
id: Date.now(),
dryRun: false,
pair: target.pair,
route: target.route,
buyExName,
sellExName,
buySymbol,
sellSymbol,
coinAmount,
tradeSizeUsd,
entryBuyPrice: Number(buyOrder.value?.average || buyCheck.vwap),
entrySellPrice: Number(sellOrder.value?.average || sellCheck.vwap),
entryFeesUsd,
currentSpreadPct: Number(realSpreadPct.toFixed(3)),
unrealizedPnl: Number((-entryFeesUsd).toFixed(3)),
openedAt: Date.now()
});
savePositions();
addLog('ВХОД УСПЕШЕН', target.pair + ' открыт за ' + (Date.now() - startMs) + ' мс! Цель: +' + effectiveMinProfit.toFixed(2) + ' USD.');
} else {
stats.aborts++;
addLog('ОШИБКА', 'Обе площадки отклонили ордер.');
}
} catch (err) {
addLog('СБОЙ', err.message);
} finally {
isRunningCycle = false;
}
}
setInterval(executeCycle, 800);
// API-маршруты
app.post('/api/bot/config', (req, res) => {
const incoming = { ...req.body };
delete incoming.maxOpenPositions;
delete incoming.maxHoldMinutes;
delete incoming.minEntrySpreadPct;
delete incoming.maxSafeSpreadPct;
if (!incoming.tradeSizePct || Number(incoming.tradeSizePct) <= 0) {
incoming.tradeSizePct = 25;
}
botConfig = { ...botConfig, ...incoming };
const connected = [...new Set(Object.keys(exchanges).map(k => k.split(' ')[0]))];
res.json({ ok: true, config: botConfig, exchanges: connected, activePositionsCount: activePositions.length });
});
app.get('/api/bot/status', (req, res) => {
res.json({
  config: botConfig,
  stats,
  logs,
  activePositions,
  tradeHistory,
  paperBalances,
  localOpportunitiesCount: lastLocalScanCache.data.length,
  connectedKeys: Object.keys(exchanges)
});

});
// Сброс статистики симуляции и истории транзакций
app.post('/api/bot/reset-stats', (req, res) => {
  stats = { wins: 0, aborts: 0, totalPnl: 0 };
  tradeHistory = [];
  try {
    fs.writeFileSync(HISTORY_FILE, '[]');
  } catch (e) {}

  if (req.body && req.body.resetBalances) {
    paperBalances = {
      bybit: Number(req.body.defaultAmount || 100),
      okx: Number(req.body.defaultAmount || 100),
      bingx: Number(req.body.defaultAmount || 100),
      phemex: Number(req.body.defaultAmount || 100),
      toobit: Number(req.body.defaultAmount || 100),
      hyperliquid: Number(req.body.defaultAmount || 100)
    };
    savePaperBalances();
  }

  addLog('СБРОС', 'Статистика сделок, история транзакций и счётчик PnL обнулены.');
  res.json({ ok: true, stats, paperBalances, tradeHistory });
});

app.get('/api/local-scanner', async (req, res) => {
const data = await scanLocalSpreads();
res.json({ ok: true, count: data.length, data });
});
app.post('/api/paper-balances', (req, res) => {
const incoming = req.body || {};
for (const key of ['bybit', 'okx', 'bingx', 'phemex', 'toobit', 'hyperliquid']) {
if (incoming[key] !== undefined && !isNaN(Number(incoming[key]))) {
paperBalances[key] = Math.max(0, Number(incoming[key]));
}
}
savePaperBalances();
addLog('ТЕСТ-БАЛАНС', 'Обновлены виртуальные депозиты: ' + JSON.stringify(paperBalances));
res.json({ ok: true, paperBalances });
});
app.post('/api/bot/close-all', async (req, res) => {
await monitorOpenPositions(true);
res.json({ ok: true, remaining: activePositions.length });
});
app.get('/api/balances', async (req, res) => {
const isTest = Boolean(botConfig.dryRun);
const balances = {
bybit: { totalUSDT: isTest ? Number(paperBalances.bybit || 0) : 0, paperUSDT: paperBalances.bybit },
okx: { totalUSDT: isTest ? Number(paperBalances.okx || 0) : 0, paperUSDT: paperBalances.okx },
bingx: { totalUSDT: isTest ? Number(paperBalances.bingx || 0) : 0, paperUSDT: paperBalances.bingx },
phemex: { totalUSDT: isTest ? Number(paperBalances.phemex || 0) : 0, paperUSDT: paperBalances.phemex },
toobit: { totalUSDT: isTest ? Number(paperBalances.toobit || 0) : 0, paperUSDT: paperBalances.toobit },
hyperliquid: { totalUSDT: isTest ? Number(paperBalances.hyperliquid || 0) : 0, paperUSDT: paperBalances.hyperliquid }
};
if (!isTest) {
const uniqueClients = {};
for (const [marketName, ex] of Object.entries(exchanges)) {
const id = marketName.split(' ')[0].toLowerCase();
if (!uniqueClients[id]) uniqueClients[id] = { ex, quote: getQuoteCurrency(marketName) };
}
for (const [id, item] of Object.entries(uniqueClients)) {
try {
const bal = await item.ex.fetchBalance();
balances[id].totalUSDT = Number(bal?.[item.quote]?.total || 0);
} catch (e) {
balances[id].error = e.message;
}
}
}
res.json({ ok: true, dryRun: botConfig.dryRun, balances, paperBalances });
});
// Ручное исполнение связки по кнопке "Исполнить" из Арбитражного сканера
app.post('/api/bot/execute-manual', async (req, res) => {
  try {
    const { pair, route, amountUsd } = req.body || {};
    if (!pair || !route) return res.status(400).json({ ok: false, error: 'Не указана пара или маршрут' });

    const [buyExName, sellExName] = route.split(/→|->/).map(s => s.trim());
    const buyEx = exchanges[buyExName];
    const sellEx = exchanges[sellExName];

    if (!buyEx || !sellEx) {
      addLog('РУЧНОЙ ВХОД', 'Биржи ' + route + ' не подключены в .env');
      return res.json({ ok: false, error: 'Биржи не подключены в .env' });
    }

    const buySymbol = getCcxtSymbol(pair, buyExName);
    const sellSymbol = getCcxtSymbol(pair, sellExName);
    const tradeSizeUsd = Math.max(10, Number(amountUsd || botConfig.tradeSizeUsd || 25));

    const [buyBook, sellBook] = await Promise.all([
      buyEx.fetchOrderBook(buySymbol, 10),
      sellEx.fetchOrderBook(sellSymbol, 10)
    ]);

    const buyCheck = calcOrderBookVWAP(buyBook.asks, tradeSizeUsd, true);
    const sellCheck = calcOrderBookVWAP(sellBook.bids, tradeSizeUsd, false);

    if (!buyCheck || !sellCheck) {
      addLog('РУЧНОЙ ВХОД', pair + ': Недостаточно ликвидности в стакане на $' + tradeSizeUsd);
      return res.json({ ok: false, error: 'Недостаточно ликвидности в стакане' });
    }

    const realSpreadPct = ((sellCheck.vwap - buyCheck.vwap) / buyCheck.vwap) * 100;
    const coinAmount = Number(buyEx.amountToPrecision(buySymbol, buyCheck.totalCoins));
    const entryFeesUsd = tradeSizeUsd * ((getExactFeePct(buyExName) + getExactFeePct(sellExName)) / 100);

    if (botConfig.dryRun) {
      activePositions.push({
        id: Date.now(),
        dryRun: true,
        pair,
        route,
        buyExName,
        sellExName,
        buySymbol,
        sellSymbol,
        coinAmount,
        tradeSizeUsd,
        entryBuyPrice: buyCheck.vwap,
        entrySellPrice: sellCheck.vwap,
        entryFeesUsd,
        currentSpreadPct: Number(realSpreadPct.toFixed(3)),
        unrealizedPnl: Number((-entryFeesUsd).toFixed(3)),
        openedAt: Date.now()
      });
      savePositions();
      addLog('РУЧНОЙ ВХОД (ТЕСТ)', pair + ' (' + route + ') на $' + tradeSizeUsd + ' | Спред: +' + realSpreadPct.toFixed(2) + '%');
      return res.json({ ok: true, mode: 'dryRun' });
    }

    addLog('РУЧНОЙ ОРДЕР', 'Исполнение ' + coinAmount + ' ' + pair + ' (' + route + ')...');
    const [buyOrder, sellOrder] = await Promise.allSettled([
      buyEx.createMarketBuyOrder(buySymbol, coinAmount),
      sellEx.createMarketSellOrder(sellSymbol, coinAmount)
    ]);

    if (buyOrder.status === 'fulfilled' && sellOrder.status === 'fulfilled') {
      activePositions.push({
        id: Date.now(),
        dryRun: false,
        pair,
        route,
        buyExName,
        sellExName,
        buySymbol,
        sellSymbol,
        coinAmount,
        tradeSizeUsd,
        entryBuyPrice: Number(buyOrder.value?.average || buyCheck.vwap),
        entrySellPrice: Number(sellOrder.value?.average || sellCheck.vwap),
        entryFeesUsd,
        currentSpreadPct: Number(realSpreadPct.toFixed(3)),
        unrealizedPnl: Number((-entryFeesUsd).toFixed(3)),
        openedAt: Date.now()
      });
      savePositions();
      addLog('РУЧНОЙ ВХОД LIVE', pair + ' открыт на реальных биржах!');
      return res.json({ ok: true, mode: 'live' });
    }

    addLog('ОШИБКА РУЧНОГО ВХОДА', pair + ': Один или оба ордера отклонены биржей.');
    res.json({ ok: false, error: 'Ордер отклонён биржей' });
  } catch (err) {
    addLog('СБОЙ РУЧНОГО ВХОДА', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.listen(process.env.PORT || 3001, async () => {
const port = process.env.PORT || 3001;
const activeMarkets = Object.keys(exchanges).join(', ') || 'нет';
addLog('СИСТЕМА', 'Турбо-ядро ZLATA v2 (Perp↔Perp 0.65–2.20% + Стоп-лосс) запущено на порту ' + port + '. Рынки: ' + activeMarkets);
await Promise.allSettled(Object.values(exchanges).map(ex => ex.loadMarkets()));
startBybitWebSocket();
startOkxWebSocket();
startBingxWebSocket();
});
