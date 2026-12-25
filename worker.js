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
      const [
        bybitSpot, bybitFut,
        okxSpot, okxFut,
        bingxSpot, bingxFut,
        phemexAll,
        toobitSpot, toobitFut,
        hlRes,
        dexRes
      ] = await Promise.allSettled([
        // 1. Bybit
        fetch("https://api.bybit.com/v5/market/tickers?category=spot").then(r => r.json()),
        fetch("https://api.bybit.com/v5/market/tickers?category=linear").then(r => r.json()),
        // 2. OKX
        fetch("https://www.okx.com/api/v5/market/tickers?instType=SPOT").then(r => r.json()),
        fetch("https://www.okx.com/api/v5/market/tickers?instType=SWAP").then(r => r.json()),
        // 3. BingX
        fetch("https://open-api.bingx.com/openApi/spot/v1/ticker/bookTicker").then(r => r.json()),
        fetch("https://open-api.bingx.com/openApi/swap/v2/quote/bookTicker").then(r => r.json()),
        // 4. Phemex
        fetch("https://api.phemex.com/md/v2/ticker/24hr/all").then(r => r.json()),
        // 5. Toobit
        fetch("https://api.toobit.com/quote/v1/ticker/bookTicker").then(r => r.json()),
        fetch("https://api.toobit.com/quote/v1/contract/ticker/bookTicker").then(r => r.json()),
        // 6. Hyperliquid (Perp)
        fetch("https://api.hyperliquid.xyz/info", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "metaAndAssetCtxs" })
        }).then(r => r.json()),
        // 7. DEX пулы
        fetch("https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112,EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c,0x912CE59144191C1204E64559FE8253a0e49E6548,0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2,0x45804880De22913dAFE09f4980848ECE6EcbAf78,HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr").then(r => r.json())
      ]);

      const pairs = [
        "BTC", "ETH", "SOL", "TON", "ARB", "XRP", "DOGE", "AVAX", "LINK",
        "NEAR", "SUI", "APT", "PEPE", "WIF", "OP",
        "PAXG", "XAUT", "EURC"
      ];
      const prices = {};
      pairs.forEach(p => prices[p] = { cex: [], fut: [], dex: [] });

      // 1. Bybit Spot & Perp
      if (bybitSpot.status === "fulfilled" && bybitSpot.value?.result?.list) {
        bybitSpot.value.result.list.forEach(item => {
          if (item.symbol?.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bid1Price > 0 && +item.ask1Price > 0) {
              prices[sym].cex.push({ exchange: "Bybit Spot", bid: +item.bid1Price, ask: +item.ask1Price });
            }
          }
        });
      }
      if (bybitFut.status === "fulfilled" && bybitFut.value?.result?.list) {
        bybitFut.value.result.list.forEach(item => {
          if (item.symbol?.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bid1Price > 0 && +item.ask1Price > 0) {
              prices[sym].fut.push({ exchange: "Bybit Perp", bid: +item.bid1Price, ask: +item.ask1Price });
            }
          }
        });
      }

      // 2. OKX Spot & Perp
      if (okxSpot.status === "fulfilled" && Array.isArray(okxSpot.value?.data)) {
        okxSpot.value.data.forEach(item => {
          if (item.instId?.endsWith("-USDT")) {
            const sym = item.instId.replace("-USDT", "");
            if (prices[sym] && +item.bidPx > 0 && +item.askPx > 0) {
              prices[sym].cex.push({ exchange: "OKX Spot", bid: +item.bidPx, ask: +item.askPx });
            }
          }
        });
      }
      if (okxFut.status === "fulfilled" && Array.isArray(okxFut.value?.data)) {
        okxFut.value.data.forEach(item => {
          if (item.instId?.endsWith("-USDT-SWAP")) {
            const sym = item.instId.replace("-USDT-SWAP", "");
            if (prices[sym] && +item.bidPx > 0 && +item.askPx > 0) {
              prices[sym].fut.push({ exchange: "OKX Perp", bid: +item.bidPx, ask: +item.askPx });
            }
          }
        });
      }

      // 3. BingX Spot & Perp
      if (bingxSpot.status === "fulfilled" && Array.isArray(bingxSpot.value?.data)) {
        bingxSpot.value.data.forEach(item => {
          if (item.symbol?.endsWith("_USDT") || item.symbol?.endsWith("-USDT")) {
            const sym = item.symbol.replace(/[_-]USDT$/, "");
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

      // 4. Phemex Spot & Perp (цены в Phemex Scaled * 10^-8)
      if (phemexAll.status === "fulfilled" && Array.isArray(phemexAll.value?.result)) {
        phemexAll.value.result.forEach(item => {
          if (!item.symbol) return;
          const bid = +item.bidEp / 1e8;
          const ask = +item.askEp / 1e8;
          if (bid <= 0 || ask <= 0) return;

          if (item.symbol.startsWith("s") && item.symbol.endsWith("USDT")) {
            const sym = item.symbol.slice(1, -4);
            if (prices[sym]) prices[sym].cex.push({ exchange: "Phemex Spot", bid, ask });
          } else if (!item.symbol.startsWith("s") && item.symbol.endsWith("USDT")) {
            const sym = item.symbol.slice(0, -4);
            if (prices[sym]) prices[sym].fut.push({ exchange: "Phemex Perp", bid, ask });
          }
        });
      }

      // 5. Toobit Spot & Perp
      if (toobitSpot.status === "fulfilled" && Array.isArray(toobitSpot.value)) {
        toobitSpot.value.forEach(item => {
          if (item.s?.endsWith("USDT")) {
            const sym = item.s.replace("USDT", "");
            if (prices[sym] && +item.b > 0 && +item.a > 0) {
              prices[sym].cex.push({ exchange: "Toobit Spot", bid: +item.b, ask: +item.a });
            }
          }
        });
      }
      if (toobitFut.status === "fulfilled" && Array.isArray(toobitFut.value)) {
        toobitFut.value.forEach(item => {
          if (item.s?.endsWith("-SWAP-USDT") || item.s?.endsWith("USDT")) {
            const sym = item.s.replace("-SWAP-USDT", "").replace("USDT", "");
            if (prices[sym] && +item.b > 0 && +item.a > 0) {
              prices[sym].fut.push({ exchange: "Toobit Perp", bid: +item.b, ask: +item.a });
            }
          }
        });
      }

      // 6. Hyperliquid Perp
      if (hlRes.status === "fulfilled" && Array.isArray(hlRes.value) && hlRes.value.length === 2) {
        const universe = hlRes.value[0]?.universe || [];
        const ctxs = hlRes.value[1] || [];
        universe.forEach((asset, idx) => {
          const sym = asset.name;
          const ctx = ctxs[idx];
          if (prices[sym] && ctx?.impactPxs && Array.isArray(ctx.impactPxs)) {
            const bid = +ctx.impactPxs[0];
            const ask = +ctx.impactPxs[1];
            if (bid > 0 && ask > 0) {
              prices[sym].fut.push({ exchange: "Hyperliquid Perp", bid, ask });
            }
          }
        });
      }

      // 7. DEX пулы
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
