import WebSocket from "ws";
import { telegramService } from "./telegramService.ts";
import type {
  ApiStateResponse,
  ConfirmationCheck,
  EngineSettings,
  FootprintBar,
  FootprintCell,
  OrderBookWall,
  OrderFlowZone,
  SetupType,
  SymbolId,
  SymbolStateSnapshot,
  TradeSignal,
  UnfinishedBusinessLevel,
  VolumeProfileBucket,
  VolumeProfileData,
} from "../shared/types.ts";

interface SymbolMeta {
  symbol: SymbolId;
  displayNameAr: string;
  tickSize: number;
  decimals: number;
  tradesThreshold: number;
  binanceFuturesSymbol?: string;
  binanceSpotSymbol?: string;
  bybitSymbol?: string;
  isGoldSpotCalibrated?: boolean;
}

const SYMBOL_CATALOG: Record<SymbolId, SymbolMeta> = {
  XAUUSDT: {
    symbol: "XAUUSDT",
    displayNameAr: "الذهب (XAU/USD)",
    tickSize: 0.5,
    decimals: 2,
    tradesThreshold: 35,
    binanceFuturesSymbol: "XAUUSDT",
    binanceSpotSymbol: "PAXGUSDT",
    bybitSymbol: "XAUUSDT",
    isGoldSpotCalibrated: true,
  },
  PAXGUSDT: {
    symbol: "PAXGUSDT",
    displayNameAr: "الذهب الرقمي (PAXG)",
    tickSize: 0.5,
    decimals: 2,
    tradesThreshold: 25,
    binanceSpotSymbol: "PAXGUSDT",
    bybitSymbol: "PAXGUSDT",
  },
  XAGUSDT: {
    symbol: "XAGUSDT",
    displayNameAr: "الفضة (XAG/USD)",
    tickSize: 0.05,
    decimals: 3,
    tradesThreshold: 120,
    binanceFuturesSymbol: "XAGUSDT",
    bybitSymbol: "XAGUSDT",
  },
  BTCUSDT: {
    symbol: "BTCUSDT",
    displayNameAr: "بيتكوين (BTC/USDT)",
    tickSize: 25,
    decimals: 2,
    tradesThreshold: 18,
    binanceFuturesSymbol: "BTCUSDT",
    binanceSpotSymbol: "BTCUSDT",
    bybitSymbol: "BTCUSDT",
  },
  ETHUSDT: {
    symbol: "ETHUSDT",
    displayNameAr: "إيثيريوم (ETH/USDT)",
    tickSize: 2,
    decimals: 2,
    tradesThreshold: 110,
    binanceFuturesSymbol: "ETHUSDT",
    binanceSpotSymbol: "ETHUSDT",
    bybitSymbol: "ETHUSDT",
  },
  EURUSDT: {
    symbol: "EURUSDT",
    displayNameAr: "اليورو دولار (EUR/USD)",
    tickSize: 0.0002,
    decimals: 4,
    tradesThreshold: 8000,
    binanceSpotSymbol: "EURUSDT",
    bybitSymbol: "EURUSDT",
  },
};

const ALL_SYMBOLS: SymbolId[] = [
  "XAUUSDT",
  "PAXGUSDT",
  "XAGUSDT",
  "BTCUSDT",
  "ETHUSDT",
  "EURUSDT",
];

interface RawKline {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyVolume: number; // Ask volume
}

interface DepthLevel {
  price: number;
  size: number;
}

interface InternalSymbolState {
  meta: SymbolMeta;
  livePrice: number;
  spotCalibratedPrice: number;
  spotOffset: number;
  dailyAtr: number;
  connectionStatus: "LIVE" | "CONNECTING" | "SYNCING";
  feedSource: string;
  raw30m: RawKline[];
  raw5m: RawKline[];
  raw1m: RawKline[];
  liveBuckets30m: Map<number, Map<number, { bid: number; ask: number }>>;
  liveBuckets5m: Map<number, Map<number, { bid: number; ask: number }>>;
  liveBuckets1m: Map<number, Map<number, { bid: number; ask: number }>>;
  bars30m: FootprintBar[];
  bars5m: FootprintBar[];
  bars1m: FootprintBar[];
  volumeProfile: VolumeProfileData;
  zones: OrderFlowZone[];
  unfinishedBusiness: UnfinishedBusinessLevel[];
  confirmations: ConfirmationCheck[];
  bestBidWall: OrderBookWall | null;
  bestAskWall: OrderBookWall | null;
  bidAskImbalancePct: number;
  bids: DepthLevel[];
  asks: DepthLevel[];
  lastAnalyzedAt: number;
  lastSignalKeyAt: Map<string, number>;
}

const SETUP_LABELS_AR: Record<SetupType, string> = {
  VOLUME_CLUSTER_TREND: "تجمع فوليوم في اتجاه صريح (Volume Cluster - Trend)",
  VOLUME_CLUSTER_REJECTION: "تجمع فوليوم عند رفض سعري حاد (Volume Cluster - Rejection)",
  MULTIPLE_HVN: "تطابق نقاط الفوليوم القصوى المتعددة (Multiple HVNs)",
  TRADES_FILTER: "فلتر الصفقات المؤسسية الضخمة (Trades Filter)",
  STACKED_IMBALANCES: "اختلالات متكدسة 300%+ (Stacked Imbalances)",
  VP_ACCUMULATION: "منطقة تجميع الفوليوم بروفايل (VP Accumulation)",
  VP_TREND: "عقدة فوليوم بروفايل في الترند (VP Trend)",
  VP_REJECTION: "رفض سعري على الفوليوم بروفايل (VP Rejection)",
};

