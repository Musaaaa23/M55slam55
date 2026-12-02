import React from "react";
import { CheckCircle2, Circle, Layers, ShieldAlert, TrendingDown, TrendingUp } from "lucide-react";
import type { SymbolStateSnapshot } from "../shared/types";

interface ZonesPanelProps {
  snapshot: SymbolStateSnapshot;
}

export const ZonesPanel: React.FC<ZonesPanelProps> = ({ snapshot }) => {
  const fmt = (p: number) => p.toFixed(snapshot.decimals);

  return (
    <div className="flex flex-col gap-3">
      {/* 4 Book Confirmations */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-sky-400" />
            تأكيدات الدخول الأربعة (5m / 1m)
          </h3>
          <span className="text-[11px] font-mono text-slate-400">
            Bid {snapshot.bidAskImbalancePct}% · Ask {100 - snapshot.bidAskImbalancePct}%
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2">
          {snapshot.confirmations.map((c) => (
            <div
              key={c.type}
              className="flex items-start justify-between gap-2 py-1.5 border-b border-slate-800/60 last:border-b-0"
            >
              <div className="flex items-start gap-2 min-w-0">
                {c.triggered ? (
                  <CheckCircle2
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      c.direction === "BUY" ? "text-emerald-400" : "text-rose-400"
                    }`}
                  />
                ) : (
                  <Circle className="w-4 h-4 mt-0.5 shrink-0 text-slate-600" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200 truncate">
                    {c.labelAr}
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug">
                    {c.detailAr}
                  </div>
                </div>
              </div>
              <span
                className={`text-[11px] font-mono shrink-0 ${
                  c.direction === "BUY"
                    ? "text-emerald-400"
                    : c.direction === "SELL"
                      ? "text-rose-400"
                      : "text-slate-500"
                }`}
              >
                {c.direction === "BUY"
                  ? "شراء ▲"
                  : c.direction === "SELL"
                    ? "بيع ▼"
                    : "محايد"}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Primary Book Zones (S/R) */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-xs font-semibold text-slate-200">
            مناطق الفوليوم النشطة (First-Touch Zones)
          </h3>
          <span className="text-[11px] font-mono text-slate-400">
            {snapshot.zones.filter((z) => !z.tested).length} غير مختبرة
          </span>
        </div>

        {snapshot.zones.length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">
            بانتظار تشكّل منطقة فوليوم مطابقة لقواعد الكتاب...
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {snapshot.zones.slice(0, 7).map((z) => {
              const isBuy = z.direction === "BUY";
              const tolerance = Math.max(snapshot.tickSize * 3, snapshot.dailyAtr * 0.035);
              const inZone =
                snapshot.livePrice > 0 &&
                snapshot.livePrice >= z.priceLow - tolerance &&
                snapshot.livePrice <= z.priceHigh + tolerance;
              const distance =
                snapshot.livePrice > 0
                  ? snapshot.livePrice < z.priceLow
                    ? z.priceLow - snapshot.livePrice
                    : snapshot.livePrice > z.priceHigh
                      ? snapshot.livePrice - z.priceHigh
                      : 0
                  : 0;

              return (
                <div
                  key={z.id}
                  className={`py-2 px-1.5 rounded flex items-center justify-between gap-2 text-xs ${
                    inZone ? (isBuy ? "bg-emerald-500/10" : "bg-rose-500/10") : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {isBuy ? (
                        <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <TrendingDown className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      )}
                      <span
                        className={`font-medium truncate ${
                          z.tested && !inZone ? "text-slate-500 line-through" : "text-slate-200"
                        }`}
                      >
                        {z.setupLabelAr.split("(")[0].trim()}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                      {inZone ? (
                        <span className={isBuy ? "text-emerald-300 font-semibold" : "text-rose-300 font-semibold"}>
                          وصل السعر للمنطقة — دخول مباشر الآن ({isBuy ? "شراء" : "بيع"})
                        </span>
                      ) : (
                        z.reasonAr
                      )}
                    </div>
                  </div>
                  <div className="text-left font-mono shrink-0">
                    <div
                      className={
                        isBuy ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"
                      }
                    >
                      {fmt(z.anchorPrice)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {inZone
                        ? "داخل المنطقة"
                        : z.tested
                          ? "مختبرة"
                          : `يبعد ${fmt(distance)} · ${z.strengthScore}%`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Unfinished Business & Orderbook Walls */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3.5">
        <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 mb-2">
          <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
          مناطق المزاد غير المكتمل (Unfinished Business)
        </h3>
        {snapshot.unfinishedBusiness.length === 0 ? (
          <div className="text-xs text-slate-500">
            لا توجد مستويات UB مفتوحة قريبة حالياً.
          </div>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-mono">
            {snapshot.unfinishedBusiness.slice(-5).map((ub) => (
              <span key={ub.id} className="text-amber-300">
                {ub.side === "HIGH" ? "▲ قمة:" : "▼ قاع:"} {fmt(ub.price)}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
