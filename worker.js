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
      const [bybitSpot, bybitFut, okxSpot, okxFut, dexRes] = await Promise.allSettled([
        fetch("https://api.bybit.com/v5/market/tickers?category=spot").then(r => r.json()),
        fetch("https://api.bybit.com/v5/market/tickers?category=linear").then(r => r.json()),
        fetch("https://www.okx.com/api/v5/market/tickers?instType=SPOT").then(r => r.json()),
        fetch("https://www.okx.com/api/v5/market/tickers?instType=SWAP").then(r => r.json()),
        fetch("https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112,EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c,0x912CE59144191C1204E64559FE8253a0e49E6548,0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2").then(r => r.json())
      ]);

      const pairs = ["BTC", "ETH", "SOL", "TON", "ARB", "XRP", "DOGE", "AVAX", "LINK", "NEAR", "SUI", "APT", "PEPE", "WIF", "OP"];
      const prices = {};
      pairs.forEach(p => prices[p] = { cex: [], fut: [], dex: [] });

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
              prices[sym].fut.push({ exchange: "OKX Swap", bid: +item.bidPx, ask: +item.askPx });
            }
          }
        });
      }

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
        data: opportunities.slice(0, 60)
      }), { headers: corsHeaders });

    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: corsHeaders });
    }
  }
};