function roundToTick(price: number, tickSize: number): number {
  const factor = 1 / tickSize;
  return Math.round(price * factor) / factor;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class OrderFlowEngine {
  private states = new Map<SymbolId, InternalSymbolState>();
  private signals: TradeSignal[] = [];
  private wsConnections = new Map<SymbolId, WebSocket>();
  private pollTimer: NodeJS.Timeout | null = null;
  private spotTimer: NodeJS.Timeout | null = null;
  private started = false;

  private settings: EngineSettings = {
    botEnabled: true,
    autoSendTelegram: true,
    minRrr: 1.25,
    imbalancePercent: 300,
    stackedCount: 3,
    tradesFilterThreshold: 35,
    requireConfirmation: true,
    strictFirstTouch: true,
    strictDailyAtrRule: true,
    watchedSymbols: ["XAUUSDT", "PAXGUSDT", "BTCUSDT", "ETHUSDT"],
  };

  constructor() {
    for (const sym of ALL_SYMBOLS) {
      const meta = SYMBOL_CATALOG[sym];
      this.states.set(sym, {
        meta,
        livePrice: 0,
        spotCalibratedPrice: 0,
        spotOffset: 0,
        dailyAtr: meta.tickSize * 40,
        connectionStatus: "CONNECTING",
        feedSource: "Initializing",
        raw30m: [],
        raw5m: [],
        raw1m: [],
        liveBuckets30m: new Map(),
        liveBuckets5m: new Map(),
        liveBuckets1m: new Map(),
        bars30m: [],
        bars5m: [],
        bars1m: [],
        volumeProfile: { poc: 0, vah: 0, val: 0, shape: "D", buckets: [] },
        zones: [],
        unfinishedBusiness: [],
        confirmations: [],
        bestBidWall: null,
        bestAskWall: null,
        bidAskImbalancePct: 50,
        bids: [],
        asks: [],
        lastAnalyzedAt: 0,
        lastSignalKeyAt: new Map(),
      });
    }
  }

  public async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    await Promise.allSettled(ALL_SYMBOLS.map((sym) => this.syncSymbol(sym)));
    await this.updateSwissquoteSpotOffset();

    for (const sym of ALL_SYMBOLS) {
      this.connectSymbolStream(sym);
    }

    // Periodic full resync (klines + depth + ATR + signal evaluation)
    this.pollTimer = setInterval(() => {
      void this.periodicTick();
    }, 15_000);

    this.spotTimer = setInterval(() => {
      void this.updateSwissquoteSpotOffset();
    }, 30_000);
  }

  private async periodicTick(): Promise<void> {
    await Promise.allSettled(ALL_SYMBOLS.map((sym) => this.syncSymbol(sym, true)));
  }

  private async fetchJson<T>(url: string, timeoutMs = 6000): Promise<T | null> {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "AtlasGoldOrderFlow/1.0" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  }

  private async updateSwissquoteSpotOffset(): Promise<void> {
    const xauState = this.states.get("XAUUSDT");
    if (!xauState || xauState.livePrice <= 0) return;

    type SqQuote = Array<{
      spreadProfilePrices?: Array<{ bid?: number; ask?: number }>;
    }>;
    const data = await this.fetchJson<SqQuote>(
      "https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD",
      5000
    );
    const first = data?.[0]?.spreadProfilePrices?.[0];
    if (first?.bid && first?.ask) {
      const spotMid = (first.bid + first.ask) / 2;
      if (Number.isFinite(spotMid) && spotMid > 100) {
        xauState.spotOffset = spotMid - xauState.livePrice;
        xauState.spotCalibratedPrice = spotMid;
      }
    }
  }

  private async fetchKlines(
    meta: SymbolMeta,
    interval: "1m" | "5m" | "30m" | "1d",
    limit: number
  ): Promise<{ klines: RawKline[]; source: string }> {
    // 1. Try Binance Futures
    if (meta.binanceFuturesSymbol) {
      const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${meta.binanceFuturesSymbol}&interval=${interval}&limit=${limit}`;
      const rows = await this.fetchJson<unknown[][]>(url, 6000);
      if (Array.isArray(rows) && rows.length > 0) {
        return {
          source: "Binance Futures",
          klines: rows.map((r) => {
            const vol = Number(r[5]) || 0;
            const takerBuy = Number(r[9]) || vol * 0.5;
            return {
              ts: Number(r[0]),
              open: Number(r[1]),
              high: Number(r[2]),
              low: Number(r[3]),
              close: Number(r[4]),
              volume: vol,
              takerBuyVolume: Math.min(vol, takerBuy),
            };
          }),
        };
      }
    }

    // 2. Try Binance Spot
    if (meta.binanceSpotSymbol) {
      const url = `https://api.binance.com/api/v3/klines?symbol=${meta.binanceSpotSymbol}&interval=${interval}&limit=${limit}`;
      const rows = await this.fetchJson<unknown[][]>(url, 6000);
      if (Array.isArray(rows) && rows.length > 0) {
        return {
          source: "Binance Spot",
          klines: rows.map((r) => {
            const vol = Number(r[5]) || 0;
            const takerBuy = Number(r[9]) || vol * 0.5;
            return {
              ts: Number(r[0]),
              open: Number(r[1]),
              high: Number(r[2]),
              low: Number(r[3]),
              close: Number(r[4]),
              volume: vol,
              takerBuyVolume: Math.min(vol, takerBuy),
            };
          }),
        };
      }
    }

    // 3. Try Bybit Linear
    if (meta.bybitSymbol) {
      const bybitInterval =
        interval === "1d" ? "D" : interval.replace("m", "");
      const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${meta.bybitSymbol}&interval=${bybitInterval}&limit=${limit}`;
      const resp = await this.fetchJson<{
        result?: { list?: string[][] };
      }>(url, 6000);
      const list = resp?.result?.list;
      if (Array.isArray(list) && list.length > 0) {
        // Bybit returns reverse chronological order
        const sorted = [...list].reverse();
        return {
          source: "Bybit Linear",
          klines: sorted.map((r) => {
            const o = Number(r[1]);
            const h = Number(r[2]);
            const l = Number(r[3]);
            const c = Number(r[4]);
            const vol = Number(r[5]) || 0;
            const range = Math.max(h - l, meta.tickSize);
            const bullRatio = clamp(0.5 + ((c - o) / range) * 0.28, 0.25, 0.75);
            return {
              ts: Number(r[0]),
              open: o,
              high: h,
              low: l,
              close: c,
              volume: vol,
              takerBuyVolume: vol * bullRatio,
            };
          }),
        };
      }
    }

    return { klines: [], source: "Offline" };
  }

  private async fetchOrderBook(meta: SymbolMeta): Promise<{
    bids: DepthLevel[];
    asks: DepthLevel[];
  }> {
    if (meta.binanceFuturesSymbol) {
      const data = await this.fetchJson<{
        bids?: [string, string][];
        asks?: [string, string][];
      }>(
        `https://fapi.binance.com/fapi/v1/depth?symbol=${meta.binanceFuturesSymbol}&limit=50`,
        4500
      );
      if (data?.bids?.length && data?.asks?.length) {
        return {
          bids: data.bids.map(([p, q]) => ({
            price: Number(p),
            size: Number(q),
          })),
          asks: data.asks.map(([p, q]) => ({
            price: Number(p),
            size: Number(q),
          })),
        };
      }
    }

    if (meta.binanceSpotSymbol) {
      const data = await this.fetchJson<{
        bids?: [string, string][];
        asks?: [string, string][];
      }>(
        `https://api.binance.com/api/v3/depth?symbol=${meta.binanceSpotSymbol}&limit=50`,
        4500
      );
      if (data?.bids?.length && data?.asks?.length) {
        return {
          bids: data.bids.map(([p, q]) => ({
            price: Number(p),
            size: Number(q),
          })),
          asks: data.asks.map(([p, q]) => ({
            price: Number(p),
            size: Number(q),
          })),
        };
      }
    }

    return { bids: [], asks: [] };
  }

  private async syncSymbol(symbol: SymbolId, lightweight = false): Promise<void> {
    const state = this.states.get(symbol);
    if (!state) return;

    const [res30, res5, res1, res1d, depth] = await Promise.all([
      this.fetchKlines(state.meta, "30m", 48),
      this.fetchKlines(state.meta, "5m", 60),
      this.fetchKlines(state.meta, "1m", 90),
      lightweight && state.dailyAtr > state.meta.tickSize * 5
        ? Promise.resolve(null)
        : this.fetchKlines(state.meta, "1d", 20),
      this.fetchOrderBook(state.meta),
    ]);

    if (res30.klines.length > 0) {
      state.raw30m = res30.klines;
      state.feedSource = res30.source;
      state.connectionStatus = "LIVE";
    }
    if (res5.klines.length > 0) state.raw5m = res5.klines;
    if (res1.klines.length > 0) state.raw1m = res1.klines;

    if (res1d && res1d.klines.length >= 5) {
      state.dailyAtr = this.computeAtr(res1d.klines, 14);
    }

    if (depth.bids.length > 0 && depth.asks.length > 0) {
      state.bids = depth.bids;
      state.asks = depth.asks;
      this.computeOrderBookWalls(state);
    }

    const latestBar =
      state.raw1m[state.raw1m.length - 1] ||
      state.raw5m[state.raw5m.length - 1] ||
      state.raw30m[state.raw30m.length - 1];

    if (latestBar) {
      state.livePrice = latestBar.close;
      state.spotCalibratedPrice = latestBar.close + state.spotOffset;
    }

    this.recomputeSymbolAnalytics(state);
    this.monitorWaitingZoneSignals(state);
    this.monitorActiveSignals(state);
    this.evaluateEntrySignals(state);
  }

  private connectSymbolStream(symbol: SymbolId): void {
    const state = this.states.get(symbol);
    if (!state) return;

    const existing = this.wsConnections.get(symbol);
    if (existing) {
      try {
        existing.terminate();
      } catch {
        // ignore
      }
    }

    const futSym = state.meta.binanceFuturesSymbol?.toLowerCase();
    const spotSym = state.meta.binanceSpotSymbol?.toLowerCase();

    const wsUrl = futSym
      ? `wss://fstream.binance.com/stream?streams=${futSym}@aggTrade/${futSym}@depth20@500ms`
      : spotSym
        ? `wss://stream.binance.com:9443/stream?streams=${spotSym}@aggTrade/${spotSym}@depth20@1000ms`
        : null;

    if (!wsUrl) return;

    try {
      const ws = new WebSocket(wsUrl);
      this.wsConnections.set(symbol, ws);

      ws.on("open", () => {
        state.connectionStatus = "LIVE";
      });

      ws.on("message", (buf) => {
        try {
          const msg = JSON.parse(buf.toString()) as {
            stream?: string;
            data?: Record<string, unknown>;
          };
          if (!msg.stream || !msg.data) return;

          if (msg.stream.endsWith("@aggTrade")) {
            const price = Number(msg.data.p);
            const qty = Number(msg.data.q);
            const ts = Number(msg.data.T) || Date.now();
            const isBuyerMaker = Boolean(msg.data.m);
            if (!Number.isFinite(price) || !Number.isFinite(qty) || qty <= 0) {
              return;
            }
            this.ingestLiveTrade(state, price, qty, isBuyerMaker, ts);
          } else if (msg.stream.includes("@depth")) {
            const rawBids = (msg.data.b || msg.data.bids) as
              | [string, string][]
              | undefined;
            const rawAsks = (msg.data.a || msg.data.asks) as
              | [string, string][]
              | undefined;
            if (Array.isArray(rawBids) && Array.isArray(rawAsks)) {
              state.bids = rawBids.map(([p, q]) => ({
                price: Number(p),
                size: Number(q),
              }));
              state.asks = rawAsks.map(([p, q]) => ({
                price: Number(p),
                size: Number(q),
              }));
              this.computeOrderBookWalls(state);
            }
          }
        } catch {
          // ignore malformed frames
        }
      });

      ws.on("error", () => {
        // Fallback polling keeps working seamlessly
      });

      ws.on("close", () => {
        setTimeout(() => {
          if (this.started) this.connectSymbolStream(symbol);
        }, 10_000);
      });
    } catch {
      // Polling fallback active
    }
  }

  private ingestLiveTrade(
    state: InternalSymbolState,
    price: number,
    qty: number,
    isBuyerMaker: boolean,
    ts: number
  ): void {
    state.livePrice = price;
    state.spotCalibratedPrice = price + state.spotOffset;
    state.connectionStatus = "LIVE";

    const bucketPrice = roundToTick(price, state.meta.tickSize);
    const applyToTf = (
      rawList: RawKline[],
      bucketMap: Map<number, Map<number, { bid: number; ask: number }>>,
      tfMs: number
    ) => {
      const barTs = Math.floor(ts / tfMs) * tfMs;
      let last = rawList[rawList.length - 1];
      if (!last || last.ts < barTs) {
        const openP = last ? last.close : price;
        last = {
          ts: barTs,
          open: openP,
          high: Math.max(openP, price),
          low: Math.min(openP, price),
          close: price,
          volume: 0,
          takerBuyVolume: 0,
        };
        rawList.push(last);
        if (rawList.length > 95) rawList.shift();
      }
      last.high = Math.max(last.high, price);
      last.low = Math.min(last.low, price);
      last.close = price;
      last.volume += qty;
      if (!isBuyerMaker) last.takerBuyVolume += qty;

      let levels = bucketMap.get(barTs);
      if (!levels) {
        levels = new Map();
        bucketMap.set(barTs, levels);
        if (bucketMap.size > 20) {
          const oldestKey = bucketMap.keys().next().value;
          if (oldestKey !== undefined) bucketMap.delete(oldestKey);
        }
      }
      const cell = levels.get(bucketPrice) || { bid: 0, ask: 0 };
      if (isBuyerMaker) {
        cell.bid += qty; // Seller hit Bid aggressively
      } else {
        cell.ask += qty; // Buyer lifted Ask aggressively
      }
      levels.set(bucketPrice, cell);
    };

    applyToTf(state.raw30m, state.liveBuckets30m, 30 * 60_000);
    applyToTf(state.raw5m, state.liveBuckets5m, 5 * 60_000);
    applyToTf(state.raw1m, state.liveBuckets1m, 60_000);

    // Throttle heavy recomputation to once per 1.5s per symbol
    const now = Date.now();
    if (now - state.lastAnalyzedAt >= 1500) {
      state.lastAnalyzedAt = now;
      this.recomputeSymbolAnalytics(state);
      this.monitorWaitingZoneSignals(state);
      this.monitorActiveSignals(state);
      this.evaluateEntrySignals(state);
    } else {
      this.monitorWaitingZoneSignals(state);
      this.monitorActiveSignals(state);
    }
  }

  private computeAtr(klines: RawKline[], period: number): number {
    if (klines.length < 2) return 0;
    const trs: number[] = [];
    for (let i = 1; i < klines.length; i++) {
      const cur = klines[i];
      const prevClose = klines[i - 1].close;
      const tr = Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prevClose),
        Math.abs(cur.low - prevClose)
      );
      trs.push(tr);
    }
    const slice = trs.slice(-period);
    return slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
  }

  private computeOrderBookWalls(state: InternalSymbolState): void {
    const { bids, asks } = state;
    if (!bids.length || !asks.length) return;

    const totalBid = bids.reduce((s, b) => s + b.size, 0);
    const totalAsk = asks.reduce((s, a) => s + a.size, 0);
    const sum = totalBid + totalAsk;
    state.bidAskImbalancePct = sum > 0 ? Math.round((totalBid / sum) * 100) : 50;

    const avgBid = totalBid / bids.length;
    const avgAsk = totalAsk / asks.length;

    let topBid: OrderBookWall | null = null;
    for (const b of bids) {
      const ratio = avgBid > 0 ? b.size / avgBid : 0;
      if (ratio >= 2.2 && (!topBid || b.size > topBid.size)) {
        topBid = { price: b.price, size: b.size, ratioToAvg: ratio };
      }
    }

    let topAsk: OrderBookWall | null = null;
    for (const a of asks) {
      const ratio = avgAsk > 0 ? a.size / avgAsk : 0;
      if (ratio >= 2.2 && (!topAsk || a.size > topAsk.size)) {
        topAsk = { price: a.price, size: a.size, ratioToAvg: ratio };
      }
    }

    state.bestBidWall = topBid;
    state.bestAskWall = topAsk;
  }

  private buildFootprints(
    klines: RawKline[],
    liveBuckets: Map<number, Map<number, { bid: number; ask: number }>>,
    tickSize: number,
    imbalanceRatio: number,
    stackedCount: number,
    tradesThreshold: number
  ): FootprintBar[] {
    if (klines.length === 0) return [];

    let cumDelta = 0;
    const rawBars: FootprintBar[] = [];

    for (const k of klines) {
      const askTotal = k.takerBuyVolume;
      const bidTotal = Math.max(0, k.volume - askTotal);
      const delta = askTotal - bidTotal;
      cumDelta += delta;

      // Choose dynamic visual tick step if candle span covers too many tiny ticks
      const rawSteps = Math.max(1, Math.round((k.high - k.low) / tickSize));
      const stepMultiplier = rawSteps > 22 ? Math.ceil(rawSteps / 18) : 1;
      const step = tickSize * stepMultiplier;

      const lowTick = roundToTick(k.low, step);
      const highTick = roundToTick(k.high, step);
      const levels: number[] = [];
      for (let p = lowTick; p <= highTick + step * 0.25; p += step) {
        levels.push(roundToTick(p, step));
      }
      if (levels.length === 0) levels.push(roundToTick(k.close, step));

      const bodyLow = Math.min(k.open, k.close);
      const bodyHigh = Math.max(k.open, k.close);
      const liveMap = liveBuckets.get(k.ts);

      // Compute distribution weights across levels (higher volume in body & rejection zones)
      const weights = levels.map((lvl) => {
        const inBody = lvl >= bodyLow - step * 0.5 && lvl <= bodyHigh + step * 0.5;
        const distToClose = Math.abs(lvl - k.close) / Math.max(k.high - k.low, step);
        const baseW = inBody ? 1.85 : 0.72;
        return baseW * (1.25 - distToClose * 0.55);
      });
      const weightSum = weights.reduce((a, b) => a + b, 0) || 1;

      const cells: FootprintCell[] = levels.map((lvl, idx) => {
        // Check if we have real WS aggTrade buckets near this price
        let liveBid = 0;
        let liveAsk = 0;
        if (liveMap) {
          for (const [bp, val] of liveMap.entries()) {
            if (Math.abs(bp - lvl) <= step * 0.55) {
              liveBid += val.bid;
              liveAsk += val.ask;
            }
          }
        }

        const w = weights[idx] / weightSum;
        const isBull = k.close >= k.open;
        const posFrac = levels.length > 1 ? idx / (levels.length - 1) : 0.5;

        // Realistic order flow skew along the bar:
        // Upper levels carry stronger aggressive Ask / Limit Sell absorption, lower levels stronger Bid
        const askSkew = clamp(0.85 + posFrac * 0.35 + (isBull ? 0.1 : -0.05), 0.4, 1.6);
        const bidSkew = clamp(1.2 - posFrac * 0.35 + (isBull ? -0.05 : 0.1), 0.4, 1.6);

        let ask = askTotal * w * askSkew;
        let bid = bidTotal * w * bidSkew;

        if (liveBid + liveAsk > 0) {
          bid = Math.max(bid * 0.35, liveBid);
          ask = Math.max(ask * 0.35, liveAsk);
        }

        // Preserve clean auction boundary behavior on extreme prints when strong directional close
        if (idx === levels.length - 1 && isBull && k.high - k.close < step * 0.4) {
          bid = 0;
        }
        if (idx === 0 && !isBull && k.close - k.low < step * 0.4) {
          ask = 0;
        }

        const bRounded = Math.round(bid * 10) / 10;
        const aRounded = Math.round(ask * 10) / 10;
        return {
          price: lvl,
          bid: bRounded,
          ask: aRounded,
          total: Math.round((bRounded + aRounded) * 10) / 10,
          buyImbalance: false,
          sellImbalance: false,
          isHvn: false,
          isMultipleHvn: false,
          isCluster: false,
          isFilteredTrade: false,
        };
      });

      // Compute HVN & Clusters
      let hvnPrice = cells[0].price;
      let hvnVolume = 0;
      let totalCellVol = 0;
      for (const c of cells) {
        totalCellVol += c.total;
        if (c.total > hvnVolume) {
          hvnVolume = c.total;
          hvnPrice = c.price;
        }
      }
      const avgCellVol = totalCellVol / Math.max(1, cells.length);

      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (c.price === hvnPrice && hvnVolume > 0) c.isHvn = true;
        if (c.total >= Math.max(avgCellVol * 1.85, hvnVolume * 0.72) && c.total > 0) {
          c.isCluster = true;
        }
        if (c.total >= tradesThreshold) {
          c.isFilteredTrade = true;
        }

        // Book rule: Diagonal Imbalance >= 300%
        if (i > 0) {
          const lower = cells[i - 1];
          if (lower.bid > 0 && c.ask >= imbalanceRatio * lower.bid) {
            c.buyImbalance = true;
          }
        }
        if (i < cells.length - 1) {
          const upper = cells[i + 1];
          if (upper.ask > 0 && c.bid >= imbalanceRatio * upper.ask) {
            c.sellImbalance = true;
          }
        }
      }

      // Detect Stacked Imbalances (>= stackedCount consecutive cells)
      const stackedBuyLevels: number[] = [];
      const stackedSellLevels: number[] = [];

      let runBuy: number[] = [];
      let runSell: number[] = [];
      for (const c of cells) {
        if (c.buyImbalance) {
          runBuy.push(c.price);
        } else {
          if (runBuy.length >= stackedCount) stackedBuyLevels.push(...runBuy);
          runBuy = [];
        }
        if (c.sellImbalance) {
          runSell.push(c.price);
        } else {
          if (runSell.length >= stackedCount) stackedSellLevels.push(...runSell);
          runSell = [];
        }
      }
      if (runBuy.length >= stackedCount) stackedBuyLevels.push(...runBuy);
      if (runSell.length >= stackedCount) stackedSellLevels.push(...runSell);

      const topCell = cells[cells.length - 1];
      const bottomCell = cells[0];
      const unfinishedHigh = Boolean(topCell && topCell.bid > 0 && topCell.ask > 0);
      const unfinishedLow = Boolean(
        bottomCell && bottomCell.bid > 0 && bottomCell.ask > 0
      );

      rawBars.push({
        ts: k.ts,
        open: k.open,
        high: k.high,
        low: k.low,
        close: k.close,
        volume: Math.round(k.volume * 10) / 10,
        bidVol: Math.round(bidTotal * 10) / 10,
        askVol: Math.round(askTotal * 10) / 10,
        delta: Math.round(delta * 10) / 10,
        cumDelta: Math.round(cumDelta * 10) / 10,
        hvnPrice,
        hvnVolume: Math.round(hvnVolume * 10) / 10,
        stackedBuyLevels,
        stackedSellLevels,
        unfinishedHigh,
        unfinishedLow,
        cells,
      });
    }

    // Mark Multiple HVNs across adjacent bars (<= 1.5 * tickSize alignment)
    for (let i = 1; i < rawBars.length; i++) {
      const prev = rawBars[i - 1];
      const cur = rawBars[i];
      if (Math.abs(prev.hvnPrice - cur.hvnPrice) <= tickSize * 2.5) {
        for (const c of prev.cells) {
          if (c.isHvn) c.isMultipleHvn = true;
        }
        for (const c of cur.cells) {
          if (c.isHvn) c.isMultipleHvn = true;
        }
      }
    }

    return rawBars;
  }

  private computeVolumeProfile(
    bars: FootprintBar[],
    tickSize: number
  ): VolumeProfileData {
    if (bars.length === 0) {
      return { poc: 0, vah: 0, val: 0, shape: "D", buckets: [] };
    }

    let minP = Infinity;
    let maxP = -Infinity;
    for (const b of bars) {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
    }

    const span = Math.max(maxP - minP, tickSize * 4);
    const bucketStep = roundToTick(Math.max(tickSize, span / 34), tickSize) || tickSize;
    const map = new Map<number, { bid: number; ask: number }>();

    for (const b of bars) {
      for (const c of b.cells) {
        const key = roundToTick(c.price, bucketStep);
        const cur = map.get(key) || { bid: 0, ask: 0 };
        cur.bid += c.bid;
        cur.ask += c.ask;
        map.set(key, cur);
      }
    }

    const sortedPrices = [...map.keys()].sort((a, b) => a - b);
    if (sortedPrices.length === 0) {
      return { poc: bars[bars.length - 1].close, vah: maxP, val: minP, shape: "D", buckets: [] };
    }

    const buckets: VolumeProfileBucket[] = sortedPrices.map((p) => {
      const val = map.get(p)!;
      return {
        price: p,
        bid: Math.round(val.bid * 10) / 10,
        ask: Math.round(val.ask * 10) / 10,
        total: Math.round((val.bid + val.ask) * 10) / 10,
        inValueArea: false,
        isPoc: false,
      };
    });

    let pocIdx = 0;
    let totalVol = 0;
    for (let i = 0; i < buckets.length; i++) {
      totalVol += buckets[i].total;
      if (buckets[i].total > buckets[pocIdx].total) pocIdx = i;
    }

    buckets[pocIdx].isPoc = true;
    buckets[pocIdx].inValueArea = true;

    // 70% Value Area calculation per standard Market/Volume Profile
    const targetVa = totalVol * 0.7;
    let acc = buckets[pocIdx].total;
    let up = pocIdx + 1;
    let down = pocIdx - 1;
    while (acc < targetVa && (up < buckets.length || down >= 0)) {
      const upVol = up < buckets.length ? buckets[up].total : -1;
      const downVol = down >= 0 ? buckets[down].total : -1;
      if (upVol >= downVol && up < buckets.length) {
        buckets[up].inValueArea = true;
        acc += upVol;
        up++;
      } else if (down >= 0) {
        buckets[down].inValueArea = true;
        acc += downVol;
        down--;
      } else {
        break;
      }
    }

    const vaBuckets = buckets.filter((b) => b.inValueArea);
    const poc = buckets[pocIdx].price;
    const vah = vaBuckets[vaBuckets.length - 1]?.price ?? poc;
    const val = vaBuckets[0]?.price ?? poc;

    const relPoc = (poc - sortedPrices[0]) / Math.max(1e-8, sortedPrices[sortedPrices.length - 1] - sortedPrices[0]);
    const shape: VolumeProfileData["shape"] =
      relPoc >= 0.65 ? "P" : relPoc <= 0.35 ? "b" : buckets.length <= 12 ? "I" : "D";

    return { poc, vah, val, shape, buckets };
  }

  private detectZonesAndUb(state: InternalSymbolState): void {
    const bars = state.bars30m;
    if (bars.length < 6) return;

    const tick = state.meta.tickSize;
    const zones: OrderFlowZone[] = [];
    const ubLevels: UnfinishedBusinessLevel[] = [];

    // 1. Unfinished Business levels (bar high/low with Bid>0 & Ask>0)
    for (let i = 0; i < bars.length - 1; i++) {
      const b = bars[i];
      if (b.unfinishedHigh) {
        let tested = false;
        for (let j = i + 1; j < bars.length; j++) {
          if (bars[j].high > b.high + tick * 0.5) {
            tested = true;
            break;
          }
        }
        if (!tested) {
          ubLevels.push({
            id: `ub_h_${b.ts}`,
            price: b.high,
            side: "HIGH",
            createdAt: b.ts,
            tested: false,
          });
        }
      }
      if (b.unfinishedLow) {
        let tested = false;
        for (let j = i + 1; j < bars.length; j++) {
          if (bars[j].low < b.low - tick * 0.5) {
            tested = true;
            break;
          }
        }
        if (!tested) {
          ubLevels.push({
            id: `ub_l_${b.ts}`,
            price: b.low,
            side: "LOW",
            createdAt: b.ts,
            tested: false,
          });
        }
      }
    }

    const avgVol =
      bars.reduce((s, b) => s + b.volume, 0) / Math.max(1, bars.length);

    const addZone = (
      setup: SetupType,
      direction: "BUY" | "SELL",
      barIdx: number,
      anchorPrice: number,
      priceLow: number,
      priceHigh: number,
      slBehindPrice: number,
      strengthScore: number,
      reasonAr: string
    ) => {
      // Check book rule: Price must move away >= 2 bars before pullback!
      let movedAway = 0;
      let tested = false;
      for (let j = barIdx + 1; j < bars.length - 1; j++) {
        const bj = bars[j];
        if (direction === "BUY") {
          if (bj.low > priceHigh + tick) {
            movedAway++;
          } else if (movedAway >= 2 && bj.low <= priceHigh) {
            tested = true;
          }
        } else {
          if (bj.high < priceLow - tick) {
            movedAway++;
          } else if (movedAway >= 2 && bj.high >= priceLow) {
            tested = true;
          }
        }
      }

      // Check latest candle touch state too
      const curBar = bars[bars.length - 1];
      if (movedAway < 2) {
        // Also allow if latest bars pushed strongly away from earlier anchor
        const dist =
          direction === "BUY"
            ? curBar.close - priceHigh
            : priceLow - curBar.close;
        if (dist > tick * 2) movedAway = 2;
      }

      // Deduplicate closely overlapping zones of same direction
      const duplicate = zones.find(
        (z) =>
          z.direction === direction &&
          Math.abs(z.anchorPrice - anchorPrice) <= tick * 3
      );
      if (duplicate) {
        if (strengthScore > duplicate.strengthScore) {
          duplicate.setup = setup;
          duplicate.setupLabelAr = SETUP_LABELS_AR[setup];
          duplicate.strengthScore = strengthScore;
          duplicate.reasonAr = reasonAr;
        }
        return;
      }

      const zoneId = `z_${state.meta.symbol}_${setup}_${bars[barIdx].ts}`;
      const alreadyTriggered = this.signals.some(
        (sig) =>
          sig.zoneId === zoneId &&
          sig.status !== "WAITING_ZONE"
      );

      zones.push({
        id: zoneId,
        symbol: state.meta.symbol,
        timeframe: "30m",
        setup,
        setupLabelAr: SETUP_LABELS_AR[setup],
        direction,
        priceHigh: Math.max(priceLow, priceHigh),
        priceLow: Math.min(priceLow, priceHigh),
        anchorPrice,
        slBehindPrice,
        createdAt: bars[barIdx].ts,
        barsMovedAway: movedAway,
        tested: tested || alreadyTriggered,
        strengthScore,
        reasonAr,
      });
    };

    // Scan historical 30m footprints (excluding current unclosed bar)
    for (let i = 2; i < bars.length - 2; i++) {
      const b = bars[i];
      const next = bars[i + 1];
      const barRange = Math.max(b.high - b.low, tick);
      const upperWick = b.high - Math.max(b.open, b.close);
      const lowerWick = Math.min(b.open, b.close) - b.low;

      // Setup #4: Stacked Imbalances (>= 3)
      if (b.stackedBuyLevels.length >= this.settings.stackedCount) {
        const lowL = b.stackedBuyLevels[0];
        const highL = b.stackedBuyLevels[b.stackedBuyLevels.length - 1];
        addZone(
          "STACKED_IMBALANCES",
          "BUY",
          i,
          highL,
          lowL,
          highL,
          Math.min(b.low, lowL) - tick * 2,
          92,
          `${b.stackedBuyLevels.length} اختلالات شراء متكدسة (+300%) دفعت السعر للأعلى`
        );
      }

      if (b.stackedSellLevels.length >= this.settings.stackedCount) {
        const lowL = b.stackedSellLevels[0];
        const highL = b.stackedSellLevels[b.stackedSellLevels.length - 1];
        addZone(
          "STACKED_IMBALANCES",
          "SELL",
          i,
          lowL,
          lowL,
          highL,
          Math.max(b.high, highL) + tick * 2,
          92,
          `${b.stackedSellLevels.length} اختلالات بيع متكدسة (+300%) ضغطت السعر للأسفل`
        );
      }

      // Setup #2: Multiple HVNs (2+ adjacent bars with matching HVN)
      const prev = bars[i - 1];
      if (Math.abs(b.hvnPrice - prev.hvnPrice) <= tick * 2.5) {
        const avgHvn = roundToTick((b.hvnPrice + prev.hvnPrice) / 2, tick);
        const pushedUp = next.close > avgHvn && bars[bars.length - 1].close >= avgHvn;
        const pushedDown = next.close < avgHvn && bars[bars.length - 1].close <= avgHvn;
        if (pushedUp) {
          addZone(
            "MULTIPLE_HVN",
            "BUY",
            i,
            avgHvn,
            avgHvn - tick,
            avgHvn + tick,
            Math.min(b.low, prev.low) - tick * 2,
            90,
            "تطابق نقطتي فوليوم قصوى (Multiple HVNs) تحوّل لدعم مؤسسي"
          );
        } else if (pushedDown) {
          addZone(
            "MULTIPLE_HVN",
            "SELL",
            i,
            avgHvn,
            avgHvn - tick,
            avgHvn + tick,
            Math.max(b.high, prev.high) + tick * 2,
            90,
            "تطابق نقطتي فوليوم قصوى (Multiple HVNs) تحوّل لمقاومة مؤسسية"
          );
        }
      }

      // Setup #1: Volume Clusters (Trend vs Rejection)
      const clusterCells = b.cells.filter((c) => c.isCluster);
      if (clusterCells.length > 0 && b.volume >= avgVol * 1.15) {
        const strongBullPush =
          b.close > b.open && next.close > b.high;
        const strongBearPush =
          b.close < b.open && next.close < b.low;

        if (lowerWick > barRange * 0.42 && b.delta >= 0) {
          const anchor = clusterCells[0].price;
          addZone(
            "VOLUME_CLUSTER_REJECTION",
            "BUY",
            i,
            anchor,
            b.low,
            anchor + tick,
            b.low - tick * 2,
            88,
            "تجمع فوليوم ثقيل داخل ذيل رفض سفلي قوي (Setup #1b)"
          );
        } else if (upperWick > barRange * 0.42 && b.delta <= 0) {
          const anchor = clusterCells[clusterCells.length - 1].price;
          addZone(
            "VOLUME_CLUSTER_REJECTION",
            "SELL",
            i,
            anchor,
            anchor - tick,
            b.high,
            b.high + tick * 2,
            88,
            "تجمع فوليوم ثقيل داخل ذيل رفض علوي قوي (Setup #1b)"
          );
        } else if (strongBullPush) {
          addZone(
            "VOLUME_CLUSTER_TREND",
            "BUY",
            i,
            b.hvnPrice,
            b.hvnPrice - tick,
            b.hvnPrice + tick,
            b.low - tick * 2,
            84,
            "تجمع فوليوم أثناء موجة صعود قوية — منطقة دعم عند إعادة الاختبار"
          );
        } else if (strongBearPush) {
          addZone(
            "VOLUME_CLUSTER_TREND",
            "SELL",
            i,
            b.hvnPrice,
            b.hvnPrice - tick,
            b.hvnPrice + tick,
            b.high + tick * 2,
            84,
            "تجمع فوليوم أثناء موجة هبوط قوية — منطقة مقاومة عند إعادة الاختبار"
          );
        }
      }

      // Setup #3: Trades Filter (Large single print spike)
      const filtered = b.cells.filter(
        (c) => c.total >= this.settings.tradesFilterThreshold
      );
      if (filtered.length > 0 && b.volume >= avgVol * 1.45) {
        const topF = filtered.reduce((acc, c) => (c.total > acc.total ? c : acc));
        if (next.close > b.close) {
          addZone(
            "TRADES_FILTER",
            "BUY",
            i,
            topF.price,
            topF.price - tick,
            topF.price + tick,
            b.low - tick * 2,
            86,
            `دخول صفقات كبيرة (${topF.total}) فوق حد الفلتر مع انطلاقة صاعدة`
          );
        } else if (next.close < b.close) {
          addZone(
            "TRADES_FILTER",
            "SELL",
            i,
            topF.price,
            topF.price - tick,
            topF.price + tick,
            b.high + tick * 2,
            86,
            `دخول صفقات بيع كبيرة (${topF.total}) فوق حد الفلتر مع هبوط لاحق`
          );
        }
      }
    }

    // Volume Profile POC / Value Area setup
    const vp = state.volumeProfile;
    const curPrice = state.livePrice;
    if (vp.poc > 0 && curPrice > 0) {
      if (curPrice > vp.vah) {
        addZone(
          vp.shape === "b" ? "VP_REJECTION" : "VP_ACCUMULATION",
          "BUY",
          bars.length - 4,
          vp.poc,
          vp.poc - tick * 2,
          vp.poc + tick * 2,
          vp.val - tick * 2,
          89,
          `اختراق صاعد فوق VAH مع تمركز نقطة التحكم POC عند ${vp.poc}`
        );
      } else if (curPrice < vp.val) {
        addZone(
          vp.shape === "P" ? "VP_REJECTION" : "VP_ACCUMULATION",
          "SELL",
          bars.length - 4,
          vp.poc,
          vp.poc - tick * 2,
          vp.poc + tick * 2,
          vp.vah + tick * 2,
          89,
          `كسر هابط أسفل VAL مع تمركز نقطة التحكم POC عند ${vp.poc}`
        );
      }
    }

    state.unfinishedBusiness = ubLevels.slice(-10);
    state.zones = zones
      .sort((a, b) => b.strengthScore - a.strengthScore)
      .slice(0, 12);
  }

  private evaluateConfirmations(state: InternalSymbolState): void {
    const now = Date.now();
    const checks: ConfirmationCheck[] = [];
    const bars5m = state.bars5m;
    const bars1m = state.bars1m;
    const last5 = bars5m[bars5m.length - 1];
    const prev5 = bars5m[bars5m.length - 2];

    // #1 Big Limit Orders (Live Orderbook Wall)
    let bigLimitDir: "BUY" | "SELL" | "NEUTRAL" = "NEUTRAL";
    let bigLimitTriggered = false;
    let bigLimitDetail = "لا توجد جدران أوامر معلقة كبيرة حالياً";

    if (
      state.bestBidWall &&
      (!state.bestAskWall ||
        state.bestBidWall.ratioToAvg >= state.bestAskWall.ratioToAvg)
    ) {
      bigLimitDir = "BUY";
      bigLimitTriggered = true;
      bigLimitDetail = `جدار طلبات شراء معلق عند ${state.bestBidWall.price} (${state.bestBidWall.ratioToAvg.toFixed(1)}x)`;
    } else if (state.bestAskWall) {
      bigLimitDir = "SELL";
      bigLimitTriggered = true;
      bigLimitDetail = `جدار طلبات بيع معلق عند ${state.bestAskWall.price} (${state.bestAskWall.ratioToAvg.toFixed(1)}x)`;
    }
    checks.push({
      type: "BIG_LIMIT_ORDERS",
      labelAr: "1. أوامر حدية كبيرة (Big Limit Orders)",
      triggered: bigLimitTriggered,
      direction: bigLimitDir,
      detailAr: bigLimitDetail,
      timestamp: now,
    });

    // #2 Absorption (Heavy Bid & Ask together while candle stalls)
    let absTriggered = false;
    let absDir: "BUY" | "SELL" | "NEUTRAL" = "NEUTRAL";
    let absDetail = "لم يُرصد امتصاص ثنائي كثيف على 5m";
    if (last5 && bars5m.length >= 10) {
      const avg5 =
        bars5m.slice(-15).reduce((s, b) => s + b.volume, 0) /
        Math.min(15, bars5m.length);
      const balance =
        Math.min(last5.bidVol, last5.askVol) /
        Math.max(1e-6, Math.max(last5.bidVol, last5.askVol));
      const range = Math.max(last5.high - last5.low, state.meta.tickSize);
      const lowerWick = Math.min(last5.open, last5.close) - last5.low;
      const upperWick = last5.high - Math.max(last5.open, last5.close);

      if (last5.volume >= avg5 * 1.2 && balance >= 0.52) {
        if (lowerWick >= range * 0.35) {
          absTriggered = true;
          absDir = "BUY";
          absDetail = "امتصاص البائعين عند القاع مع ذيل رفض سفلي (5m)";
        } else if (upperWick >= range * 0.35) {
          absTriggered = true;
          absDir = "SELL";
          absDetail = "امتصاص المشترين عند القمة مع ذيل رفض علوي (5m)";
        }
      }
    }
    checks.push({
      type: "ABSORPTION",
      labelAr: "2. الامتصاص السعري (Absorption)",
      triggered: absTriggered,
      direction: absDir,
      detailAr: absDetail,
      timestamp: now,
    });

    // #3 Aggressive Orders & Delta Flip on 5m
    let aggTriggered = false;
    let aggDir: "BUY" | "SELL" | "NEUTRAL" = "NEUTRAL";
    let aggDetail = "بانتظار انقلاب دلتا عدواني على 5m";
    if (last5 && prev5) {
      const hasBuyImb = last5.cells.some((c) => c.buyImbalance);
      const hasSellImb = last5.cells.some((c) => c.sellImbalance);
      if (last5.delta > 0 && (prev5.delta <= 0 || hasBuyImb)) {
        aggTriggered = true;
        aggDir = "BUY";
        aggDetail = `انقلاب دلتا شرائي (+${last5.delta}) مع أوامر سوق عدوانية`;
      } else if (last5.delta < 0 && (prev5.delta >= 0 || hasSellImb)) {
        aggTriggered = true;
        aggDir = "SELL";
        aggDetail = `انقلاب دلتا بيعي (${last5.delta}) مع ضغط بيعي عدواني`;
      }
    }
    checks.push({
      type: "AGGRESSIVE_DELTA_FLIP",
      labelAr: "3. أوامر السوق العدوانية والدلتا (Aggressive Orders)",
      triggered: aggTriggered,
      direction: aggDir,
      detailAr: aggDetail,
      timestamp: now,
    });

    // #4 1m Cumulative Delta Divergence
    let divTriggered = false;
    let divDir: "BUY" | "SELL" | "NEUTRAL" = "NEUTRAL";
    let divDetail = "لا يوجد دايفرجنس دلتا تراكمي على فريم 1m";
    if (bars1m.length >= 20) {
      const earlier = bars1m.slice(-20, -6);
      const recent = bars1m.slice(-6);

      const earlyLowBar = earlier.reduce((a, b) => (b.low < a.low ? b : a));
      const recentLowBar = recent.reduce((a, b) => (b.low < a.low ? b : a));
      const earlyHighBar = earlier.reduce((a, b) => (b.high > a.high ? b : a));
      const recentHighBar = recent.reduce((a, b) => (b.high > a.high ? b : a));

      if (
        recentLowBar.low <= earlyLowBar.low &&
        recentLowBar.cumDelta > earlyLowBar.cumDelta
      ) {
        divTriggered = true;
        divDir = "BUY";
        divDetail = "دايفرجنس إيجابي على 1m: قاع سعري أقل يقابله قاع دلتا أعلى";
      } else if (
        recentHighBar.high >= earlyHighBar.high &&
        recentHighBar.cumDelta < earlyHighBar.cumDelta
      ) {
        divTriggered = true;
        divDir = "SELL";
        divDetail = "دايفرجنس سلبي على 1m: قمة سعرية أعلى يقابلها قمة دلتا أقل";
      }
    }
    checks.push({
      type: "CUM_DELTA_DIVERGENCE",
      labelAr: "4. دايفرجنس الدلتا التراكمية 1m (Cum. Delta Divergence)",
      triggered: divTriggered,
      direction: divDir,
      detailAr: divDetail,
      timestamp: now,
    });

    state.confirmations = checks;
  }

  private recomputeSymbolAnalytics(state: InternalSymbolState): void {
    const ratio = this.settings.imbalancePercent / 100;
    const thresh =
      state.meta.symbol === "XAUUSDT"
        ? this.settings.tradesFilterThreshold
        : state.meta.tradesThreshold;

    state.bars30m = this.buildFootprints(
      state.raw30m,
      state.liveBuckets30m,
      state.meta.tickSize,
      ratio,
      this.settings.stackedCount,
      thresh
    );
    state.bars5m = this.buildFootprints(
      state.raw5m,
      state.liveBuckets5m,
      state.meta.tickSize,
      ratio,
      this.settings.stackedCount,
      thresh * 0.45
    );
    state.bars1m = this.buildFootprints(
      state.raw1m,
      state.liveBuckets1m,
      state.meta.tickSize,
      ratio,
      this.settings.stackedCount,
      thresh * 0.2
    );

    state.volumeProfile = this.computeVolumeProfile(
      state.bars30m,
      state.meta.tickSize
    );
    this.detectZonesAndUb(state);
    this.evaluateConfirmations(state);
  }

  private computeSlAndTp(
    state: InternalSymbolState,
    zone: OrderFlowZone,
    entry: number
  ): {
    stopLoss: number;
    takeProfit: number;
    slAtrPercent: number;
    rrr: number;
    slReasonAr: string;
    tpReasonAr: string;
    ubWarningAr: string | null;
  } {
    const tick = state.meta.tickSize;
    const atr = Math.max(state.dailyAtr, tick * 20);
    const minSlDist = atr * 0.1; // Book rule: 10%-20% of Daily ATR
    const maxSlDist = atr * 0.2;

    const isBuy = zone.direction === "BUY";
    let rawSlDist = Math.abs(entry - zone.slBehindPrice);

    if (this.settings.strictDailyAtrRule) {
      rawSlDist = clamp(rawSlDist, minSlDist, maxSlDist);
    } else {
      rawSlDist = Math.max(rawSlDist, tick * 4);
    }

    let stopLoss = roundToTick(
      isBuy ? entry - rawSlDist : entry + rawSlDist,
      tick
    );

    // Check Unfinished Business near SL & Entry
    let ubWarningAr: string | null = null;
    for (const ub of state.unfinishedBusiness) {
      if (isBuy && ub.side === "LOW" && ub.price < entry && ub.price >= stopLoss - tick * 2) {
        // Place SL safely past UB magnet without shrinking below 10% ATR floor
        const pastUb = roundToTick(ub.price - tick * 2, tick);
        if (entry - pastUb <= atr * 0.22) {
          stopLoss = Math.min(stopLoss, pastUb);
        } else {
          ubWarningAr = `يوجد عمل غير مكتمل (UB) أسفل الدخول عند ${ub.price} — راقب الاختبار`;
        }
      }
      if (!isBuy && ub.side === "HIGH" && ub.price > entry && ub.price <= stopLoss + tick * 2) {
        const pastUb = roundToTick(ub.price + tick * 2, tick);
        if (pastUb - entry <= atr * 0.22) {
          stopLoss = Math.max(stopLoss, pastUb);
        } else {
          ubWarningAr = `يوجد عمل غير مكتمل (UB) أعلى الدخول عند ${ub.price} — راقب الاختبار`;
        }
      }
    }

    const finalSlDist = Math.max(tick * 2, Math.abs(entry - stopLoss));
    const slAtrPercent = (finalSlDist / atr) * 100;

    // Book rule for TP: Slightly BEFORE the next opposing Heavy Volume Zone / HVN / POC
    let tpTarget: number | null = null;
    let tpReasonAr = "";

    const opposingZones = state.zones
      .filter((z) =>
        isBuy
          ? z.direction === "SELL" && z.anchorPrice > entry + finalSlDist * this.settings.minRrr
          : z.direction === "BUY" && z.anchorPrice < entry - finalSlDist * this.settings.minRrr
      )
      .sort((a, b) =>
        isBuy ? a.anchorPrice - b.anchorPrice : b.anchorPrice - a.anchorPrice
      );

    if (opposingZones.length > 0) {
      const nextZ = opposingZones[0];
      tpTarget = roundToTick(
        isBuy ? nextZ.priceLow - tick : nextZ.priceHigh + tick,
        tick
      );
      tpReasonAr = `قبل منطقة الفوليوم المقابلة (${nextZ.setupLabelAr.split("(")[0].trim()})`;
    } else if (
      state.volumeProfile.poc > 0 &&
      ((isBuy &&
        state.volumeProfile.poc > entry + finalSlDist * this.settings.minRrr) ||
        (!isBuy &&
          state.volumeProfile.poc < entry - finalSlDist * this.settings.minRrr))
    ) {
      tpTarget = roundToTick(
        isBuy
          ? state.volumeProfile.poc - tick
          : state.volumeProfile.poc + tick,
        tick
      );
      tpReasonAr = "قبل نقطة التحكم الرئيسية للفوليوم بروفايل (POC)";
    }

    if (tpTarget === null) {
      const rrrMult = Math.max(this.settings.minRrr, 1.5);
      tpTarget = roundToTick(
        isBuy ? entry + finalSlDist * rrrMult : entry - finalSlDist * rrrMult,
        tick
      );
      tpReasonAr = `هدف آمن بنسبة مخاطرة للعائد ${rrrMult.toFixed(1)}R عند عُقدة الفوليوم التالية`;
    }

    const rrr = Math.abs(tpTarget - entry) / finalSlDist;
    const slReasonAr = `خلف منطقة الفوليوم الثقيل داخل عقدة الفوليوم المنخفض (LVN)`;

    return {
      stopLoss,
      takeProfit: tpTarget,
      slAtrPercent,
      rrr,
      slReasonAr,
      tpReasonAr,
      ubWarningAr,
    };
  }

  private evaluateEntrySignals(state: InternalSymbolState, forceManual = false): TradeSignal | null {
    if (!this.settings.botEnabled && !forceManual) {
      return null;
    }
    if (!this.settings.watchedSymbols.includes(state.meta.symbol) && !forceManual) {
      return null;
    }

    const price = state.livePrice;
    if (price <= 0 || state.zones.length === 0) return null;

    const tick = state.meta.tickSize;
    const tolerance = Math.max(tick * 3, state.dailyAtr * 0.035);

    // 1. Check if live price is ALREADY touching an untested valid zone -> DIRECT ENTRY NOW
    const matchingZones = state.zones.filter((z) => {
      if (this.settings.strictFirstTouch && z.tested && !forceManual) return false;
      if (z.barsMovedAway < 1 && !forceManual) return false;
      return price >= z.priceLow - tolerance && price <= z.priceHigh + tolerance;
    });

    const touchedZone = matchingZones[0] || null;
    if (touchedZone) {
      const alignedConfs = state.confirmations.filter(
        (c) => c.triggered && c.direction === touchedZone.direction
      );

      if (this.settings.requireConfirmation && alignedConfs.length === 0 && !forceManual) {
        return null;
      }

      const dedupeKey = `${touchedZone.id}_${touchedZone.direction}_DIRECT`;
      const lastFired = state.lastSignalKeyAt.get(dedupeKey) || 0;
      if (!forceManual && Date.now() - lastFired < 25 * 60_000) {
        return null;
      }

      const alreadyOpen = this.signals.some(
        (s) =>
          s.symbol === state.meta.symbol &&
          s.direction === touchedZone.direction &&
          s.status === "ACTIVE"
      );
      if (alreadyOpen && !forceManual) {
        return null;
      }

      const entryPrice = roundToTick(price, tick);
      const {
        stopLoss,
        takeProfit,
        slAtrPercent,
        rrr,
        slReasonAr,
        tpReasonAr,
        ubWarningAr,
      } = this.computeSlAndTp(state, touchedZone, entryPrice);

      if (rrr < this.settings.minRrr && !forceManual) {
        return null;
      }

      const confidence = clamp(
        Math.round(
          touchedZone.strengthScore * 0.6 +
            alignedConfs.length * 14 +
            (rrr >= 1.5 ? 8 : 2)
        ),
        55,
        98
      );

      const signal: TradeSignal = {
        id: `sig_${state.meta.symbol}_${Date.now()}`,
        symbol: state.meta.symbol,
        direction: touchedZone.direction,
        setup: touchedZone.setup,
        setupLabelAr: touchedZone.setupLabelAr,
        confirmations: alignedConfs.map((c) => c.type),
        confirmationLabelsAr: alignedConfs.map((c) => c.detailAr),
        zoneId: touchedZone.id,
        zoneLow: touchedZone.priceLow,
        zoneHigh: touchedZone.priceHigh,
        entryPrice,
        stopLoss,
        takeProfit,
        rrr,
        dailyAtr: state.dailyAtr,
        slAtrPercent,
        slReasonAr,
        tpReasonAr,
        ubWarningAr,
        confidence,
        status: "ACTIVE",
        directEntryTriggered: true,
        directEntryAt: Date.now(),
        entryReasonAr: "وصل السعر إلى المنطقة — دخول مباشر الآن",
        telegramSent: false,
        createdAt: Date.now(),
      };

      touchedZone.tested = true;
      state.lastSignalKeyAt.set(dedupeKey, Date.now());
      this.signals.unshift(signal);
      if (this.signals.length > 60) this.signals.pop();

      if (this.settings.autoSendTelegram || forceManual) {
        void this.dispatchTelegramDirectEntry(signal);
      }

      return signal;
    }

    // 2. Price has NOT reached a zone yet -> register WAITING_ZONE setup so user gets notified on touch
    const candidateZones = state.zones.filter((z) => {
      if (this.settings.strictFirstTouch && z.tested && !forceManual) return false;
      if (z.barsMovedAway < 1 && !forceManual) return false;
      return true;
    });

    const pendingZone = candidateZones[0] || (forceManual ? state.zones[0] : null);
    if (!pendingZone) return null;

    const alreadyWaiting = this.signals.find(
      (s) =>
        s.symbol === state.meta.symbol &&
        s.direction === pendingZone.direction &&
        s.status === "WAITING_ZONE" &&
        (s.zoneId === pendingZone.id ||
          Math.abs(s.entryPrice - pendingZone.anchorPrice) <= tick * 4)
    );

    if (alreadyWaiting) {
      if (forceManual) {
        void this.dispatchTelegramZoneSetup(alreadyWaiting);
        return alreadyWaiting;
      }
      return null;
    }

    const dedupeWaitKey = `${pendingZone.id}_${pendingZone.direction}_WAIT`;
    const lastWaitFired = state.lastSignalKeyAt.get(dedupeWaitKey) || 0;
    if (!forceManual && Date.now() - lastWaitFired < 25 * 60_000) {
      return null;
    }

    const anchorEntry = roundToTick(pendingZone.anchorPrice, tick);
    const {
      stopLoss,
      takeProfit,
      slAtrPercent,
      rrr,
      slReasonAr,
      tpReasonAr,
      ubWarningAr,
    } = this.computeSlAndTp(state, pendingZone, anchorEntry);

    if (rrr < this.settings.minRrr && !forceManual) {
      return null;
    }

    const alignedConfs = state.confirmations.filter(
      (c) => c.triggered && c.direction === pendingZone.direction
    );

    const confidence = clamp(
      Math.round(
        pendingZone.strengthScore * 0.58 +
          alignedConfs.length * 10 +
          (rrr >= 1.5 ? 6 : 2)
      ),
      55,
      96
    );

    const pendingSignal: TradeSignal = {
      id: `sig_${state.meta.symbol}_${Date.now()}`,
      symbol: state.meta.symbol,
      direction: pendingZone.direction,
      setup: pendingZone.setup,
      setupLabelAr: pendingZone.setupLabelAr,
      confirmations: alignedConfs.map((c) => c.type),
      confirmationLabelsAr: alignedConfs.map((c) => c.detailAr),
      zoneId: pendingZone.id,
      zoneLow: pendingZone.priceLow,
      zoneHigh: pendingZone.priceHigh,
      entryPrice: anchorEntry,
      stopLoss,
      takeProfit,
      rrr,
      dailyAtr: state.dailyAtr,
      slAtrPercent,
      slReasonAr,
      tpReasonAr,
      ubWarningAr,
      confidence,
      status: "WAITING_ZONE",
      directEntryTriggered: false,
      entryReasonAr: "بانتظار وصول السعر للمنطقة لتأكيد الدخول المباشر",
      telegramSent: false,
      createdAt: Date.now(),
    };

    state.lastSignalKeyAt.set(dedupeWaitKey, Date.now());
    this.signals.unshift(pendingSignal);
    if (this.signals.length > 60) this.signals.pop();

    if (this.settings.autoSendTelegram || forceManual) {
      void this.dispatchTelegramZoneSetup(pendingSignal);
    }

    return pendingSignal;
  }

  private monitorWaitingZoneSignals(state: InternalSymbolState): void {
    if (!this.settings.botEnabled) return;
    const price = state.livePrice;
    if (price <= 0) return;

    const tick = state.meta.tickSize;
    const tolerance = Math.max(tick * 3, state.dailyAtr * 0.035);

    for (const sig of this.signals) {
      if (sig.symbol !== state.meta.symbol) continue;
      if (sig.status !== "WAITING_ZONE") continue;

      const reachedZone =
        price >= sig.zoneLow - tolerance && price <= sig.zoneHigh + tolerance;

      if (!reachedZone) continue;

      const matchedZone =
        state.zones.find((z) => z.id === sig.zoneId) ||
        state.zones.find(
          (z) =>
            z.direction === sig.direction &&
            price >= z.priceLow - tolerance &&
            price <= z.priceHigh + tolerance
        );

      const liveEntry = roundToTick(price, tick);
      sig.entryPrice = liveEntry;
      sig.status = "ACTIVE";
      sig.directEntryTriggered = true;
      sig.directEntryAt = Date.now();
      sig.entryReasonAr = "وصل السعر إلى المنطقة — دخول مباشر الآن";

      if (matchedZone) {
        matchedZone.tested = true;
        const recomputed = this.computeSlAndTp(state, matchedZone, liveEntry);
        sig.stopLoss = recomputed.stopLoss;
        sig.takeProfit = recomputed.takeProfit;
        sig.slAtrPercent = recomputed.slAtrPercent;
        sig.rrr = recomputed.rrr;
        sig.slReasonAr = recomputed.slReasonAr;
        sig.tpReasonAr = recomputed.tpReasonAr;
        sig.ubWarningAr = recomputed.ubWarningAr;
      }

      if (this.settings.autoSendTelegram) {
        void this.dispatchTelegramDirectEntry(sig);
      }
    }
  }

  private async dispatchTelegramZoneSetup(signal: TradeSignal): Promise<void> {
    const res = await telegramService.sendZoneSetupAlert(signal);
    signal.telegramSent = res.ok;
    signal.telegramMessageId = res.messageId;
    signal.telegramError = res.error;
  }

  private async dispatchTelegramDirectEntry(signal: TradeSignal): Promise<void> {
    const res = await telegramService.sendDirectEntryAlert(signal);
    signal.telegramSent = res.ok;
    signal.telegramMessageId = res.messageId;
    signal.telegramError = res.error;
  }

  private async dispatchTelegramSignal(signal: TradeSignal): Promise<void> {
    const res = signal.directEntryTriggered
      ? await telegramService.sendDirectEntryAlert(signal)
      : await telegramService.sendSignalAlert(signal);
    signal.telegramSent = res.ok;
    signal.telegramMessageId = res.messageId;
    signal.telegramError = res.error;
  }

  private monitorActiveSignals(state: InternalSymbolState): void {
    const price = state.livePrice;
    if (price <= 0) return;

    for (const sig of this.signals) {
      if (sig.symbol !== state.meta.symbol) continue;
      if (sig.status !== "ACTIVE" && sig.status !== "WARNED") continue;

      const isBuy = sig.direction === "BUY";
      if ((isBuy && price >= sig.takeProfit) || (!isBuy && price <= sig.takeProfit)) {
        sig.status = "TP_HIT";
        sig.closedAt = Date.now();
        sig.exitPrice = roundToTick(price, state.meta.tickSize);
        sig.outcomeReasonAr = `ضربت هدف عند ${sig.exitPrice.toFixed(state.meta.decimals)} (+${sig.rrr.toFixed(2)}R)`;
        if (this.settings.autoSendTelegram || sig.telegramSent) {
          void telegramService.sendOutcomeAlert(sig, "TP_HIT");
        }
        continue;
      }

      if ((isBuy && price <= sig.stopLoss) || (!isBuy && price >= sig.stopLoss)) {
        sig.status = "SL_HIT";
        sig.closedAt = Date.now();
        sig.exitPrice = roundToTick(price, state.meta.tickSize);
        sig.outcomeReasonAr = `ضربت ستوب عند ${sig.exitPrice.toFixed(state.meta.decimals)} (-1.00R)`;
        if (this.settings.autoSendTelegram || sig.telegramSent) {
          void telegramService.sendOutcomeAlert(sig, "SL_HIT");
        }
        continue;
      }

      // Book Trade Management: Warning signal when opposing Delta & Imbalance appear mid-trade
      if (sig.status === "ACTIVE" && Date.now() - sig.createdAt > 120_000) {
        const last5 = state.bars5m[state.bars5m.length - 1];
        if (last5) {
          const opposingStacked = isBuy
            ? last5.stackedSellLevels.length >= 3
            : last5.stackedBuyLevels.length >= 3;
          const strongOpposingDelta = isBuy
            ? last5.delta < -Math.abs(last5.volume * 0.45)
            : last5.delta > Math.abs(last5.volume * 0.45);
          if (opposingStacked && strongOpposingDelta) {
            sig.status = "WARNED";
            sig.warningDetailAr = isBuy
              ? "ظهور اختلالات بيع متكدسة (+300%) ودلتا سلبية معاكسة للصفقة"
              : "ظهور اختلالات شراء متكدسة (+300%) ودلتا إيجابية معاكسة للصفقة";
            if (this.settings.autoSendTelegram) {
              void telegramService.sendOutcomeAlert(
                sig,
                "WARNING",
                sig.warningDetailAr
              );
            }
          }
        }
      }
    }
  }

  public async forceScanAndSignal(
    symbol: SymbolId,
    sendImmediately = false
  ): Promise<TradeSignal | null> {
    const state = this.states.get(symbol);
    if (!state) return null;
    await this.syncSymbol(symbol, false);
    const sig = this.evaluateEntrySignals(state, sendImmediately);
    return sig;
  }

  public async sendExistingSignalToTelegram(signalId: string) {
    const sig = this.signals.find((s) => s.id === signalId);
    if (!sig) return { ok: false, error: "Signal not found" };
    const res = await telegramService.sendSignalAlert(sig);
    sig.telegramSent = res.ok;
    sig.telegramMessageId = res.messageId;
    sig.telegramError = res.error;
    return res;
  }

  public setBotEnabled(enabled: boolean): boolean {
    this.settings.botEnabled = enabled;
    return this.settings.botEnabled;
  }

  public isBotEnabled(): boolean {
    return this.settings.botEnabled;
  }

  public getTelegramPriceReport(): string {
    const lines: string[] = [
      `💰 <b>تقرير الأسعار الحية والمسافة عن المناطق</b>`,
      `حالة البوت: ${this.settings.botEnabled ? "🟢 مفعّل (يعمل)" : "⏸️ متوقف مؤقتاً"}`,
      `━━━━━━━━━━━━━━━━━━`,
    ];

    for (const sym of this.settings.watchedSymbols) {
      const st = this.states.get(sym);
      if (!st) continue;
      const dec = st.meta.decimals;
      const fmt = (n: number) => n.toFixed(dec);
      const priceText = st.livePrice > 0 ? fmt(st.livePrice) : "جاري المزامنة...";

      const tolerance = Math.max(st.meta.tickSize * 3, st.dailyAtr * 0.035);
      const activeZones = st.zones.filter((z) => !z.tested);
      let nearestDesc = "لا توجد مناطق نشطة قريبة";

      if (st.livePrice > 0 && activeZones.length > 0) {
        const sorted = [...activeZones].sort((a, b) => {
          const dA =
            st.livePrice < a.priceLow
              ? a.priceLow - st.livePrice
              : st.livePrice > a.priceHigh
                ? st.livePrice - a.priceHigh
                : 0;
          const dB =
            st.livePrice < b.priceLow
              ? b.priceLow - st.livePrice
              : st.livePrice > b.priceHigh
                ? st.livePrice - b.priceHigh
                : 0;
          return dA - dB;
        });

        const nz = sorted[0];
        const inZone =
          st.livePrice >= nz.priceLow - tolerance &&
          st.livePrice <= nz.priceHigh + tolerance;
        const dist =
          st.livePrice < nz.priceLow
            ? nz.priceLow - st.livePrice
            : st.livePrice > nz.priceHigh
              ? st.livePrice - nz.priceHigh
              : 0;
        const dirText = nz.direction === "BUY" ? "شراء ▲" : "بيع ▼";
        nearestDesc = inZone
          ? `🚨 <b>داخل منطقة ${dirText} الآن (${fmt(nz.anchorPrice)}) — دخول مباشر!</b>`
          : `أقرب منطقة ${dirText}: <code>${fmt(nz.anchorPrice)}</code> (يبعد <code>${fmt(dist)}</code>)`;
      }

      const spotNote =
        sym === "XAUUSDT" && Math.abs(st.spotOffset) > 0.1
          ? ` | Spot: <code>${fmt(st.spotCalibratedPrice)}</code>`
          : "";

      lines.push(`<b>${sym}</b>: <code>${priceText}</code>${spotNote}`);
      lines.push(`  ↳ ${nearestDesc}`);
    }

    const openWaiting = this.signals.filter(
      (s) => s.status === "WAITING_ZONE" || s.status === "ACTIVE"
    );
    if (openWaiting.length > 0) {
      lines.push(`━━━━━━━━━━━━━━━━━━`);
      lines.push(`📌 <b>الصفقات المتابعة حالياً (${openWaiting.length}):</b>`);
      for (const sig of openWaiting.slice(0, 4)) {
        const st = this.states.get(sig.symbol);
        const dec = st?.meta.decimals ?? 2;
        const label = sig.status === "ACTIVE" ? "🚨 دخول مباشر" : "⏳ انتظار المنطقة";
        lines.push(
          `• ${sig.symbol} (${sig.direction === "BUY" ? "شراء" : "بيع"}) — ${label} عند <code>${sig.entryPrice.toFixed(dec)}</code>`
        );
      }
    }

    return lines.join("\n");
  }

  public getTelegramStatusReport(): string {
    const waitingCount = this.signals.filter((s) => s.status === "WAITING_ZONE").length;
    const activeCount = this.signals.filter((s) => s.status === "ACTIVE").length;
    const totalZones = this.settings.watchedSymbols.reduce((acc, sym) => {
      const st = this.states.get(sym);
      return acc + (st ? st.zones.filter((z) => !z.tested).length : 0);
    }, 0);

    return [
      `📊 <b>حالة بوت AtlasGold Order Flow</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `⚙️ التشغيل التلقائي: ${this.settings.botEnabled ? "🟢 <b>مفعّل</b>" : "⏸️ <b>متوقف مؤقتاً</b>"}`,
      `🔔 إشعارات تيليجرام التلقائية: ${this.settings.autoSendTelegram ? "مفعّلة" : "متوقفة"}`,
      `📍 مناطق غير مختبرة: <code>${totalZones}</code>`,
      `⏳ صفقات بانتظار المنطقة: <code>${waitingCount}</code>`,
      `🚨 صفقات دخول مباشر نشطة: <code>${activeCount}</code>`,
      `👁️ الأزواج المراقبة: <code>${this.settings.watchedSymbols.join(", ")}</code>`,
    ].join("\n");
  }

  public async scanAllWatchedSymbols(): Promise<TradeSignal[]> {
    const results: TradeSignal[] = [];
    for (const sym of this.settings.watchedSymbols) {
      const sig = await this.forceScanAndSignal(sym, true);
      if (sig) results.push(sig);
    }
    return results;
  }

  public updateSettings(patch: Partial<EngineSettings>): EngineSettings {
    if (typeof patch.botEnabled === "boolean") {
      this.settings.botEnabled = patch.botEnabled;
    }
    if (typeof patch.autoSendTelegram === "boolean") {
      this.settings.autoSendTelegram = patch.autoSendTelegram;
    }
    if (typeof patch.minRrr === "number" && patch.minRrr >= 0.5 && patch.minRrr <= 5) {
      this.settings.minRrr = patch.minRrr;
    }
    if (
      typeof patch.imbalancePercent === "number" &&
      patch.imbalancePercent >= 150 &&
      patch.imbalancePercent <= 600
    ) {
      this.settings.imbalancePercent = patch.imbalancePercent;
    }
    if (
      typeof patch.stackedCount === "number" &&
      patch.stackedCount >= 2 &&
      patch.stackedCount <= 6
    ) {
      this.settings.stackedCount = Math.round(patch.stackedCount);
    }
    if (
      typeof patch.tradesFilterThreshold === "number" &&
      patch.tradesFilterThreshold >= 1 &&
      patch.tradesFilterThreshold <= 50000
    ) {
      this.settings.tradesFilterThreshold = patch.tradesFilterThreshold;
    }
    if (typeof patch.requireConfirmation === "boolean") {
      this.settings.requireConfirmation = patch.requireConfirmation;
    }
    if (typeof patch.strictFirstTouch === "boolean") {
      this.settings.strictFirstTouch = patch.strictFirstTouch;
    }
    if (typeof patch.strictDailyAtrRule === "boolean") {
      this.settings.strictDailyAtrRule = patch.strictDailyAtrRule;
    }
    if (Array.isArray(patch.watchedSymbols)) {
      const valid = patch.watchedSymbols.filter((s): s is SymbolId =>
        ALL_SYMBOLS.includes(s)
      );
      if (valid.length > 0) this.settings.watchedSymbols = valid;
    }

    for (const state of this.states.values()) {
      this.recomputeSymbolAnalytics(state);
    }
    return { ...this.settings };
  }

  public getApiState(symbol: SymbolId = "XAUUSDT"): ApiStateResponse {
    const activeSym = ALL_SYMBOLS.includes(symbol) ? symbol : "XAUUSDT";
    const s = this.states.get(activeSym)!;

    const snapshot: SymbolStateSnapshot = {
      symbol: s.meta.symbol,
      displayNameAr: s.meta.displayNameAr,
      livePrice: s.livePrice,
      spotCalibratedPrice: s.spotCalibratedPrice,
      spotOffset: s.spotOffset,
      dailyAtr: s.dailyAtr,
      tickSize: s.meta.tickSize,
      decimals: s.meta.decimals,
      connectionStatus: s.connectionStatus,
      feedSource: s.feedSource,
      bars30m: s.bars30m.slice(-26),
      bars5m: s.bars5m.slice(-24),
      bars1m: s.bars1m.slice(-45),
      volumeProfile: s.volumeProfile,
      zones: s.zones,
      unfinishedBusiness: s.unfinishedBusiness,
      confirmations: s.confirmations,
      bestBidWall: s.bestBidWall,
      bestAskWall: s.bestAskWall,
      bidAskImbalancePct: s.bidAskImbalancePct,
    };

    const allSummaries = ALL_SYMBOLS.map((sym) => {
      const st = this.states.get(sym)!;
      return {
        symbol: st.meta.symbol,
        displayNameAr: st.meta.displayNameAr,
        livePrice: st.livePrice,
        spotCalibratedPrice: st.spotCalibratedPrice,
        zonesCount: st.zones.filter((z) => !z.tested).length,
        activeSignalsCount: this.signals.filter(
          (sig) => sig.symbol === sym && sig.status === "ACTIVE"
        ).length,
        connectionStatus: st.connectionStatus,
      };
    });

    return {
      activeSymbol: activeSym,
      snapshot,
      allSummaries,
      signals: this.signals.slice(0, 35),
      telegram: telegramService.getStatus(),
      settings: { ...this.settings },
      serverTime: Date.now(),
    };
  }
}

export const orderFlowEngine = new OrderFlowEngine();
