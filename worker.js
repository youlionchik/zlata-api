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
        ["https:/", "api" + ".gateio.ws", "api/v4/spot/tickers"].join("/"),
        ["https:/", "api" + ".gateio.ws", "api/v4/futures/usdt/tickers"].join("/"),
        ["https:/", "api" + ".bitget.com", "api/v2/spot/market/tickers"].join("/"),
        ["https:/", "api" + ".bitget.com", "api/v2/mix/market/tickers?productType=USDT-FUTURES"].join("/"),
        ["https:/", "api" + ".dexscreener.com", "latest/dex/tokens/So11111111111111111111111111111111111111112,EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c,0x912CE59144191C1204E64559FE8253a0e49E6548,0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2,0x45804880De22913dAFE09f4980848ECE6EcbAf78,HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr"].join("/")
      ];



      const [
        bybitSpot, bybitFut,
        okxSpot, okxFut,
        gateSpot, gateFut,
        bitgetSpot, bitgetFut,
        dexRes
      ] = await Promise.allSettled(urls.map(u => fetch(u).then(r => r.json())));

      // Криптовалюты + Золото (PAXG, XAUT) + Евро (EURC)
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

      // 2. OKX Spot & Perp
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

      // 3. Gate.io Spot & Perp
      if (gateSpot.status === "fulfilled" && Array.isArray(gateSpot.value)) {
        gateSpot.value.forEach(item => {
          if (item.currency_pair?.endsWith("_USDT")) {
            const sym = item.currency_pair.replace("_USDT", "");
            if (prices[sym] && +item.highest_bid > 0 && +item.lowest_ask > 0) {
              prices[sym].cex.push({ exchange: "Gate.io Spot", bid: +item.highest_bid, ask: +item.lowest_ask });
            }
          }
        });
      }
      if (gateFut.status === "fulfilled" && Array.isArray(gateFut.value)) {
        gateFut.value.forEach(item => {
          if (item.contract?.endsWith("_USDT")) {
            const sym = item.contract.replace("_USDT", "");
            if (prices[sym] && +item.highest_bid > 0 && +item.lowest_ask > 0) {
              prices[sym].fut.push({ exchange: "Gate.io Perp", bid: +item.highest_bid, ask: +item.lowest_ask });
            }
          }
        });
      }

      // 4. Bitget Spot & Perp
      if (bitgetSpot.status === "fulfilled" && Array.isArray(bitgetSpot.value?.data)) {
        bitgetSpot.value.data.forEach(item => {
          if (item.symbol?.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bidPr > 0 && +item.askPr > 0) {
              prices[sym].cex.push({ exchange: "Bitget Spot", bid: +item.bidPr, ask: +item.askPr });
            }
          }
        });
      }
      if (bitgetFut.status === "fulfilled" && Array.isArray(bitgetFut.value?.data)) {
        bitgetFut.value.data.forEach(item => {
          if (item.symbol?.endsWith("USDT")) {
            const sym = item.symbol.replace("USDT", "");
            if (prices[sym] && +item.bidPr > 0 && +item.askPr > 0) {
              prices[sym].fut.push({ exchange: "Bitget Perp", bid: +item.bidPr, ask: +item.askPr });
            }
          }
        });
      }

      // 5. DEX пулы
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
