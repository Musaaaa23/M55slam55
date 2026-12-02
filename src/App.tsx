import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Power, Radar, RefreshCw } from "lucide-react";
import { FootprintChart } from "./components/FootprintChart";
import { SignalFeed } from "./components/SignalFeed";
import { StrategyGuideModal } from "./components/StrategyGuideModal";
import { ZonesPanel } from "./components/ZonesPanel";
import type {
  ApiStateResponse,
  EngineSettings,
  SymbolId,
  TimeframeId,
} from "./shared/types";

export const App: React.FC = () => {
  const [selectedSymbol, setSelectedSymbol] = useState<SymbolId>("XAUUSDT");
  const [timeframe, setTimeframe] = useState<TimeframeId>("30m");
  const [state, setState] = useState<ApiStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dismissedDirectId, setDismissedDirectId] = useState<string | null>(null);
  const [dismissedOutcomeId, setDismissedOutcomeId] = useState<string | null>(null);
  const lastSoundSigRef = React.useRef<string | null>(null);
  const lastOutcomeSoundRef = React.useRef<string | null>(null);

  const playEntryAlertTone = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.11);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {
      // Ignore autoplay restrictions before user gesture
    }
  }, []);

  const fetchState = useCallback(async (sym: SymbolId) => {
    try {
      const res = await fetch(`/api/state?symbol=${encodeURIComponent(sym)}`);
      if (!res.ok) return;
      const data = (await res.json()) as ApiStateResponse;
      setState(data);
    } catch {
      // Keep previous state during brief reconnects
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchState(selectedSymbol);
    const id = setInterval(() => {
      void fetchState(selectedSymbol);
    }, 2500);
    return () => clearInterval(id);
  }, [selectedSymbol, fetchState]);

  useEffect(() => {
    if (!state) return;
    const latestDirect = state.signals.find(
      (s) => s.status === "ACTIVE" && s.directEntryTriggered
    );
    if (latestDirect && latestDirect.id !== lastSoundSigRef.current) {
      lastSoundSigRef.current = latestDirect.id;
      playEntryAlertTone();
    }

    const latestOutcome = state.signals.find(
      (s) => s.status === "TP_HIT" || s.status === "SL_HIT"
    );
    if (latestOutcome) {
      const outcomeKey = `${latestOutcome.id}_${latestOutcome.status}`;
      if (outcomeKey !== lastOutcomeSoundRef.current) {
        lastOutcomeSoundRef.current = outcomeKey;
        playEntryAlertTone();
      }
    }
  }, [state, playEntryAlertTone]);

  const handleScanNow = async (forceDispatch: boolean) => {
    setScanning(true);
    setNotice(null);
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: selectedSymbol, forceDispatch }),
      });
      const data = (await res.json()) as {
        signal?: {
          direction: string;
          entryPrice: number;
          status?: string;
          directEntryTriggered?: boolean;
          zoneLow?: number;
          zoneHigh?: number;
        } | null;
        state?: ApiStateResponse;
      };
      if (data.state) setState(data.state);
      if (data.signal) {
        const dirText = data.signal.direction === "BUY" ? "شراء" : "بيع";
        if (data.signal.directEntryTriggered || data.signal.status === "ACTIVE") {
          setNotice(
            `دخول مباشر الآن (${dirText})! السعر وصل للمنطقة وتم الدخول عند ${data.signal.entryPrice}`
          );
        } else {
          setNotice(
            `تم تجهيز صفقة ${dirText} عند المنطقة (${data.signal.zoneLow ?? data.signal.entryPrice} – ${data.signal.zoneHigh ?? data.signal.entryPrice}) — سيصلك تنبيه دخول مباشر فور وصول السعر`
          );
        }
      } else {
        setNotice("لا توجد منطقة غير مختبرة متطابقة الآن — المراقبة التلقائية مستمرة");
      }
    } finally {
      setScanning(false);
    }
  };

  const handleTestTelegram = async () => {
    const res = await fetch("/api/telegram/test", { method: "POST" });
    const data = (await res.json()) as { ok: boolean; error?: string };
    setNotice(
      data.ok
        ? "تم إرسال رسالة الاختبار بنجاح إلى البوت @AtlasGold_Trade_bot"
        : `تعذر الإرسال: ${data.error || "تحقق من TELEGRAM_BOT_TOKEN"}`
    );
    await fetchState(selectedSymbol);
  };

  const handleSendSignal = async (signalId: string) => {
    const res = await fetch("/api/telegram/send-signal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signalId }),
    });
    const data = (await res.json()) as { ok: boolean; error?: string };
    setNotice(
      data.ok
        ? "تم إرسال الإشارة إلى تيليجرام بنجاح"
        : `تعذر الإرسال: ${data.error || "خطأ غير معروف"}`
    );
    await fetchState(selectedSymbol);
  };

  const handleUpdateSettings = async (patch: Partial<EngineSettings>) => {
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    await fetchState(selectedSymbol);
  };

  const decimalsBySymbol = useMemo(() => {
    const map: Record<string, number> = {
      XAUUSDT: 2,
      PAXGUSDT: 2,
      XAGUSDT: 3,
      BTCUSDT: 2,
      ETHUSDT: 2,
      EURUSDT: 4,
    };
    return map;
  }, []);

  if (loading || !state) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <RefreshCw className="w-6 h-6 text-amber-400 animate-spin mx-auto" />
          <div className="text-sm font-medium">
            جاري الاتصال بتدفق الطلبات المباشر وتحليل البروفايل...
          </div>
        </div>
      </div>
    );
  }

  const snap = state.snapshot;
  const activeSignalForSymbol =
    state.signals.find(
      (s) => s.symbol === snap.symbol && (s.status === "ACTIVE" || s.status === "WARNED")
    ) ||
    state.signals.find(
      (s) => s.symbol === snap.symbol && s.status === "WAITING_ZONE"
    ) ||
    null;
  const latestBar30 = snap.bars30m[snap.bars30m.length - 1];
  const fmt = (p: number) => p.toFixed(snap.decimals);

  const latestDirectSignal =
    state.signals.find(
      (s) =>
        s.status === "ACTIVE" &&
        s.directEntryTriggered &&
        s.id !== dismissedDirectId
    ) || null;

  const latestOutcomeSignal =
    state.signals.find(
      (s) =>
        (s.status === "TP_HIT" || s.status === "SL_HIT") &&
        s.closedAt &&
        Date.now() - s.closedAt < 10 * 60_000 &&
        s.id !== dismissedOutcomeId
    ) || null;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="border-b border-slate-800/80 bg-[#111827] px-4 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <h1 className="text-base font-bold tracking-tight text-slate-100">
            AtlasGold <span className="text-amber-400">Order Flow</span>
          </h1>
          <span className="text-slate-600 hidden sm:inline">/</span>
          <span className="text-xs text-slate-400 hidden sm:inline">
            استراتيجية Trader Dale · تيليجرام{" "}
            <span className="font-mono text-slate-200">
              @{state.telegram.botUsername}
            </span>{" "}
            ({state.telegram.configured ? "متصل" : "بانتظار التوكن"})
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              void handleUpdateSettings({ botEnabled: !state.settings.botEnabled })
            }
            className={`px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition ${
              state.settings.botEnabled
                ? "border-emerald-600/60 bg-emerald-950/50 text-emerald-300 hover:bg-emerald-900/50"
                : "border-amber-600/60 bg-amber-950/50 text-amber-300 hover:bg-amber-900/50"
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {state.settings.botEnabled ? "البوت مفعّل" : "البوت متوقف"}
          </button>
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="px-3 py-1.5 rounded border border-slate-700 hover:border-slate-500 text-xs text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition"
          >
            <BookOpen className="w-3.5 h-3.5 text-amber-400" />
            قواعد الكتاب
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleScanNow(true)}
            className="px-3.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition disabled:opacity-60"
          >
            <Radar className="w-3.5 h-3.5" />
            {scanning ? "جاري الفحص..." : "فحص وإرسال إشارة"}
          </button>
        </div>
      </header>

      {/* Instrument Selector & Core Telemetry Strip */}
      <div className="border-b border-slate-800/80 bg-[#0F1623] px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {state.allSummaries.map((item) => {
            const active = item.symbol === selectedSymbol;
            return (
              <button
                key={item.symbol}
                type="button"
                onClick={() => setSelectedSymbol(item.symbol)}
                className={`px-3 py-1.5 rounded text-xs transition cursor-pointer flex items-center gap-2 ${
                  active
                    ? "bg-slate-800 text-amber-300 border border-amber-500/40 font-semibold"
                    : "text-slate-400 hover:text-slate-200 border border-transparent"
                }`}
              >
                <span className="font-mono">{item.symbol}</span>
                <span className="font-mono text-[11px] text-slate-300">
                  {item.livePrice > 0
                    ? item.livePrice.toFixed(decimalsBySymbol[item.symbol] ?? 2)
                    : "—"}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs font-mono">
          <div>
            <span className="text-slate-500 ml-1.5 font-sans">السعر الحالي:</span>
            <strong className="text-amber-300 text-sm">
              {fmt(snap.livePrice)}
            </strong>
            {snap.symbol === "XAUUSDT" && Math.abs(snap.spotOffset) > 0.1 && (
              <span className="text-slate-400 mr-1.5">
                (Spot {fmt(snap.spotCalibratedPrice)})
              </span>
            )}
          </div>
          <div>
            <span className="text-slate-500 ml-1.5 font-sans">Daily ATR:</span>
            <strong className="text-slate-200">{fmt(snap.dailyAtr)}</strong>
          </div>
          <div>
            <span className="text-slate-500 ml-1.5 font-sans">ستوب الكتاب (10–20%):</span>
            <strong className="text-sky-300">
              {fmt(snap.dailyAtr * 0.1)} – {fmt(snap.dailyAtr * 0.2)}
            </strong>
          </div>
          {latestBar30 && (
            <div>
              <span className="text-slate-500 ml-1.5 font-sans">دلتا 30m:</span>
              <strong
                className={
                  latestBar30.delta >= 0 ? "text-emerald-400" : "text-rose-400"
                }
              >
                {latestBar30.delta >= 0 ? "+" : ""}
                {Math.round(latestBar30.delta)}
              </strong>
            </div>
          )}
        </div>
      </div>

      {latestOutcomeSignal && (
        <div
          className={`border-b px-6 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3 ${
            latestOutcomeSignal.status === "TP_HIT"
              ? "bg-emerald-950/70 border-emerald-600/80 text-emerald-100"
              : "bg-rose-950/70 border-rose-600/80 text-rose-100"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <span>
              {latestOutcomeSignal.status === "TP_HIT"
                ? `ضربت هدف! (+${latestOutcomeSignal.rrr.toFixed(2)}R)`
                : "ضربت ستوب! (-1.00R)"}
              {" — "}
              {latestOutcomeSignal.direction === "BUY" ? "شراء" : "بيع"}{" "}
              <span className="font-mono">{latestOutcomeSignal.symbol}</span>
            </span>
            <span className="font-normal text-slate-200 font-mono">
              · الدخول{" "}
              {latestOutcomeSignal.entryPrice.toFixed(
                decimalsBySymbol[latestOutcomeSignal.symbol] ?? 2
              )}{" "}
              ← الإغلاق{" "}
              {(
                latestOutcomeSignal.exitPrice ??
                (latestOutcomeSignal.status === "TP_HIT"
                  ? latestOutcomeSignal.takeProfit
                  : latestOutcomeSignal.stopLoss)
              ).toFixed(decimalsBySymbol[latestOutcomeSignal.symbol] ?? 2)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedOutcomeId(latestOutcomeSignal.id)}
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            إغلاق التنبيه
          </button>
        </div>
      )}

      {latestDirectSignal && (
        <div
          className={`border-b px-6 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3 ${
            latestDirectSignal.direction === "BUY"
              ? "bg-emerald-950/60 border-emerald-700/70 text-emerald-200"
              : "bg-rose-950/60 border-rose-700/70 text-rose-200"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <span>
              دخول مباشر الآن — {latestDirectSignal.direction === "BUY" ? "شراء (BUY)" : "بيع (SELL)"} على{" "}
              <span className="font-mono">{latestDirectSignal.symbol}</span>
            </span>
            <span className="font-normal text-slate-200">
              · وصل السعر للمنطقة ({latestDirectSignal.zoneLow.toFixed(decimalsBySymbol[latestDirectSignal.symbol] ?? 2)} –{" "}
              {latestDirectSignal.zoneHigh.toFixed(decimalsBySymbol[latestDirectSignal.symbol] ?? 2)}) · الدخول:{" "}
              <span className="font-mono font-semibold">
                {latestDirectSignal.entryPrice.toFixed(decimalsBySymbol[latestDirectSignal.symbol] ?? 2)}
              </span>{" "}
              · الهدف:{" "}
              <span className="font-mono">
                {latestDirectSignal.takeProfit.toFixed(decimalsBySymbol[latestDirectSignal.symbol] ?? 2)}
              </span>{" "}
              · الستوب:{" "}
              <span className="font-mono">
                {latestDirectSignal.stopLoss.toFixed(decimalsBySymbol[latestDirectSignal.symbol] ?? 2)}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-3">
            {latestDirectSignal.symbol !== selectedSymbol && (
              <button
                type="button"
                onClick={() => setSelectedSymbol(latestDirectSignal.symbol)}
                className="underline text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                عرض على الشارت
              </button>
            )}
            <button
              type="button"
              onClick={() => setDismissedDirectId(latestDirectSignal.id)}
              className="text-slate-300 hover:text-white cursor-pointer"
            >
              إغلاق التنبيه
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="bg-slate-900 border-b border-slate-800 px-6 py-2 text-xs text-amber-200 flex items-center justify-between">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* Main Workspace Grid */}
      <main className="flex-1 p-3 lg:p-4 grid grid-cols-1 lg:grid-cols-12 gap-3.5 min-h-0">
        {/* Left/Right Zones & Confirmations */}
        <section className="lg:col-span-3 order-2 lg:order-1 overflow-y-auto">
          <ZonesPanel snapshot={snap} />
        </section>

        {/* Center Footprint & Volume Profile Chart */}
        <section className="lg:col-span-6 order-1 lg:order-2 min-h-[520px]">
          <FootprintChart
            snapshot={snap}
            activeSignal={activeSignalForSymbol}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
          />
        </section>

        {/* Signals & Telegram Bot Feed */}
        <section className="lg:col-span-3 order-3 min-h-[420px] lg:max-h-[calc(100vh-140px)]">
          <SignalFeed
            signals={state.signals}
            telegram={state.telegram}
            settings={state.settings}
            decimalsBySymbol={decimalsBySymbol}
            onTestTelegram={handleTestTelegram}
            onSendSignal={handleSendSignal}
            onUpdateSettings={handleUpdateSettings}
          />
        </section>
      </main>

      <StrategyGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
};

export default App;
