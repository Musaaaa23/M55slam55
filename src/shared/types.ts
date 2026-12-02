export type SymbolId =
  | "XAUUSDT"
  | "PAXGUSDT"
  | "XAGUSDT"
  | "BTCUSDT"
  | "ETHUSDT"
  | "EURUSDT";

export type TimeframeId = "1m" | "5m" | "15m" | "30m";

export type SetupType =
  | "VOLUME_CLUSTER_TREND"
  | "VOLUME_CLUSTER_REJECTION"
  | "MULTIPLE_HVN"
  | "TRADES_FILTER"
  | "STACKED_IMBALANCES"
  | "VP_ACCUMULATION"
  | "VP_TREND"
  | "VP_REJECTION";

export type ConfirmationType =
  | "BIG_LIMIT_ORDERS"
  | "ABSORPTION"
  | "AGGRESSIVE_DELTA_FLIP"
  | "CUM_DELTA_DIVERGENCE";

export interface FootprintCell {
  price: number;
  bid: number;
  ask: number;
  total: number;
  buyImbalance: boolean; // Ask(p) >= 3 * Bid(p - tick)
  sellImbalance: boolean; // Bid(p) >= 3 * Ask(p + tick)
  isHvn: boolean;
  isMultipleHvn: boolean;
  isCluster: boolean;
  isFilteredTrade: boolean;
}

export interface FootprintBar {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  bidVol: number;
  askVol: number;
  delta: number;
  cumDelta: number;
  hvnPrice: number;
  hvnVolume: number;
  stackedBuyLevels: number[];
  stackedSellLevels: number[];
  unfinishedHigh: boolean;
  unfinishedLow: boolean;
  cells: FootprintCell[];
}

export interface VolumeProfileBucket {
  price: number;
  bid: number;
  ask: number;
  total: number;
  inValueArea: boolean;
  isPoc: boolean;
}

export interface VolumeProfileData {
  poc: number;
  vah: number;
  val: number;
  shape: "D" | "P" | "b" | "I";
  buckets: VolumeProfileBucket[];
}

export interface OrderFlowZone {
  id: string;
  symbol: SymbolId;
  timeframe: TimeframeId;
  setup: SetupType;
  setupLabelAr: string;
  direction: "BUY" | "SELL"; // BUY = Support, SELL = Resistance
  priceHigh: number;
  priceLow: number;
  anchorPrice: number; // Exact entry level (HVN / cluster start / stacked level)
  slBehindPrice: number; // LVN / behind heavy volume area
  createdAt: number;
  barsMovedAway: number; // Book rule: >= 1-2 full footprints away before pullback
  tested: boolean; // Book rule: Trade only First Touch!
  strengthScore: number;
  reasonAr: string;
}

export interface UnfinishedBusinessLevel {
  id: string;
  price: number;
  side: "HIGH" | "LOW";
  createdAt: number;
  tested: boolean;
}

export interface ConfirmationCheck {
  type: ConfirmationType;
  labelAr: string;
  triggered: boolean;
  direction: "BUY" | "SELL" | "NEUTRAL";
  detailAr: string;
  timestamp: number;
}

export interface TradeSignal {
  id: string;
  symbol: SymbolId;
  direction: "BUY" | "SELL";
  setup: SetupType;
  setupLabelAr: string;
  confirmations: ConfirmationType[];
  confirmationLabelsAr: string[];
  zoneId?: string;
  zoneLow: number;
  zoneHigh: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  rrr: number;
  dailyAtr: number;
  slAtrPercent: number; // Book rule: 10% - 20% of Daily ATR
  slReasonAr: string;
  tpReasonAr: string;
  ubWarningAr: string | null;
  confidence: number;
  status: "WAITING_ZONE" | "ACTIVE" | "TP_HIT" | "SL_HIT" | "WARNED";
  directEntryTriggered: boolean;
  directEntryAt?: number;
  entryReasonAr?: string;
  exitPrice?: number;
  outcomeReasonAr?: string;
  warningDetailAr?: string;
  telegramSent: boolean;
  telegramMessageId?: number;
  telegramError?: string;
  createdAt: number;
  closedAt?: number;
}

export interface TelegramLogEntry {
  id: string;
  signalId?: string;
  type: "SIGNAL" | "DIRECT_ENTRY" | "TP_HIT" | "SL_HIT" | "WARNING" | "TEST" | "COMMAND";
  chatId: string;
  ok: boolean;
  messagePreview: string;
  error?: string;
  timestamp: number;
}

export interface OrderBookWall {
  price: number;
  size: number;
  ratioToAvg: number;
}

export interface EngineSettings {
  botEnabled: boolean;
  autoSendTelegram: boolean;
  minRrr: number;
  imbalancePercent: number; // Default 300% per book
  stackedCount: number; // Default 3 per book
  tradesFilterThreshold: number;
  requireConfirmation: boolean;
  strictFirstTouch: boolean;
  strictDailyAtrRule: boolean; // 10%-20% ATR guideline
  watchedSymbols: SymbolId[];
}

export interface SymbolStateSnapshot {
  symbol: SymbolId;
  displayNameAr: string;
  livePrice: number;
  spotCalibratedPrice: number;
  spotOffset: number;
  dailyAtr: number;
  tickSize: number;
  decimals: number;
  connectionStatus: "LIVE" | "CONNECTING" | "SYNCING";
  feedSource: string;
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
}

export interface ApiStateResponse {
  activeSymbol: SymbolId;
  snapshot: SymbolStateSnapshot;
  allSummaries: Array<{
    symbol: SymbolId;
    displayNameAr: string;
    livePrice: number;
    spotCalibratedPrice: number;
    zonesCount: number;
    activeSignalsCount: number;
    connectionStatus: "LIVE" | "CONNECTING" | "SYNCING";
  }>;
  signals: TradeSignal[];
  telegram: {
    configured: boolean;
    botUsername: string;
    chatId: string;
    logs: TelegramLogEntry[];
  };
  settings: EngineSettings;
  serverTime: number;
}
