export default {
  async fetch(request, env, ctx) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Content-Type': 'application/json;charset=UTF-8'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      const safeJson = async (url, init = {}) => {
        try {
          const ctrl = new AbortController();
          const id = setTimeout(() => ctrl.abort(), 3500);
          const res = await fetch(url, { ...init, signal: ctrl.signal });
          clearTimeout(id);
          if (!res.ok) return null;
          return await res.json();
        } catch {
          return null;
        }
      };

      const URLS = {
        bybitPerp:   ["https://api.", "bybit.com", "/v5/market/tickers?category=linear"].join(""),
        bybitSpot:   ["https://api.", "bybit.com", "/v5/market/tickers?category=spot"].join(""),
        okxPerp:     ["https://www.", "okx.com", "/api/v5/market/tickers?instType=SWAP"].join(""),
        okxSpot:     ["https://www.", "okx.com", "/api/v5/market/tickers?instType=SPOT"].join(""),
        bingxPerp:   ["https://open-api.", "bingx.com", "/openApi/swap/v2/quote/ticker"].join(""),
        bingxSpot:   ["https://open-api.", "bingx.com", "/openApi/spot/v1/ticker/24hr"].join(""),
        phemexPerp:  ["https://api.", "phemex.com", "/md/v2/ticker/24hr/all"].join(""),
        toobitPerp:  ["https://api.", "toobit.com", "/quote/v1/contract/ticker/bookTicker"].join(""),
        toobitSpot:  ["https://api.", "toobit.com", "/quote/v1/ticker/bookTicker"].join(""),
        hyperliquid: ["https://api.", "hyperliquid.xyz", "/info"].join("")
      };

      const [
        bybitPerp, bybitSpot,
        okxPerp, okxSpot,
        bingxPerp, bingxSpot,
        phemexPerp,
        toobitPerp, toobitSpot,
        hlMeta
      ] = await Promise.all([
        safeJson(URLS.bybitPerp),
        safeJson(URLS.bybitSpot),
        safeJson(URLS.okxPerp),
        safeJson(URLS.okxSpot),
        safeJson(URLS.bingxPerp),
        safeJson(URLS.bingxSpot),
        safeJson(URLS.phemexPerp),
        safeJson(URLS.toobitPerp),
        safeJson(URLS.toobitSpot),
        safeJson(URLS.hyperliquid, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'metaAndAssetCtxs' })
        })
      ]);

      const books = {};
      const addQuote = (coin, venue, kind, bid, ask) => {
        if (!coin || !bid || !ask || bid <= 0 || ask <= 0 || ask < bid * 0.8) return;
        const key = coin.toUpperCase().replace(/^1000/, '');
        if (!books[key]) books[key] = [];
        books[key].push({ venue, kind, bid: Number(bid), ask: Number(ask) });
      };

      // 1. Bybit
      (bybitPerp?.result?.list || []).forEach(i => {
        if (i.symbol?.endsWith('USDT')) addQuote(i.symbol.slice(0, -4), 'Bybit Perp', 'f', i.bid1Price, i.ask1Price);
      });
      (bybitSpot?.result?.list || []).forEach(i => {
        if (i.symbol?.endsWith('USDT')) addQuote(i.symbol.slice(0, -4), 'Bybit Spot', 'c', i.bid1Price, i.ask1Price);
      });

      // 2. OKX
      (okxPerp?.data || []).forEach(i => {
        if (i.instId?.endsWith('-USDT-SWAP')) addQuote(i.instId.split('-')[0], 'OKX Perp', 'f', i.bidPx, i.askPx);
      });
      (okxSpot?.data || []).forEach(i => {
        if (i.instId?.endsWith('-USDT')) addQuote(i.instId.split('-')[0], 'OKX Spot', 'c', i.bidPx, i.askPx);
      });

      // 3. BingX
      (bingxPerp?.data || []).forEach(i => {
        if (i.symbol?.endsWith('-USDT')) addQuote(i.symbol.split('-')[0], 'BingX Perp', 'f', i.bidPrice || i.lastPrice, i.askPrice || i.lastPrice);
      });
      (bingxSpot?.data || []).forEach(i => {
        if (i.symbol?.endsWith('_USDT')) addQuote(i.symbol.split('_')[0], 'BingX Spot', 'c', i.bidPrice, i.askPrice);
      });

      // 4. Phemex
      (phemexPerp?.result || []).forEach(i => {
        if (i.symbol?.endsWith('USDT')) {
          const bid = i.bidRp ? Number(i.bidRp) : (i.bidEp ? Number(i.bidEp) / 1e4 : 0);
          const ask = i.askRp ? Number(i.askRp) : (i.askEp ? Number(i.askEp) / 1e4 : 0);
          addQuote(i.symbol.slice(0, -4), 'Phemex Perp', 'f', bid, ask);
        }
      });

      // 5. Toobit
      (Array.isArray(toobitPerp) ? toobitPerp : []).forEach(i => {
        if (i.s?.endsWith('-SWAP-USDT')) addQuote(i.s.replace('-SWAP-USDT', ''), 'Toobit Perp', 'f', i.b, i.a);
      });
      (Array.isArray(toobitSpot) ? toobitSpot : []).forEach(i => {
        if (i.s?.endsWith('USDT')) addQuote(i.s.slice(0, -4), 'Toobit Spot', 'c', i.b, i.a);
      });

      // 6. Hyperliquid (Perps)
      if (Array.isArray(hlMeta) && hlMeta.length >= 2) {
        const universe = hlMeta[0]?.universe || [];
        const ctxs = hlMeta[1] || [];
        universe.forEach((asset, idx) => {
          const c = ctxs[idx];
          if (asset?.name && c?.impactPxs && c.impactPxs.length >= 2) {
            addQuote(asset.name, 'Hyperliquid Perp', 'f', c.impactPxs[0], c.impactPxs[1]);
          }
        });
      }

      const opportunities = [];
      for (const [coin, venues] of Object.entries(books)) {
        if (venues.length < 2) continue;
        for (let i = 0; i < venues.length; i++) {
          for (let j = 0; j < venues.length; j++) {
            if (i === j) continue;
            const buyLeg = venues[i];
            const sellLeg = venues[j];
            if (buyLeg.venue === sellLeg.venue) continue;

            const spread = ((sellLeg.bid - buyLeg.ask) / buyLeg.ask) * 100;
            if (spread > 0.05 && spread < 12) {
              const type = buyLeg.kind + '_' + sellLeg.kind;
              opportunities.push({
                type,
                pair: coin + '/USDT',
                route: buyLeg.venue + ' → ' + sellLeg.venue,
                buy: buyLeg.ask,
                sell: sellLeg.bid,
                spread: Number(spread.toFixed(2))
              });
            }
          }
        }
      }

      opportunities.sort((a, b) => b.spread - a.spread);

      return new Response(JSON.stringify({
        ok: true,
        updatedAt: Date.now(),
        count: opportunities.length,
        data: opportunities.slice(0, 80)
      }), { headers: corsHeaders });

    } catch (err) {
      return new Response(JSON.stringify({ ok: false, error: err.message }), {
        status: 500,
        headers: corsHeaders
      });
    }
  }
};
