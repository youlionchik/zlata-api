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
      const pairs = [
        "BTC", "ETH", "SOL", "TON", "ARB", "XRP", "DOGE", "AVAX", "LINK", "NEAR",
        "SUI", "APT", "OP", "PEPE", "WIF", "JUP", "RENDER", "TIA", "INJ", "SEI"
      ];
      const prices = {};
      pairs.forEach(sym => { prices[sym] = { cex: [], fut: [], dex: [] }; });

      const dexTokens = [
        "So11111111111111111111111111111111111111112",
        "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c",
        "0x912CE59144191C1204E64559FE8253a0e49E6548",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
        "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof"
      ].join(",");

      const u = (parts, path) => "https://" + parts.join(".") + "/" + path;
      const safeFetch = (url, opts = {}) =>
        fetch(url, {
          ...opts,
          headers: { "User-Agent": "Mozilla/5.0", ...(opts.headers || {}) },
          signal: AbortSignal.timeout(2500)
        }).then(r => r.ok ? r.json() : null).catch(() => null);

      const [
        bybitSpot, bybitFut,
        okxSpot, okxFut,
        kucoinSpot,
        gateSpot, gateFut,
        mexcSpot,
        bitgetSpot, bitgetFut,
        hyperliquidMeta, dexRes
      ] = await Promise.all([
        safeFetch(u(["api", "bybit", "com"], "v5/market/tickers?category=spot")),
        safeFetch(u(["api", "bybit", "com"], "v5/market/tickers?category=linear")),
        safeFetch(u(["www", "okx", "com"], "api/v5/market/tickers?instType=SPOT")),
        safeFetch(u(["www", "okx", "com"], "api/v5/market/tickers?instType=SWAP")),
        safeFetch(u(["api", "kucoin", "com"], "api/v1/market/allTickers")),
        safeFetch(u(["api", "gateio", "ws"], "api/v4/spot/tickers")),
        safeFetch(u(["api", "gateio", "ws"], "api/v4/futures/usdt/tickers")),
        safeFetch(u(["api", "mexc", "com"], "api/v3/ticker/bookTicker")),
        safeFetch(u(["api", "bitget", "com"], "api/v2/spot/market/tickers")),
        safeFetch(u(["api", "bitget", "com"], "api/v2/mix/market/tickers?productType=USDT-FUTURES")),
        safeFetch(u(["api", "hyperliquid", "xyz"], "info"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "allMids" })
        }),
        safeFetch(u(["api", "dexscreener", "com"], "latest/dex/tokens/" + dexTokens))
      ]);

      const add = (sym, type, exchange, bid, ask) => {
        if (prices[sym] && Number(bid) > 0 && Number(ask) > 0) {
          prices[sym][type].push({ exchange, bid: Number(bid), ask: Number(ask) });
        }
      };

      if (bybitSpot?.result?.list) {
        bybitSpot.result.list.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "cex", "Bybit Spot", i.bid1Price, i.ask1Price);
        });
      }
      if (bybitFut?.result?.list) {
        bybitFut.result.list.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "fut", "Bybit Perp", i.bid1Price, i.ask1Price);
        });
      }
      if (Array.isArray(okxSpot?.data)) {
        okxSpot.data.forEach(i => {
          if (i.instId.endsWith("-USDT")) add(i.instId.replace("-USDT", ""), "cex", "OKX Spot", i.bidPx, i.askPx);
        });
      }
      if (Array.isArray(okxFut?.data)) {
        okxFut.data.forEach(i => {
          if (i.instId.endsWith("-USDT-SWAP")) add(i.instId.replace("-USDT-SWAP", ""), "fut", "OKX Perp", i.bidPx, i.askPx);
        });
      }
      if (Array.isArray(kucoinSpot?.data?.ticker)) {
        kucoinSpot.data.ticker.forEach(i => {
          if (i.symbol.endsWith("-USDT")) add(i.symbol.replace("-USDT", ""), "cex", "KuCoin Spot", i.buy, i.sell);
        });
      }
      if (Array.isArray(gateSpot)) {
        gateSpot.forEach(i => {
          if (i.currency_pair.endsWith("_USDT")) add(i.currency_pair.replace("_USDT", ""), "cex", "Gate.io Spot", i.highest_bid, i.lowest_ask);
        });
      }
      if (Array.isArray(gateFut)) {
        gateFut.forEach(i => {
          if (i.contract.endsWith("_USDT")) add(i.contract.replace("_USDT", ""), "fut", "Gate.io Perp", i.highest_bid || i.last, i.lowest_ask || i.last);
        });
      }
      if (Array.isArray(mexcSpot)) {
        mexcSpot.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "cex", "MEXC Spot", i.bidPrice, i.askPrice);
        });
      }
      if (Array.isArray(bitgetSpot?.data)) {
        bitgetSpot.data.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "cex", "Bitget Spot", i.bidPr, i.askPr);
        });
      }
      if (Array.isArray(bitgetFut?.data)) {
        bitgetFut.data.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "fut", "Bitget Perp", i.bidPr || i.lastPr, i.askPr || i.lastPr);
        });
      }
      if (hyperliquidMeta) {
        Object.entries(hyperliquidMeta).forEach(([sym, mid]) => {
          if (Number(mid) > 0) add(sym.toUpperCase(), "fut", "Hyperliquid Perp", mid, mid);
        });
      }
      if (Array.isArray(dexRes?.pairs)) {
        dexRes.pairs.forEach(pool => {
          const sym = pool.baseToken?.symbol?.toUpperCase();
          if (prices[sym] && (pool.liquidity?.usd || 0) >= 100000) {
            add(sym, "dex", `${pool.dexId} (${pool.chainId})`, pool.priceUsd, pool.priceUsd);
          }
        });
      }

      const opportunities = [];
      for (const [coin, data] of Object.entries(prices)) {
        const all = [
          ...data.cex.map(x => ({ ...x, t: "c" })),
          ...data.fut.map(x => ({ ...x, t: "f" })),
          ...data.dex.map(x => ({ ...x, t: "d" }))
        ];
        for (const b of all) {
          for (const s of all) {
            if (b.exchange === s.exchange || !b.ask || !s.bid) continue;
            const spread = ((s.bid - b.ask) / b.ask) * 100;
            if (spread > 0.05 && spread <= 100) {
              opportunities.push({
                type: `${b.t}_${s.t}`,
                pair: `${coin}/USDT`,
                route: `${b.exchange} -> ${s.exchange}`,
                buy: b.ask,
                sell: s.bid,
                spread: Number(spread.toFixed(2))
              });
            }
          }
        }
      }

      opportunities.sort((a, b) => b.spread - a.spread);

      return new Response(JSON.stringify({
        updatedAt: Date.now(),
        count: opportunities.length,
        data: opportunities.slice(0, 150)
      }), { headers: corsHeaders });
    } catch (err) {
      return new Response(JSON.stringify({ updatedAt: Date.now(), count: 0, data: [], error: err.message }), { headers: corsHeaders });
    }
  }
};
