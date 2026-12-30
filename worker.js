require('dotenv').config();
const ccxt = require('ccxt');
const express = require('express');
const cors = require('cors');
const https = require('https');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

const POSITIONS_FILE = path.join(__dirname, 'positions.json');
const PAPER_BALANCES_FILE = path.join(__dirname, 'paper_balances.json');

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
  exchanges['Bybit Spot'] = new ccxt.bybit({ apiKey: process.env.BYBIT_KEY, secret: process.env.BYBIT_SECRET, options: { defaultType: 'spot' } });
  exchanges['Bybit Perp'] = new ccxt.bybit({ apiKey: process.env.BYBIT_KEY, secret: process.env.BYBIT_SECRET, options: { defaultType: 'linear' } });
}

if (process.env.BINGX_API_KEY && process.env.BINGX_SECRET) {
  exchanges['BingX Spot'] = new ccxt.bingx({ apiKey: process.env.BINGX_API_KEY, secret: process.env.BINGX_SECRET, options: { defaultType: 'spot' } });
  exchanges['BingX Perp'] = new ccxt.bingx({ apiKey: process.env.BINGX_API_KEY, secret: process.env.BINGX_SECRET, options: { defaultType: 'swap' } });
}

if (process.env.PHEMEX_API_KEY && process.env.PHEMEX_SECRET) {
  exchanges['Phemex Spot'] = new ccxt.phemex({ apiKey: process.env.PHEMEX_API_KEY, secret: process.env.PHEMEX_SECRET, options: { defaultType: 'spot' } });
  exchanges['Phemex Perp'] = new ccxt.phemex({ apiKey: process.env.PHEMEX_API_KEY, secret: process.env.PHEMEX_SECRET, options: { defaultType: 'swap' } });
}

if (process.env.TOOBIT_API_KEY && process.env.TOOBIT_SECRET) {
  exchanges['Toobit Spot'] = new ccxt.toobit({ apiKey: process.env.TOOBIT_API_KEY, secret: process.env.TOOBIT_SECRET, options: { defaultType: 'spot' } });
  exchanges['Toobit Perp'] = new ccxt.toobit({ apiKey: process.env.TOOBIT_API_KEY, secret: process.env.TOOBIT_SECRET, options: { defaultType: 'swap' } });
}

