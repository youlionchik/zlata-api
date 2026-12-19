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

      const [
        bybitSpot, bybitFut, okxSpot, okxFut,
        kucoinSpot, gateSpot, mexcSpot, bitgetSpot,
        hyperliquidMeta, dexRes
      ] = await Promise.allSettled([
        fetch(u(["api", "bybit", "com"], "v5/market/tickers?category=spot")).then(r => r.json()),
        fetch(u(["api", "bybit", "com"], "v5/market/tickers?category=linear")).then(r => r.json()),
        fetch(u(["www", "okx", "com"], "api/v5/market/tickers?instType=SPOT")).then(r => r.json()),
        fetch(u(["www", "okx", "com"], "api/v5/market/tickers?instType=SWAP")).then(r => r.json()),
        fetch(u(["api", "kucoin", "com"], "api/v1/market/allTickers")).then(r => r.json()),
        fetch(u(["api", "gateio", "ws"], "api/v4/spot/tickers")).then(r => r.json()),
        fetch(u(["api", "mexc", "com"], "api/v3/ticker/bookTicker")).then(r => r.json()),
        fetch(u(["api", "bitget", "com"], "api/v2/spot/market/tickers")).then(r => r.json()),
        fetch(u(["api", "hyperliquid", "xyz"], "info"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "allMids" })
        }).then(r => r.json()),
        fetch(u(["api", "dexscreener", "com"], "latest/dex/tokens/" + dexTokens)).then(r => r.json())
      ]);

      const add = (sym, type, exchange, bid, ask) => {
        if (prices[sym] && Number(bid) > 0 && Number(ask) > 0) {
          prices[sym][type].push({ exchange, bid: Number(bid), ask: Number(ask) });
        }
      };

      if (bybitSpot.status === "fulfilled" && bybitSpot.value?.result?.list) {
        bybitSpot.value.result.list.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "cex", "Bybit Spot", i.bid1Price, i.ask1Price);
        });
      }
      if (bybitFut.status === "fulfilled" && bybitFut.value?.result?.list) {
        bybitFut.value.result.list.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "fut", "Bybit Perp", i.bid1Price, i.ask1Price);
        });
      }
      if (okxSpot.status === "fulfilled" && Array.isArray(okxSpot.value?.data)) {
        okxSpot.value.data.forEach(i => {
          if (i.instId.endsWith("-USDT")) add(i.instId.replace("-USDT", ""), "cex", "OKX Spot", i.bidPx, i.askPx);
        });
      }
      if (okxFut.status === "fulfilled" && Array.isArray(okxFut.value?.data)) {
        okxFut.value.data.forEach(i => {
          if (i.instId.endsWith("-USDT-SWAP")) add(i.instId.replace("-USDT-SWAP", ""), "fut", "OKX Perp", i.bidPx, i.askPx);
        });
      }
      if (kucoinSpot.status === "fulfilled" && Array.isArray(kucoinSpot.value?.data?.ticker)) {
        kucoinSpot.value.data.ticker.forEach(i => {
          if (i.symbol.endsWith("-USDT")) add(i.symbol.replace("-USDT", ""), "cex", "KuCoin Spot", i.buy, i.sell);
        });
      }
      if (gateSpot.status === "fulfilled" && Array.isArray(gateSpot.value)) {
        gateSpot.value.forEach(i => {
          if (i.currency_pair.endsWith("_USDT")) add(i.currency_pair.replace("_USDT", ""), "cex", "Gate.io Spot", i.highest_bid, i.lowest_ask);
        });
      }
      if (mexcSpot.status === "fulfilled" && Array.isArray(mexcSpot.value)) {
        mexcSpot.value.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "cex", "MEXC Spot", i.bidPrice, i.askPrice);
        });
      }
      if (bitgetSpot.status === "fulfilled" && Array.isArray(bitgetSpot.value?.data)) {
        bitgetSpot.value.data.forEach(i => {
          if (i.symbol.endsWith("USDT")) add(i.symbol.slice(0, -4), "cex", "Bitget Spot", i.bidPr, i.askPr);
        });
      }
      if (hyperliquidMeta.status === "fulfilled" && hyperliquidMeta.value) {
        Object.entries(hyperliquidMeta.value).forEach(([sym, mid]) => {
          if (Number(mid) > 0) add(sym.toUpperCase(), "fut", "Hyperliquid Perp", mid, mid);
        });
      }
      if (dexRes.status === "fulfilled" && Array.isArray(dexRes.value?.pairs)) {
        dexRes.value.pairs.forEach(pool => {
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
        data: opportunities.slice(0, 100)
      }), { headers: corsHeaders });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: corsHeaders });
    }
  }
};
