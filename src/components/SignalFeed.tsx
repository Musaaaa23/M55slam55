import React, { useState } from "react";
import {
  CheckCircle2,
  Send,
  Settings2,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import type {
  EngineSettings,
  SymbolId,
  TelegramLogEntry,
  TradeSignal,
} from "../shared/types";

interface SignalFeedProps {
  signals: TradeSignal[];
  telegram: {
    configured: boolean;
    botUsername: string;
    chatId: string;
    logs: TelegramLogEntry[];
  };
  settings: EngineSettings;
  decimalsBySymbol: Record<string, number>;
  onTestTelegram: () => Promise<void>;
  onSendSignal: (signalId: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<EngineSettings>) => Promise<void>;
}

const WATCHABLE_SYMBOLS: SymbolId[] = [
  "XAUUSDT",
  "PAXGUSDT",
  "XAGUSDT",
  "BTCUSDT",
  "ETHUSDT",
  "EURUSDT",
];

export const SignalFeed: React.FC<SignalFeedProps> = ({
  signals,
  telegram,
  settings,
  decimalsBySymbol,
  onTestTelegram,
  onSendSignal,
  onUpdateSettings,
}) => {
  const [tab, setTab] = useState<"SIGNALS" | "TELEGRAM" | "SETTINGS">("SIGNALS");
  const [testing, setTesting] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);

  const fmt = (sym: string, val: number) =>
    val.toFixed(decimalsBySymbol[sym] ?? 2);

  const handleTest = async () => {
    setTesting(true);
    try {
      await onTestTelegram();
    } finally {
      setTesting(false);
    }
  };

  const handleManualSend = async (id: string) => {
    setSendingId(id);
    try {
      await onSendSignal(id);
    } finally {
      setSendingId(null);
    }
  };

  const toggleSymbolWatch = (sym: SymbolId) => {
    const exists = settings.watchedSymbols.includes(sym);
    const next = exists
      ? settings.watchedSymbols.filter((s) => s !== sym)
      : [...settings.watchedSymbols, sym];
    if (next.length > 0) {
      void onUpdateSettings({ watchedSymbols: next });
    }
  };

  return (
    <div className="bg-[#111827] border border-slate-800/80 rounded-lg flex flex-col h-full overflow-hidden">
      {/* Tabs Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800/80 bg-[#0F1623]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("SIGNALS")}
            className={`px-3 py-1.5 text-xs font-medium rounded transition cursor-pointer ${
              tab === "SIGNALS"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            إشارات الصفقات ({signals.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("TELEGRAM")}
            className={`px-3 py-1.5 text-xs font-medium rounded transition cursor-pointer ${
              tab === "TELEGRAM"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            تيليجرام البوت
          </button>
          <button
            type="button"
            onClick={() => setTab("SETTINGS")}
            className={`px-3 py-1.5 text-xs font-medium rounded transition cursor-pointer flex items-center gap-1 ${
              tab === "SETTINGS"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            الضبط
          </button>
        </div>

        <span className="text-[11px] font-mono text-slate-400">
          @{telegram.botUsername}
        </span>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {tab === "SIGNALS" && (
          <div className="space-y-2.5">
            {signals.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-400 space-y-2">
                <p>لا توجد إشارات متطابقة مع شروط الكتاب في هذه اللحظة.</p>
                <p className="text-slate-500">
                  يراقب المحرك المناطق غير المختبرة وتأكيدات 5m/1m تلقائياً، ويمكنك تجربة الفحص الفوري من الأعلى.
                </p>
              </div>
            ) : (
              signals.map((sig) => {
                const isBuy = sig.direction === "BUY";
                const isWaiting = sig.status === "WAITING_ZONE";
                const isDirectEntry = sig.status === "ACTIVE" && sig.directEntryTriggered;
                const isTpHit = sig.status === "TP_HIT";
                const isSlHit = sig.status === "SL_HIT";
                const statusText =
                  isTpHit
                    ? "ضربت هدف ✓"
                    : isSlHit
                      ? "ضربت ستوب ✕"
                      : sig.status === "WARNED"
                        ? "تحذير انعكاس ⚠"
                        : isWaiting
                          ? "بانتظار وصول السعر"
                          : isDirectEntry
                            ? "دخول مباشر الآن"
                            : "نشطة";
                const statusColor =
                  isTpHit
                    ? "text-emerald-400 font-semibold"
                    : isSlHit
                      ? "text-rose-400 font-semibold"
                      : sig.status === "WARNED" || isWaiting
                        ? "text-amber-400"
                        : isDirectEntry
                          ? "text-emerald-300 font-semibold"
                          : "text-sky-400";

                return (
                  <div
                    key={sig.id}
                    className={`bg-[#0B0F17] rounded-md p-3 text-xs space-y-2 border ${
                      isTpHit
                        ? "border-emerald-500/60"
                        : isSlHit
                          ? "border-rose-500/60"
                          : isDirectEntry
                            ? isBuy
                              ? "border-emerald-500/70"
                              : "border-rose-500/70"
                            : "border-slate-800/90"
                    }`}
                  >
                    {(isTpHit || isSlHit) && (
                      <div
                        className={`px-2.5 py-1.5 rounded text-[11px] font-semibold flex items-center justify-between ${
                          isTpHit
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        <span>
                          {isTpHit
                            ? `ضربت هدف بنجاح (+${sig.rrr.toFixed(2)}R)`
                            : "ضربت ستوب (-1.00R)"}
                        </span>
                        <span className="font-mono text-[10px]">
                          الإغلاق:{" "}
                          {fmt(
                            sig.symbol,
                            sig.exitPrice ?? (isTpHit ? sig.takeProfit : sig.stopLoss)
                          )}
                        </span>
                      </div>
                    )}

                    {isDirectEntry && (
                      <div
                        className={`px-2.5 py-1.5 rounded text-[11px] font-semibold flex items-center justify-between ${
                          isBuy
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        <span>وصل السعر للمنطقة — دخول مباشر ({isBuy ? "شراء" : "بيع"})</span>
                        {sig.directEntryAt && (
                          <span className="font-mono text-[10px]">
                            {new Date(sig.directEntryAt).toLocaleTimeString("ar-EG", {
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <span
                          className={
                            isBuy ? "text-emerald-400" : "text-rose-400"
                          }
                        >
                          {isBuy ? "شراء ▲ BUY" : "بيع ▼ SELL"}
                        </span>
                        <span className="text-slate-200 font-mono">
                          {sig.symbol}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className={statusColor}>{statusText}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">
                        {new Date(sig.createdAt).toLocaleTimeString("ar-EG", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    <div className="text-slate-300 font-medium">
                      {sig.setupLabelAr}
                    </div>

                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-1 font-mono">
                      <span>
                        المنطقة: {fmt(sig.symbol, sig.zoneLow)} – {fmt(sig.symbol, sig.zoneHigh)}
                      </span>
                      {sig.entryReasonAr && (
                        <span className="font-sans text-slate-300">{sig.entryReasonAr}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 py-1.5 border-y border-slate-800/70 font-mono text-[11px]">
                      <div>
                        <div className="text-slate-500">
                          {isWaiting ? "سعر المنطقة" : "الدخول المباشر"}
                        </div>
                        <div className="text-sky-300 font-semibold">
                          {fmt(sig.symbol, sig.entryPrice)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">الهدف (TP)</div>
                        <div className="text-emerald-400 font-semibold">
                          {fmt(sig.symbol, sig.takeProfit)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">الستوب (SL)</div>
                        <div className="text-rose-400 font-semibold">
                          {fmt(sig.symbol, sig.stopLoss)}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-mono">
                        RRR 1:{sig.rrr.toFixed(2)} · SL {sig.slAtrPercent.toFixed(1)}% ATR · ثقة {sig.confidence}%
                      </span>
                      <div className="flex items-center gap-2">
                        {sig.telegramSent ? (
                          <span className="text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            أُرسلت لتيليجرام
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={sendingId === sig.id}
                            onClick={() => handleManualSend(sig.id)}
                            className="text-amber-300 hover:text-amber-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Send className="w-3 h-3" />
                            {sendingId === sig.id ? "جاري الإرسال..." : "إرسال للبوت"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === "TELEGRAM" && (
          <div className="space-y-3 text-xs">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-md p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-300 font-medium">حالة ربط البوت</span>
                {telegram.configured ? (
                  <span className="text-emerald-400 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    متصل وجاهز للإرسال
                  </span>
                ) : (
                  <span className="text-amber-400 flex items-center gap-1 font-medium">
                    <XCircle className="w-3.5 h-3.5" />
                    بانتظار إضافة TELEGRAM_BOT_TOKEN في الأسرار
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono text-slate-400">
                <div>
                  البوت:{" "}
                  <span className="text-slate-200">@{telegram.botUsername}</span>
                </div>
                <div>
                  معرف المحادثة ID:{" "}
                  <span className="text-amber-300">{telegram.chatId}</span>
                </div>
              </div>

              {!telegram.configured && (
                <p className="text-[11px] text-amber-200/90 leading-relaxed pt-1 border-t border-slate-800/70">
                  لأسباب أمنية لا يتم حفظ التوكن داخل الملفات؛ أضف المتغير{" "}
                  <code className="font-mono text-amber-300">TELEGRAM_BOT_TOKEN</code>{" "}
                  في إعدادات الأسرار (Settings → Secrets) ثم اضغط زر اختبار الإرسال أدناه.
                </p>
              )}

              <button
                type="button"
                disabled={testing}
                onClick={handleTest}
                className="w-full mt-2 py-2 px-3 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-medium flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {testing ? "جاري إرسال رسالة الاختبار..." : "إرسال رسالة اختبار مع أزرار التحكم"}
              </button>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-md p-3 space-y-2 text-[11px]">
              <div className="font-semibold text-slate-200">أوامر وأزرار التحكم داخل تيليجرام</div>
              <div className="text-slate-400 leading-relaxed space-y-1">
                <div><code className="font-mono text-amber-300">/start</code> — فتح قائمة الأزرار التفاعلية</div>
                <div><code className="font-mono text-amber-300">/price</code> — معرفة أين وصل السعر وأقرب منطقة</div>
                <div><code className="font-mono text-amber-300">/resume</code> و <code className="font-mono text-amber-300">/pause</code> — تفعيل أو إيقاف البوت</div>
                <div><code className="font-mono text-amber-300">/scan</code> — فحص الصفقات وإرسالها فوراً</div>
              </div>
              <div className="pt-2 border-t border-slate-800/80 text-slate-400 leading-relaxed">
                <div className="font-semibold text-slate-300 mb-1">للتشغيل 24 ساعة مجاناً:</div>
                بعد النشر (Deploy)، استخدم خدمة مراقبة مجانية مثل UptimeRobot لعمل Ping كل 5 دقائق على مسار{" "}
                <code dir="ltr" className="font-mono text-sky-300">/api/health</code> حتى يبقى السيرفر مستيقظاً ويرسل الصفقات طوال اليوم.
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-400 mb-1.5">
                سجل الإرسال الأخير ({telegram.logs.length})
              </div>
              {telegram.logs.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded">
                  لا توجد رسائل مسجلة بعد.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {telegram.logs.map((log) => (
                    <div
                      key={log.id}
                      className="bg-[#0B0F17] border border-slate-800/80 rounded p-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span
                          className={
                            log.ok ? "text-emerald-400 font-medium" : "text-rose-400 font-medium"
                          }
                        >
                          {(() => {
                            const label =
                              log.type === "DIRECT_ENTRY"
                                ? "دخول مباشر"
                                : log.type === "TP_HIT"
                                  ? "ضربت هدف"
                                  : log.type === "SL_HIT"
                                    ? "ضربت ستوب"
                                    : log.type === "COMMAND"
                                      ? "أمر تحكم"
                                      : log.type;
                            return log.ok ? `تم الإرسال (${label})` : `تعذر الإرسال (${label})`;
                          })()}
                        </span>
                        <span className="font-mono text-slate-500">
                          {new Date(log.timestamp).toLocaleTimeString("ar-EG")}
                        </span>
                      </div>
                      <div className="text-slate-300 truncate">
                        {log.error || log.messagePreview}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "SETTINGS" && (
          <div className="space-y-3 text-xs">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-md p-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-slate-200 font-semibold">
                <Settings2 className="w-3.5 h-3.5 text-amber-400" />
                معايير استراتيجية Trader Dale
              </div>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-slate-300">تفعيل مراقبة البوت وإشارات الدخول المباشر</span>
                <input
                  type="checkbox"
                  checked={settings.botEnabled}
                  onChange={(e) =>
                    void onUpdateSettings({ botEnabled: e.target.checked })
                  }
                  className="accent-emerald-500"
                />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-slate-300">إرسال الإشارات تلقائياً إلى تيليجرام</span>
                <input
                  type="checkbox"
                  checked={settings.autoSendTelegram}
                  onChange={(e) =>
                    void onUpdateSettings({ autoSendTelegram: e.target.checked })
                  }
                  className="accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-slate-300">اشتراط تأكيد 5m/1m قبل الإشارة</span>
                <input
                  type="checkbox"
                  checked={settings.requireConfirmation}
                  onChange={(e) =>
                    void onUpdateSettings({ requireConfirmation: e.target.checked })
                  }
                  className="accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-slate-300">الالتزام باللمسة الأولى فقط (First Touch)</span>
                <input
                  type="checkbox"
                  checked={settings.strictFirstTouch}
                  onChange={(e) =>
                    void onUpdateSettings({ strictFirstTouch: e.target.checked })
                  }
                  className="accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-slate-300">تطبيق قاعدة ستوب 10%–20% من Daily ATR</span>
                <input
                  type="checkbox"
                  checked={settings.strictDailyAtrRule}
                  onChange={(e) =>
                    void onUpdateSettings({ strictDailyAtrRule: e.target.checked })
                  }
                  className="accent-amber-500"
                />
              </label>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    نسبة الاختلال % (الكتاب 300%)
                  </label>
                  <input
                    type="number"
                    min={150}
                    max={600}
                    step={25}
                    value={settings.imbalancePercent}
                    onChange={(e) =>
                      void onUpdateSettings({
                        imbalancePercent: Number(e.target.value) || 300,
                      })
                    }
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1 font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    الحد الأدنى RRR
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={4}
                    step={0.1}
                    value={settings.minRrr}
                    onChange={(e) =>
                      void onUpdateSettings({
                        minRrr: Number(e.target.value) || 1.25,
                      })
                    }
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1 font-mono text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-md p-3">
              <div className="text-slate-300 font-medium mb-2">
                الأزواج المراقبة تلقائياً
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {WATCHABLE_SYMBOLS.map((sym) => {
                  const active = settings.watchedSymbols.includes(sym);
                  return (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => toggleSymbolWatch(sym)}
                      className={`px-2 py-1.5 rounded text-xs font-mono border text-center cursor-pointer transition ${
                        active
                          ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                          : "bg-[#111827] border-slate-800 text-slate-500"
                      }`}
                    >
                      {sym}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