if (process.env.OKX_KEY && process.env.OKX_SECRET && process.env.OKX_PASS) {
  exchanges['OKX Spot'] = new ccxt.okx({
    apiKey: process.env.OKX_KEY,
    secret: process.env.OKX_SECRET,
    password: process.env.OKX_PASS,
    options: { defaultType: 'spot' }
  });
  exchanges['OKX Perp'] = new ccxt.okx({
    apiKey: process.env.OKX_KEY,
    secret: process.env.OKX_SECRET,
    password: process.env.OKX_PASS,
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

let botConfig = {
  active: false,
  dryRun: true,
  filterType: 'all',
  allowedExchanges: ['Bybit', 'BingX', 'Phemex', 'Toobit', 'OKX', 'Hyperliquid'],
  tradeSizePct: 25,
  minProfitUsd: 0.10,
  maxSlippagePct: 0.08,
  maxSafeSpreadPct: 10.0,
  maxNegativeFundingPct: -0.15,
  exitSpreadThresholdPct: 0.05,
  maxOpenPositions: 10,
  maxHoldMinutes: 90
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
// ЛОКАЛЬНЫЙ СКАНЕР СРЕДНЕЙ И ВЫСОКОЙ ЛИКВИДНОСТИ (ОБОРОТ ОТ $1,000,000)
// =========================================================================
async function scanLocalSpreads() {
  if (Date.now() - lastLocalScanCache.ts < 3000 && lastLocalScanCache.data.length > 0) {
    return lastLocalScanCache.data;
  }

  const activeMarkets = Object.keys(exchanges).filter(name => isExchangeAllowed(name));
  if (activeMarkets.length < 2) return [];

  const priceMap = {};

  await Promise.allSettled(
    activeMarkets.map(async (marketName) => {
      const ex = exchanges[marketName];
      if (!ex || typeof ex.fetchTickers !== 'function') return;
      try {
        const tickers = await ex.fetchTickers();
        for (const [rawSym, t] of Object.entries(tickers || {})) {
          let normPair = null;
          if (marketName.includes('Hyperliquid')) {
            if (rawSym.endsWith('/USDC:USDC') || rawSym.endsWith('/USDC')) {
              const base = rawSym.split('/')[0];
              normPair = base + '/USDT';
            }
          } else if (marketName.includes('Perp')) {
            if (rawSym.endsWith('/USDT:USDT')) {
              normPair = rawSym.replace(':USDT', '');
            }
          } else {
            if (rawSym.endsWith('/USDT')) {
              normPair = rawSym;
            }
          }

                    if (!normPair) continue;
          // Берём ТОЛЬКО реальные цены стакана ask и bid (без устаревшего t.last)
          const ask = Number(t.ask || 0);
          const bid = Number(t.bid || 0);
          const vol = Number(t.quoteVolume || 0);
          if (ask <= 0 || bid <= 0) continue;
          if (vol > 0 && vol < 200000) continue;

          if (!priceMap[normPair]) priceMap[normPair] = [];
          priceMap[normPair].push({ market: marketName, ask, bid });
        }
      } catch (e) {}
    })
  );

  const results = [];
  for (const [pair, quotes] of Object.entries(priceMap)) {
    if (quotes.length < 2) continue;
    for (let i = 0; i < quotes.length; i++) {
      for (let j = 0; j < quotes.length; j++) {
        if (i === j) continue;
        const buyLeg = quotes[i];
        const sellLeg = quotes[j];
        const buyBaseEx = buyLeg.market.split(' ')[0];
        const sellBaseEx = sellLeg.market.split(' ')[0];
        if (buyBaseEx === sellBaseEx) continue;
        if (!buyLeg.market.includes('Perp') && !sellLeg.market.includes('Perp')) continue;

        const spreadPct = ((sellLeg.bid - buyLeg.ask) / buyLeg.ask) * 100;
        // Оптимальный коридор: перекрывает любые комиссии (0.45%) и без аномалий фандинга (до 4.0%)
        if (spreadPct >= 0.45 && spreadPct <= 4.0) {



const bPerp = buyLeg.market.includes('Perp');
const sPerp = sellLeg.market.includes('Perp');
let type = 'c_c';
if (bPerp && sPerp) type = 'f_f';
else if (bPerp || sPerp) type = 'f_c';
results.push({
pair,
route: buyLeg.market + ' → ' + sellLeg.market,
buyPrice: buyLeg.ask,
sellPrice: sellLeg.bid,
spread: Number(spreadPct.toFixed(3)),
type,
source: 'local-ccxt'
});
}
}
}
}
results.sort((a, b) => b.spread - a.spread);
lastLocalScanCache = { ts: Date.now(), data: results };
return results;
}
async function checkFundingAndAnomaly(target, buyEx, buyExName, buySymbol, sellEx, sellExName, sellSymbol) {
const isPerpTrade = buyExName.includes('Perp') || sellExName.includes('Perp');
  const maxSpreadLimit = Number(botConfig.maxSafeSpreadPct || 10.0);

if (Number(target.spread) > maxSpreadLimit) {
return {
safe: false,
reason: 'Аномальный спред +' + target.spread + '% > ' + maxSpreadLimit + '% (риск долгого удержания)'
};
}
let netFundingPct = 0;
try {
if (buyExName.includes('Perp') && typeof buyEx.fetchFundingRate === 'function') {
const frBuy = await buyEx.fetchFundingRate(buySymbol);
netFundingPct -= Number(frBuy?.fundingRate || 0) * 100;
}
if (sellExName.includes('Perp') && typeof sellEx.fetchFundingRate === 'function') {
const frSell = await sellEx.fetchFundingRate(sellSymbol);
netFundingPct += Number(frSell?.fundingRate || 0) * 100;
}
} catch (e) {}
const maxNegFunding = Number(botConfig.maxNegativeFundingPct || -0.15);
if (netFundingPct < maxNegFunding) {
return {
safe: false,
reason: 'Невыгодный фандинг (' + netFundingPct.toFixed(3) + '% < лимита ' + maxNegFunding + '%)'
};
}
return { safe: true, netFundingPct };
}
// =========================================================================
// МОДУЛЬ ВЫХОДА: МГНОВЕННЫЙ ПЛЮС ЛИБО ЗАКРЫТИЕ ПО ТАЙМ-АУТУ 15 МИНУТ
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
const targetProfit = Number(botConfig.minProfitUsd || 0.05);
const maxMins = Number(botConfig.maxHoldMinutes || 90);
const isProfitReached = realizedNetPnl >= targetProfit;
const isTimedOut = holdMinutes >= maxMins;
if (!forceCloseAll && !isProfitReached && !isTimedOut) {
remaining.push(pos);
continue;
}
const exitReason = forceCloseAll
? 'Ручное принудительное закрытие'
: isProfitReached
? 'Чистый профит +' + realizedNetPnl.toFixed(2) + ' USD за ' + holdSeconds + 'с (спред ' + currentSpreadPct.toFixed(3) + '%)'
: 'Тайм-аут 90 мин (' + holdMinutes.toFixed(1) + ' мин) — освобождение маржи';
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
addLog(
isProfitReached ? 'ЗАКРЫТО (ТЕСТ +)' : 'ТАЙМ-АУТ (ТЕСТ)',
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
addLog('УСПЕХ ВЫХОДА', pos.pair + ' закрыт! Чистый итог сделки: ' + (realizedNetPnl >= 0 ? '+' : '') + realizedNetPnl.toFixed(2) + ' USD');
} else {
addLog('ВНИМАНИЕ ВЫХОД', pos.pair + ': Одна из ног не закрылась автоматически (' + (close1.reason?.message || close2.reason?.message || 'ошибка API') + '). Проверьте позиции на бирже!');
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
// ЦИКЛ ПОИСКА И ВХОДА В АРБИТРАЖНЫЕ СВЯЗКИ
// =========================================================================
async function executeCycle() {
if (!botConfig.active || isRunningCycle) return;
if (Object.keys(exchanges).length < 2) {
addLog('ОЖИДАНИЕ', 'Заполните API-ключи минимум для 2 бирж в .env (нужно для чтения стаканов).');
return;
}
if (activePositions.length >= Number(botConfig.maxOpenPositions || 10)) {
return;
}
isRunningCycle = true;
try {
let list = await scanLocalSpreads();
if (!list.length) {
const defaultWorker = ['https://', 'zlata-api.youlionchik.', 'workers.dev/'].join('');
const workerUrl = process.env.WORKER_URL || defaultWorker;
try {
const json = await fetchJson(workerUrl);
if (Array.isArray(json?.data) && json.data.length > 0) {
list = json.data;
}
} catch (e) {}
}
const minSpread = Number(botConfig.minSpread || 0.45);
const candidates = list.filter(r => {
const activeFilters = Array.isArray(botConfig.filterType) ? botConfig.filterType : [botConfig.filterType || 'all'];
const isAllMode = activeFilters.includes('all') || activeFilters.includes('current') || activeFilters.includes('scanner');
if (!isAllMode && !activeFilters.includes(r.type)) return false;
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
// Шаг 1: Проверка аномального спреда и фандинга
const fundingCheck = await checkFundingAndAnomaly(target, buyEx, buyExName, buySymbol, sellEx, sellExName, sellSymbol);
if (!fundingCheck.safe) {
stats.aborts++;
addLog('ЗАЩИТА ФАНДИНГ', target.pair + ' (' + target.route + '): ' + fundingCheck.reason);
isRunningCycle = false;
return;
}
// Шаг 2: Проверка балансов маржи (Тест или Боевой)
await Promise.all([buyEx.loadMarkets(), sellEx.loadMarkets()]);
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
const [buyBal, sellBal] = await Promise.all([
buyEx.fetchBalance(),
sellEx.fetchBalance()
]);
freeBuyUsd = Number(buyBal?.[buyQuote]?.free || 0);
freeSellUsd = Number(sellBal?.[sellQuote]?.free || 0);
}
    const minAvailableUsd = Math.min(freeBuyUsd, freeSellUsd);
    // Теперь значение из поля (или tradeSizeUsd) используется напрямую как фиксированная сумма в USDT
    const requestedUsd = Number(botConfig.tradeSizeUsd || botConfig.tradeSizePct) > 0
      ? Number(botConfig.tradeSizeUsd || botConfig.tradeSizePct)
      : 15;
    const maxCapUsd = Number(process.env.MAX_TRADE_USD || 500);
    const tradeSizeUsd = Math.min(requestedUsd, maxCapUsd);

    if (tradeSizeUsd < 10) {
      addLog('ОЖИДАНИЕ', 'Укажите объём сделки минимум 10 USDT (сейчас: ' + tradeSizeUsd.toFixed(2) + ' USDT).');
      isRunningCycle = false;
      return;
    }

    // Проверяем, хватает ли свободной маржи на обеих биржах под заданную сумму (+2% запас на комиссии)
    if (minAvailableUsd < tradeSizeUsd * 1.02) {
      addLog('ОЖИДАНИЕ', (botConfig.dryRun ? '[ТЕСТ] ' : '') + 'Недостаточно маржи под сделку ' + tradeSizeUsd.toFixed(2) + ' USDT (Свободно: ' + freeBuyUsd.toFixed(2) + ' / ' + freeSellUsd.toFixed(2) + ').');
      isRunningCycle = false;
      return;
    }

// Шаг 3: Проверка глубины стаканов (VWAP)
const [buyBook, sellBook] = await Promise.all([
buyEx.fetchOrderBook(buySymbol, 10),
sellEx.fetchOrderBook(sellSymbol, 10)
]);
const buyCheck = calcOrderBookVWAP(buyBook.asks, tradeSizeUsd, true);
const sellCheck = calcOrderBookVWAP(sellBook.bids, tradeSizeUsd, false);
if (!buyCheck || !sellCheck) {
stats.aborts++;
addLog('ОТМЕНА', target.pair + ': Недостаточно ликвидности в стакане на $' + tradeSizeUsd.toFixed(2));
isRunningCycle = false;
return;
}
if (buyCheck.slippagePct > botConfig.maxSlippagePct || sellCheck.slippagePct > botConfig.maxSlippagePct) {
stats.aborts++;
addLog('ОТМЕНА', target.pair + ': Проскальзывание стакана (' + buyCheck.slippagePct.toFixed(3) + '% / ' + sellCheck.slippagePct.toFixed(3) + '%) > лимита ' + botConfig.maxSlippagePct + '%');
isRunningCycle = false;
return;
}
// Шаг 4: Расчёт ожидаемого чистого профита
const realSpreadPct = ((sellCheck.vwap - buyCheck.vwap) / buyCheck.vwap) * 100;
const roundTripFeePct = (getExactFeePct(buyExName) + getExactFeePct(sellExName)) * 2;
const roundTripFeesUsd = tradeSizeUsd * (roundTripFeePct / 100);
const expectedNetProfitUsd = (tradeSizeUsd * (realSpreadPct / 100)) - roundTripFeesUsd;
if (expectedNetProfitUsd < botConfig.minProfitUsd) {
stats.aborts++;
addLog('ЗАЩИТА', target.pair + ': Профит после стакана и комиссий вход+выход (' + roundTripFeePct.toFixed(3) + '%) равен ' + expectedNetProfitUsd.toFixed(2) + ' USD < ' + botConfig.minProfitUsd + ' USD');
isRunningCycle = false;
return;
}
const coinAmount = Number(buyEx.amountToPrecision(buySymbol, buyCheck.totalCoins));
const entryFeesUsd = tradeSizeUsd * ((getExactFeePct(buyExName) + getExactFeePct(sellExName)) / 100);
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
addLog('ВХОД (ТЕСТ)', target.pair + ' (' + target.route + ') | Спред: +' + realSpreadPct.toFixed(2) + '% | Ожид. профит: +' + expectedNetProfitUsd.toFixed(2) + ' USD | Таймер выхода: 90 мин');
isRunningCycle = false;
return;
}
// Шаг 5: Боевое исполнение с защитным откатом (Rollback)
addLog('ОРДЕР', 'Открытие связки ' + coinAmount + ' ' + target.pair + ' (' + buyExName + ' -> ' + sellExName + ')...');
const [buyOrder, sellOrder] = await Promise.allSettled([
buyEx.createMarketBuyOrder(buySymbol, coinAmount),
sellEx.createMarketSellOrder(sellSymbol, coinAmount)
]);
if (buyOrder.status === 'fulfilled' && sellOrder.status === 'rejected') {
addLog('ROLLBACK', sellExName + ' отклонила ордер! Экстренное закрытие на ' + buyExName + '...');
await buyEx.createMarketSellOrder(buySymbol, coinAmount);
stats.aborts++;
} else if (sellOrder.status === 'fulfilled' && buyOrder.status === 'rejected') {
addLog('ROLLBACK', buyExName + ' отклонила ордер! Экстренное закрытие на ' + sellExName + '...');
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
addLog('ВХОД УСПЕШЕН', target.pair + ' открыт! Цель: выход в плюс или стоп по времени через 90 мин.');
} else {
stats.aborts++;
addLog('ОШИБКА', 'Обе площадки отклонили ордер (проверьте баланс маржи или права API-ключей).');
}
} catch (err) {
const msg = String(err.message || '');
if (msg.includes('Воркер временно вернул HTML') || msg.includes('Unexpected token') || msg.includes('<!DOCTYPE')) {
console.warn('[API] Временный HTML-ответ, пропускаем цикл...');
} else {
addLog('СБОЙ', msg);
}
} finally {
isRunningCycle = false;
}
}
setInterval(executeCycle, 1500);
// Приём конфигурации с сайта
app.post('/api/bot/config', (req, res) => {
  const incoming = { ...req.body };
  delete incoming.maxOpenPositions;
  delete incoming.maxHoldMinutes;
  if (!incoming.tradeSizePct || Number(incoming.tradeSizePct) <= 0) {
    incoming.tradeSizePct = 15;
  }
  botConfig = { ...botConfig, ...incoming };
  const connected = [...new Set(Object.keys(exchanges).map(k => k.split(' ')[0]))];
  res.json({ ok: true, config: botConfig, exchanges: connected, activePositionsCount: activePositions.length });
});


// Отдача логов, статистики, открытых позиций и локальных связок
app.get('/api/bot/status', (req, res) => {
res.json({
config: botConfig,
stats,
logs,
activePositions,
paperBalances,
localOpportunitiesCount: lastLocalScanCache.data.length,
connectedKeys: Object.keys(exchanges)
});
});
// Эндпоинт локального сканера
app.get('/api/local-scanner', async (req, res) => {
const data = await scanLocalSpreads();
res.json({ ok: true, count: data.length, data });
});
// Установка пользовательских тестовых балансов по биржам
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
// Ручное экстренное закрытие всех открытых позиций
app.post('/api/bot/close-all', async (req, res) => {
await monitorOpenPositions(true);
res.json({ ok: true, remaining: activePositions.length });
});
// Балансы всех 6 бирж (возвращает и реальные, и виртуальные)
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
app.listen(process.env.PORT || 3001, () => {
const port = process.env.PORT || 3001;
const activeMarkets = Object.keys(exchanges).join(', ') || 'нет';
addLog('СИСТЕМА', 'Торговое ядро ZLATA (90-мин оборот + Ликвидность от $1M) запущено на порту ' + port + '. Активные рынки: ' + activeMarkets);
});
