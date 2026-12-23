export default {
  async fetch(request) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      const urls = [
        ["https:/", "api" + ".bybit.com", "v5/market/tickers?category=spot"].join("/"),
        ["https:/", "api" + ".bybit.com", "v5/market/tickers?category=linear"].join("/"),
        ["https:/", "www" + ".okx.com", "api/v5/market/tickers?instType=SPOT"].join("/"),
        ["https:/", "www" + ".okx.com", "api/v5/market/tickers?instType=SWAP"].join("/"),
        ["https:/", "data-api" + ".binance.vision", "api/v3/ticker/bookTicker"].join("/"),
        ["https:/", "fapi" + ".binance.com", "fapi/v1/ticker/bookTicker"].join("/"),
        ["https:/", "open-api" + ".bingx.com", "openApi/spot/v1/ticker/bookTicker"].join("/"),
        ["https:/", "open-api" + ".bingx.com", "openApi/swap/v2/quote/bookTicker"].join("/"),
        ["https:/", "api" + ".coinex.com", "v2/spot/ticker"].join("/"),
        ["https:/", "api" + ".coinex.com", "v2/futures/ticker"].join("/"),
        ["https:/", "api" + ".phemex.com", "md/v2/ticker/24hr/all"].join("/"),
        ["https:/", "api" + ".dexscreener.com", "latest/dex/tokens/So11111111111111111111111111111111111111112,EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c,0x912CE59144191C1204E64559FE8253a0e49E6548,0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2,0x45804880De22913dAFE09f4980848ECE6EcbAf78,HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr"].join("/")
      ];

      const [
        bybitSpot, bybitFut,
        okxSpot, okxFut,
        binSpot, binFut,
        bingxSpot, bingxFut,
        coinexSpot, coinexFut,
        phemexAll,
        dexRes
      ] = await Promise.allSettled(urls.map(u => fetch(u).then(r => r.json())));

      const pairs = [
        "BTC", "ETH", "SOL", "TON", "ARB", "XRP", "DOGE", "AVAX", "LINK",
        "NEAR", "SUI", "APT", "PEPE", "WIF", "OP",
        "PAXG", "XAUT", "EURC"
      ];
      const prices = {};
      pairs.forEach(p => prices[p] = { cex: [], fut: [], dex: [] });

      // 1. Bybit
      if (bybitSpot.status === "fulfilled" && bybitSpot.value?.result?.list) {
        bybitSpot.value.result.list.forEach(item => {
          if (item.symbol.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bid1Price > 0 && +item.ask1Price > 0) {
              prices[sym].cex.push({ exchange: "Bybit Spot", bid: +item.bid1Price, ask: +item.ask1Price });
            }
          }
        });
      }
      if (bybitFut.status === "fulfilled" && bybitFut.value?.result?.list) {
        bybitFut.value.result.list.forEach(item => {
          if (item.symbol.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bid1Price > 0 && +item.ask1Price > 0) {
              prices[sym].fut.push({ exchange: "Bybit Perp", bid: +item.bid1Price, ask: +item.ask1Price });
            }
          }
        });
      }

      // 2. OKX
      if (okxSpot.status === "fulfilled" && Array.isArray(okxSpot.value?.data)) {
        okxSpot.value.data.forEach(item => {
          if (item.instId.endsWith("-USDT")) {
            const sym = item.instId.replace("-USDT", "");
            if (prices[sym] && +item.bidPx > 0 && +item.askPx > 0) {
              prices[sym].cex.push({ exchange: "OKX Spot", bid: +item.bidPx, ask: +item.askPx });
            }
          }
        });
      }
      if (okxFut.status === "fulfilled" && Array.isArray(okxFut.value?.data)) {
        okxFut.value.data.forEach(item => {
          if (item.instId.endsWith("-USDT-SWAP")) {
            const sym = item.instId.replace("-USDT-SWAP", "");
            if (prices[sym] && +item.bidPx > 0 && +item.askPx > 0) {
              prices[sym].fut.push({ exchange: "OKX Perp", bid: +item.bidPx, ask: +item.askPx });
            }
          }
        });
      }

      // 3. Binance
      if (binSpot.status === "fulfilled" && Array.isArray(binSpot.value)) {
        binSpot.value.forEach(item => {
          if (item.symbol?.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bidPrice > 0 && +item.askPrice > 0) {
              prices[sym].cex.push({ exchange: "Binance Spot", bid: +item.bidPrice, ask: +item.askPrice });
            }
          }
        });
      }
      if (binFut.status === "fulfilled" && Array.isArray(binFut.value)) {
        binFut.value.forEach(item => {
          if (item.symbol?.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bidPrice > 0 && +item.askPrice > 0) {
              prices[sym].fut.push({ exchange: "Binance Perp", bid: +item.bidPrice, ask: +item.askPrice });
            }
          }
        });
      }

      // 4. BingX
      if (bingxSpot.status === "fulfilled" && Array.isArray(bingxSpot.value?.data)) {
        bingxSpot.value.data.forEach(item => {
          if (item.symbol?.endsWith("-USDT")) {
            const sym = item.symbol.replace("-USDT", "");
            if (prices[sym] && +item.bidPrice > 0 && +item.askPrice > 0) {
              prices[sym].cex.push({ exchange: "BingX Spot", bid: +item.bidPrice, ask: +item.askPrice });
            }
          }
        });
      }
      if (bingxFut.status === "fulfilled" && Array.isArray(bingxFut.value?.data)) {
        bingxFut.value.data.forEach(item => {
          if (item.symbol?.endsWith("-USDT")) {
            const sym = item.symbol.replace("-USDT", "");
            if (prices[sym] && +item.bidPrice > 0 && +item.askPrice > 0) {
              prices[sym].fut.push({ exchange: "BingX Perp", bid: +item.bidPrice, ask: +item.askPrice });
            }
          }
        });
      }

      // 5. CoinEx
      if (coinexSpot.status === "fulfilled" && Array.isArray(coinexSpot.value?.data)) {
        coinexSpot.value.data.forEach(item => {
          if (item.market?.endsWith("USDT")) {
            const sym = item.market.replace("USDT", "");
            if (prices[sym] && +item.last > 0) {
              prices[sym].cex.push({ exchange: "CoinEx Spot", bid: +item.last, ask: +item.last });
            }
          }
        });
      }
      if (coinexFut.status === "fulfilled" && Array.isArray(coinexFut.value?.data)) {
        coinexFut.value.data.forEach(item => {
          if (item.market?.endsWith("USDT")) {
            const sym = item.market.replace("USDT", "");
            if (prices[sym] && +item.last > 0) {
              prices[sym].fut.push({ exchange: "CoinEx Perp", bid: +item.last, ask: +item.last });
            }
          }
        });
      }

      // 6. Phemex
      if (phemexAll.status === "fulfilled" && Array.isArray(phemexAll.value?.result)) {
        phemexAll.value.result.forEach(item => {
          const s = item.symbol || "";
          if (s.startsWith("s") && s.endsWith("USDT")) {
            const sym = s.slice(1).replace("USDT", "");
            const bid = +(item.bidEp || 0) / 1e8;
            const ask = +(item.askEp || 0) / 1e8;
            if (prices[sym] && bid > 0 && ask > 0) {
              prices[sym].cex.push({ exchange: "Phemex Spot", bid, ask });
            }
          } else if (s.endsWith("USDT") && !s.startsWith("s")) {
            const sym = s.replace("USDT", "");
            const bid = +(item.bidRp || 0);
            const ask = +(item.askRp || 0);
            if (prices[sym] && bid > 0 && ask > 0) {
              prices[sym].fut.push({ exchange: "Phemex Perp", bid, ask });
            }
          }
        });
      }

      // 7. DEX
      if (dexRes.status === "fulfilled" && Array.isArray(dexRes.value?.pairs)) {
        dexRes.value.pairs.forEach(pool => {
          let sym = pool.baseToken?.symbol?.toUpperCase();
          if (sym === "WETH") sym = "ETH";
          if (prices[sym] && pool.liquidity?.usd > 50000) {
            const p = +pool.priceUsd;
            if (p > 0) {
              prices[sym].dex.push({ exchange: `${pool.dexId} (${pool.chainId})`, bid: p, ask: p });
            }
          }
        });
      }

      const opportunities = [];
      for (const [coin, data] of Object.entries(prices)) {
        const allBuy = [
          ...data.cex.map(x => ({ ...x, t: "c" })),
          ...data.fut.map(x => ({ ...x, t: "f" })),
          ...data.dex.map(x => ({ ...x, t: "d" }))
        ];
        const allSell = [...allBuy];

        for (const b of allBuy) {
          for (const s of allSell) {
            if (b.exchange === s.exchange || !b.ask || !s.bid) continue;
            const spread = ((s.bid - b.ask) / b.ask) * 100;
            if (spread > 0.02 && spread < 20) {
              opportunities.push({
                type: `${b.t}_${s.t}`,
                pair: `${coin}/USDT`,
                route: `${b.exchange} → ${s.exchange}`,
                buy: b.ask,
                sell: s.bid,
                spread: +spread.toFixed(2)
              });
            }
          }
        }
      }

      opportunities.sort((a, b) => b.spread - a.spread);

      return new Response(JSON.stringify({
        updatedAt: Date.now(),
        count: opportunities.length,
        data: opportunities.slice(0, 80)
      }), { headers: corsHeaders });

    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: corsHeaders });
    }
  }
};
