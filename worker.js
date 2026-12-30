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
  filterType: 'f_f',
  allowedExchanges: ['Bybit', 'BingX', 'Phemex', 'Toobit', 'OKX', 'Hyperliquid'],
  tradeSizePct: 20,
  minProfitUsd: 0.15,
  maxSlippagePct: 0.08,
  maxSafeSpreadPct: 3.5,
  maxNegativeFundingPct: -0.15,
  exitSpreadThresholdPct: 0.05,
  maxOpenPositions: 3,
  maxHoldHours: 24
};

let paperBalances = {
  bybit: 200,
  okx: 200,
  bingx: 150,
  phemex: 150,
  toobit: 150,
  hyperliquid: 150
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

async function checkFundingAndAnomaly(target, buyEx, buyExName, buySymbol, sellEx, sellExName, sellSymbol) {
  const isPerpTrade = buyExName.includes('Perp') || sellExName.includes('Perp');
  const maxSpreadLimit = isPerpTrade ? Number(botConfig.maxSafeSpreadPct || 3.5) : 5.0;

  if (Number(target.spread) > maxSpreadLimit) {
    return {
      safe: false,
      reason: 'Аномальный спред +' + target.spread + '% > ' + maxSpreadLimit + '% (риск перекоса фандинга)'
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
// МОДУЛЬ АВТОЗАКРЫТИЯ ОТКРЫТЫХ АРБИТРАЖНЫХ ПОЗИЦИЙ ПРИ СХОЖДЕНИИ СПРЕДА
// =========================================================================
async function monitorOpenPositions() {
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
          buyEx.fetchOrderBook(pos.buySymbol, 3),
          sellEx.fetchOrderBook(pos.sellSymbol, 3)
        ]);

        const exitBid1 = Number(book1?.bids?.[0]?.[0] || 0);
        const exitAsk2 = Number(book2?.asks?.[0]?.[0] || 0);

        if (!exitBid1 || !exitAsk2) {
          remaining.push(pos);
          continue;
        }

                        const currentSpreadPct = ((exitAsk2 - exitBid1) / exitBid1) * 100;
        const holdHours = (Date.now() - pos.openedAt) / (1000 * 60 * 60);

        // Сохраняем живые показатели для отображения на сайте
        const livePnlLeg1 = (exitBid1 - pos.entryBuyPrice) * pos.coinAmount;
        const livePnlLeg2 = (pos.entrySellPrice - exitAsk2) * pos.coinAmount;
        const estExitFees = pos.tradeSizeUsd * ((getExactFeePct(pos.buyExName) + getExactFeePct(pos.sellExName)) / 100);
        pos.currentSpreadPct = Number(currentSpreadPct.toFixed(3));
        pos.unrealizedPnl = Number((livePnlLeg1 + livePnlLeg2 - pos.entryFeesUsd - estExitFees).toFixed(3));


        const exitThreshold = Number(botConfig.exitSpreadThresholdPct ?? 0.05);
        const maxHours = Number(botConfig.maxHoldHours || 24);

        const isConverged = currentSpreadPct <= exitThreshold;
        const isTimedOut = holdHours >= maxHours;

        if (!isConverged && !isTimedOut) {
          remaining.push(pos);
          continue;
        }

        const exitReason = isConverged
          ? 'Спред сошёлся до ' + currentSpreadPct.toFixed(3) + '% (цель <= ' + exitThreshold + '%)'
          : 'Тайм-аут удержания (' + holdHours.toFixed(1) + 'ч >= ' + maxHours + 'ч)';

        const pnlLeg1 = (exitBid1 - pos.entryBuyPrice) * pos.coinAmount;
        const pnlLeg2 = (pos.entrySellPrice - exitAsk2) * pos.coinAmount;
        const exitFeePct = getExactFeePct(pos.buyExName) + getExactFeePct(pos.sellExName);
const exitFeesUsd = (pos.tradeSizeUsd) * (exitFeePct / 100);
const realizedNetPnl = pnlLeg1 + pnlLeg2 - pos.entryFeesUsd - exitFeesUsd;
if (pos.dryRun) {
stats.wins++;
stats.totalPnl += realizedNetPnl;
const buyId = getExId(pos.buyExName);
const sellId = getExId(pos.sellExName);
const halfPnl = realizedNetPnl / 2;
if (paperBalances[buyId] !== undefined) paperBalances[buyId] = Math.max(0, paperBalances[buyId] + halfPnl);
if (paperBalances[sellId] !== undefined) paperBalances[sellId] = Math.max(0, paperBalances[sellId] + halfPnl);
savePaperBalances();
addLog('ЗАКРЫТО (ТЕСТ)', pos.pair + ' (' + pos.route + ') | ' + exitReason + ' | Итог: ' + (realizedNetPnl >= 0 ? '+' : '') + realizedNetPnl.toFixed(2) + ' USD');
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
stats.wins++;
stats.totalPnl += realizedNetPnl;
addLog('УСПЕХ ВЫХОДА', pos.pair + ' полностью закрыт! Чистый итог сделки: ' + (realizedNetPnl >= 0 ? '+' : '') + realizedNetPnl.toFixed(2) + ' USD');
} else {
addLog('ВНИМАНИЕ ВЫХОД', pos.pair + ': Одна из ног не закрылась автоматически (' + (close1.reason?.message || close2.reason?.message || 'ошибка API') + '). Проверьте позиции на бирже!');
remaining.push(pos);
}
  } catch (err) {
    const msg = String(err.message || '');
    if (msg.includes('Воркер временно вернул HTML') || msg.includes('Unexpected token') || msg.includes('<!DOCTYPE')) {
      console.warn('[API] Временный HTML-ответ от воркера или биржи, пропускаем цикл...');
    } else {
      addLog('СБОЙ', msg);
    }
  } finally {

isMonitoringExits = false;
}
}
setInterval(monitorOpenPositions, 3000);
// =========================================================================
// ЦИКЛ ПОИСКА И ВХОДА В АРБИТРАЖНЫЕ СВЯЗКИ
// =========================================================================
async function executeCycle() {
if (!botConfig.active || isRunningCycle) return;
if (Object.keys(exchanges).length < 2) {
addLog('ОЖИДАНИЕ', 'Заполните API-ключи минимум для 2 бирж в .env (нужно для чтения стаканов).');
return;
}
if (activePositions.length >= Number(botConfig.maxOpenPositions || 3)) {
return;
}
isRunningCycle = true;
try {
const defaultWorker = ['https://', 'zlata-api.youlionchik.', 'workers.dev/'].join('');
const workerUrl = process.env.WORKER_URL || defaultWorker;
const json = await fetchJson(workerUrl);
const list = json?.data || [];
const minSpread = Number(botConfig.minSpread || 0.25);
const candidates = list.filter(r => {
const activeFilters = Array.isArray(botConfig.filterType) ? botConfig.filterType : [botConfig.filterType || 'all'];
if (!activeFilters.includes('all') && !activeFilters.includes(r.type)) return false;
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
setTimeout(() => cooldown.delete(target.pair + target.route), 25000);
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
const maxCapUsd = Number(process.env.MAX_TRADE_USD || 250);
const tradeSizeUsd = Math.min(minAvailableUsd * (botConfig.tradeSizePct / 100), maxCapUsd);
if (tradeSizeUsd < 10) {
addLog('ОЖИДАНИЕ', (botConfig.dryRun ? '[ТЕСТ] ' : '') + 'Недостаточно маржи (Покупка: ' + freeBuyUsd.toFixed(2) + ' ' + buyQuote + ', Продажа: ' + freeSellUsd.toFixed(2) + ' ' + sellQuote + ').');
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
openedAt: Date.now()
});
savePositions();
addLog('ВХОД (ТЕСТ)', target.pair + ' (' + target.route + ') | Спред: +' + realSpreadPct.toFixed(2) + '% | Ожид. профит: +' + expectedNetProfitUsd.toFixed(2) + ' USD | Ждём схождения спреда...');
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
openedAt: Date.now()
});
savePositions();
addLog('ВХОД УСПЕШЕН', target.pair + ' открыт! Поставлен на мониторинг автозакрытия (цель спреда <= ' + botConfig.exitSpreadThresholdPct + '%).');
} else {
stats.aborts++;
addLog('ОШИБКА', 'Обе площадки отклонили ордер (проверьте баланс маржи или права API-ключей).');
}
} catch (err) {
    const msg = String(err.message || '');
    if (msg.includes('Unexpected token') || msg.includes('<!DOCTYPE') || msg.includes('<html')) {
      addLog('API БИРЖИ', 'Биржа вернула HTML вместо JSON (временная блокировка или нет пары)');
    } else {
      addLog('СБОЙ', msg);
    }

} finally {
isRunningCycle = false;
}
}
setInterval(executeCycle, 2000);
// Приём конфигурации с сайта
app.post('/api/bot/config', (req, res) => {
botConfig = { ...botConfig, ...req.body };
const connected = [...new Set(Object.keys(exchanges).map(k => k.split(' ')[0]))];
addLog('УПРАВЛЕНИЕ', 'Биржи: [' + botConfig.allowedExchanges.join(', ') + '] | Режим: ' + (botConfig.dryRun ? 'ТЕСТ' : 'БОЕВОЙ') + ' | Активных позиций: ' + activePositions.length);
res.json({ ok: true, config: botConfig, exchanges: connected, activePositionsCount: activePositions.length });
});
// Отдача логов, статистики и списка открытых позиций
app.get('/api/bot/status', (req, res) => {
res.json({
config: botConfig,
stats,
logs,
activePositions,
paperBalances,
connectedKeys: Object.keys(exchanges)
});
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
botConfig.exitSpreadThresholdPct = 999;
await monitorOpenPositions();
botConfig.exitSpreadThresholdPct = 0.05;
res.json({ ok: true, remaining: activePositions.length });
});
// Балансы всех 6 бирж (возвращает и реальные, и виртуальные)
app.get('/api/balances', async (req, res) => {
const balances = {
bybit: { totalUSDT: 0, paperUSDT: paperBalances.bybit },
okx: { totalUSDT: 0, paperUSDT: paperBalances.okx },
bingx: { totalUSDT: 0, paperUSDT: paperBalances.bingx },
phemex: { totalUSDT: 0, paperUSDT: paperBalances.phemex },
toobit: { totalUSDT: 0, paperUSDT: paperBalances.toobit },
hyperliquid: { totalUSDT: 0, paperUSDT: paperBalances.hyperliquid }
};
if (!botConfig.dryRun) {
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
addLog('СИСТЕМА', 'Торговое ядро ZLATA запущено на порту ' + port + '. Активные рынки: ' + activeMarkets + ' | Открытых позиций в памяти: ' + activePositions.length);
});
