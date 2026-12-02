import React, { useEffect, useRef, useState } from "react";
import type {
  FootprintBar,
  SymbolStateSnapshot,
  TimeframeId,
  TradeSignal,
} from "../shared/types";

interface FootprintChartProps {
  snapshot: SymbolStateSnapshot;
  activeSignal: TradeSignal | null;
  timeframe: TimeframeId;
  onTimeframeChange: (tf: TimeframeId) => void;
}

interface HoverInfo {
  x: number;
  y: number;
  price: number;
  barTime: string;
  bid: number;
  ask: number;
  delta: number;
  cumDelta: number;
  isHvn: boolean;
  isBuyImb: boolean;
  isSellImb: boolean;
}

export const FootprintChart: React.FC<FootprintChartProps> = ({
  snapshot,
  activeSignal,
  timeframe,
  onTimeframeChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const deltaCanvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [showSpotCalibrated, setShowSpotCalibrated] = useState(true);

  const bars: FootprintBar[] =
    timeframe === "5m"
      ? snapshot.bars5m.slice(-16)
      : timeframe === "1m"
        ? snapshot.bars1m.slice(-18)
        : snapshot.bars30m.slice(-15);

  const offset =
    showSpotCalibrated && snapshot.symbol === "XAUUSDT" ? snapshot.spotOffset : 0;

  const fmt = (p: number) => (p + offset).toFixed(snapshot.decimals);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width <= 0 || height <= 0) return;

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = "#0B0F17";
    ctx.fillRect(0, 0, width, height);

    if (bars.length === 0) {
      ctx.fillStyle = "#64748b";
      ctx.font = "13px IBM Plex Sans Arabic, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("جاري تحميل بيانات تدفق الطلبات...", width / 2, height / 2);
      return;
    }

    const vpWidth = Math.min(118, Math.max(76, width * 0.11));
    const priceAxisWidth = 72;
    const bottomTableHeight = 64;
    const topPad = 14;
    const chartLeft = vpWidth + 8;
    const chartRight = width - priceAxisWidth;
    const chartWidth = Math.max(120, chartRight - chartLeft);
    const chartBottom = height - bottomTableHeight;
    const chartHeight = Math.max(120, chartBottom - topPad);

    // Compute visible price range (bars + active signal + zones)
    let minP = Infinity;
    let maxP = -Infinity;
    for (const b of bars) {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
    }
    if (activeSignal) {
      minP = Math.min(minP, activeSignal.stopLoss, activeSignal.takeProfit);
      maxP = Math.max(maxP, activeSignal.stopLoss, activeSignal.takeProfit);
    }
    const pad = Math.max((maxP - minP) * 0.08, snapshot.tickSize * 3);
    minP -= pad;
    maxP += pad;
    const priceSpan = Math.max(maxP - minP, snapshot.tickSize * 4);

    const priceToY = (p: number) =>
      topPad + ((maxP - p) / priceSpan) * chartHeight;

    // Grid lines
    ctx.strokeStyle = "rgba(30, 41, 59, 0.55)";
    ctx.lineWidth = 1;
    const gridSteps = 8;
    for (let i = 0; i <= gridSteps; i++) {
      const p = minP + (priceSpan * i) / gridSteps;
      const y = Math.round(priceToY(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(chartLeft, y);
      ctx.lineTo(chartRight, y);
      ctx.stroke();

      ctx.fillStyle = "#64748b";
      ctx.font = "11px JetBrains Mono, monospace";
      ctx.textAlign = "left";
      ctx.fillText(fmt(p), chartRight + 6, y + 3);
    }

    // 1. Left Volume Profile Histogram (Book style)
    const vpBuckets = snapshot.volumeProfile.buckets;
    const maxVpVol = Math.max(1, ...vpBuckets.map((b) => b.total));
    const bucketH = Math.max(
      4,
      Math.min(14, chartHeight / Math.max(12, vpBuckets.length))
    );

    ctx.fillStyle = "#0F1623";
    ctx.fillRect(0, topPad, vpWidth, chartHeight);
    ctx.strokeStyle = "#1E293B";
    ctx.beginPath();
    ctx.moveTo(vpWidth + 0.5, topPad);
    ctx.lineTo(vpWidth + 0.5, chartBottom);
    ctx.stroke();

    for (const b of vpBuckets) {
      if (b.price < minP || b.price > maxP) continue;
      const y = priceToY(b.price);
      const w = (b.total / maxVpVol) * (vpWidth - 8);
      if (b.isPoc) {
        ctx.fillStyle = "#F59E0B";
      } else if (b.inValueArea) {
        ctx.fillStyle = "rgba(56, 189, 248, 0.42)";
      } else {
        ctx.fillStyle = "rgba(71, 85, 105, 0.45)";
      }
      ctx.fillRect(4, y - bucketH / 2, w, Math.max(2, bucketH - 1));
    }

    // POC, VAH, VAL horizontal dashed lines
    const vpLines: Array<{ price: number; color: string; label: string }> = [
      { price: snapshot.volumeProfile.poc, color: "#F59E0B", label: "POC" },
      { price: snapshot.volumeProfile.vah, color: "#38BDF8", label: "VAH" },
      { price: snapshot.volumeProfile.val, color: "#38BDF8", label: "VAL" },
    ];
    for (const line of vpLines) {
      if (line.price >= minP && line.price <= maxP) {
        const y = priceToY(line.price);
        ctx.save();
        ctx.setLineDash(line.label === "POC" ? [] : [4, 4]);
        ctx.strokeStyle =
          line.label === "POC"
            ? "rgba(245, 158, 11, 0.65)"
            : "rgba(56, 189, 248, 0.35)";
        ctx.lineWidth = line.label === "POC" ? 1.2 : 1;
        ctx.beginPath();
        ctx.moveTo(4, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = line.color;
        ctx.font = "bold 9px JetBrains Mono, monospace";
        ctx.textAlign = "left";
        ctx.fillText(line.label, 6, y - 3);
      }
    }

    // 2. Order Flow S/R Zones (Untested zones highlighted clearly)
    for (const z of snapshot.zones.slice(0, 6)) {
      if (z.priceHigh < minP || z.priceLow > maxP) continue;
      const yTop = priceToY(z.priceHigh);
      const yBot = priceToY(z.priceLow);
      const h = Math.max(6, yBot - yTop);
      const isBuy = z.direction === "BUY";

      ctx.fillStyle = z.tested
        ? "rgba(100, 116, 139, 0.08)"
        : isBuy
          ? "rgba(34, 197, 94, 0.13)"
          : "rgba(239, 68, 68, 0.13)";
      ctx.fillRect(chartLeft, yTop, chartWidth, h);

      ctx.strokeStyle = z.tested
        ? "rgba(100, 116, 139, 0.25)"
        : isBuy
          ? "rgba(34, 197, 94, 0.45)"
          : "rgba(239, 68, 68, 0.45)";
      ctx.lineWidth = 1;
      ctx.strokeRect(chartLeft, yTop, chartWidth, h);
    }

    // 3. Unfinished Business Dotted Lines
    for (const ub of snapshot.unfinishedBusiness) {
      if (ub.price < minP || ub.price > maxP) continue;
      const y = priceToY(ub.price);
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = "rgba(251, 191, 36, 0.72)";
      ctx.beginPath();
      ctx.moveTo(chartLeft, y);
      ctx.lineTo(chartRight, y);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = "#FBBF24";
      ctx.font = "bold 9px JetBrains Mono, monospace";
      ctx.textAlign = "right";
      ctx.fillText("UB", chartRight - 4, y - 2);
    }

    // 4. Footprint Candles & Bid x Ask Cells
    const barSlot = chartWidth / bars.length;
    const candleCoreW = Math.max(6, Math.min(12, barSlot * 0.12));
    const cellBoxW = Math.max(38, barSlot - candleCoreW - 6);

    bars.forEach((bar, bIdx) => {
      const slotX = chartLeft + bIdx * barSlot + 3;
      const candleX = slotX;
      const cellX = slotX + candleCoreW + 3;

      // Candle wick & body
      const yHigh = priceToY(bar.high);
      const yLow = priceToY(bar.low);
      const yOpen = priceToY(bar.open);
      const yClose = priceToY(bar.close);
      const isBull = bar.close >= bar.open;
      const bodyColor = isBull ? "#22C55E" : "#EF4444";

      ctx.strokeStyle = bodyColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(candleX + candleCoreW / 2, yHigh);
      ctx.lineTo(candleX + candleCoreW / 2, yLow);
      ctx.stroke();

      const bodyY = Math.min(yOpen, yClose);
      const bodyH = Math.max(2, Math.abs(yClose - yOpen));
      ctx.fillStyle = bodyColor;
      ctx.fillRect(candleX, bodyY, candleCoreW, bodyH);

      // Cells
      const cellH = Math.max(
        10,
        Math.min(
          16,
          chartHeight / Math.max(10, bar.cells.length * 1.15)
        )
      );
      const maxCellVol = Math.max(1, bar.hvnVolume);

      for (const c of bar.cells) {
        const cy = priceToY(c.price);
        if (cy < topPad - 6 || cy > chartBottom + 4) continue;
        const boxY = cy - cellH / 2;

        // Cell intensity background
        const intensity = Math.min(0.65, (c.total / maxCellVol) * 0.55);
        if (c.isMultipleHvn) {
          ctx.fillStyle = "rgba(245, 158, 11, 0.25)";
        } else if (c.isCluster) {
          ctx.fillStyle = `rgba(148, 163, 184, ${0.18 + intensity * 0.35})`;
        } else {
          ctx.fillStyle =
            c.ask >= c.bid
              ? `rgba(22, 163, 74, ${0.08 + intensity * 0.45})`
              : `rgba(220, 38, 38, ${0.08 + intensity * 0.45})`;
        }
        ctx.fillRect(cellX, boxY, cellBoxW, cellH - 1);

        // HVN Black/High-Contrast Border or Multiple HVN Gold Border
        if (c.isMultipleHvn) {
          ctx.strokeStyle = "#F59E0B";
          ctx.lineWidth = 1.3;
          ctx.strokeRect(cellX, boxY, cellBoxW, cellH - 1);
        } else if (c.isHvn) {
          ctx.strokeStyle = "#E2E8F0";
          ctx.lineWidth = 1.1;
          ctx.strokeRect(cellX, boxY, cellBoxW, cellH - 1);
        }

        // Bid x Ask text (Show when barSlot is wide enough)
        if (cellBoxW >= 34 && cellH >= 10) {
          const midX = cellX + cellBoxW / 2;
          ctx.font = "9px JetBrains Mono, monospace";

          const fmtVol = (v: number) =>
            v >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v).toString();

          // Bid on left
          ctx.textAlign = "right";
          ctx.fillStyle = c.sellImbalance ? "#38BDF8" : "#CBD5E1";
          if (c.sellImbalance) ctx.font = "bold 9px JetBrains Mono, monospace";
          ctx.fillText(fmtVol(c.bid), midX - 3, cy + 3);

          // Separator x
          ctx.textAlign = "center";
          ctx.fillStyle = "#64748B";
          ctx.font = "8px JetBrains Mono, monospace";
          ctx.fillText("×", midX, cy + 2.5);

          // Ask on right
          ctx.textAlign = "left";
          ctx.fillStyle = c.buyImbalance ? "#38BDF8" : "#CBD5E1";
          ctx.font = c.buyImbalance
            ? "bold 9px JetBrains Mono, monospace"
            : "9px JetBrains Mono, monospace";
          ctx.fillText(fmtVol(c.ask), midX + 3, cy + 3);
        }
      }

      // 5. Bottom Table: Time, Delta, CumDelta, Volume
      const tblY = chartBottom;
      ctx.fillStyle = "#111827";
      ctx.fillRect(slotX - 2, tblY, barSlot, bottomTableHeight);
      ctx.strokeStyle = "#1F2937";
      ctx.strokeRect(slotX - 2, tblY, barSlot, bottomTableHeight);

      const centerSlot = slotX + barSlot / 2 - 2;
      const dStr = bar.delta >= 0 ? `+${Math.round(bar.delta)}` : `${Math.round(bar.delta)}`;
      const cdStr =
        bar.cumDelta >= 0
          ? `+${Math.round(bar.cumDelta)}`
          : `${Math.round(bar.cumDelta)}`;

      ctx.font = "bold 9px JetBrains Mono, monospace";
      ctx.textAlign = "center";

      ctx.fillStyle = bar.delta >= 0 ? "#4ADE80" : "#F87171";
      ctx.fillText(dStr, centerSlot, tblY + 15);

      ctx.fillStyle = bar.cumDelta >= 0 ? "#38BDF8" : "#FB923C";
      ctx.fillText(cdStr, centerSlot, tblY + 31);

      ctx.fillStyle = "#94A3B8";
      ctx.font = "9px JetBrains Mono, monospace";
      ctx.fillText(`${Math.round(bar.volume)}`, centerSlot, tblY + 46);

      const dt = new Date(bar.ts);
      const hh = dt.getHours().toString().padStart(2, "0");
      const mm = dt.getMinutes().toString().padStart(2, "0");
      ctx.fillStyle = "#64748B";
      ctx.font = "8px JetBrains Mono, monospace";
      ctx.fillText(`${hh}:${mm}`, centerSlot, tblY + 59);
    });

    // Bottom Table Row Labels in Left Column
    ctx.fillStyle = "#0F1623";
    ctx.fillRect(0, chartBottom, vpWidth + 6, bottomTableHeight);
    ctx.strokeStyle = "#1F2937";
    ctx.strokeRect(0, chartBottom, vpWidth + 6, bottomTableHeight);
    ctx.fillStyle = "#94A3B8";
    ctx.font = "bold 10px JetBrains Mono, monospace";
    ctx.textAlign = "right";
    ctx.fillText("Delta", vpWidth - 2, chartBottom + 15);
    ctx.fillText("Cum.Delta", vpWidth - 2, chartBottom + 31);
    ctx.fillText("Volume", vpWidth - 2, chartBottom + 46);
    ctx.fillText("Time", vpWidth - 2, chartBottom + 59);

    // 6. Active Signal Entry / SL / TP Lines
    if (activeSignal) {
      const levels = [
        { p: activeSignal.entryPrice, color: "#38BDF8", tag: "ENTRY" },
        { p: activeSignal.takeProfit, color: "#22C55E", tag: "TP" },
        { p: activeSignal.stopLoss, color: "#EF4444", tag: "SL" },
      ];
      for (const lv of levels) {
        if (lv.p < minP || lv.p > maxP) continue;
        const y = priceToY(lv.p);
        ctx.save();
        ctx.strokeStyle = lv.color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 3]);
        ctx.beginPath();
        ctx.moveTo(chartLeft, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = lv.color;
        ctx.fillRect(chartRight + 2, y - 8, priceAxisWidth - 4, 16);
        ctx.fillStyle = "#0B0F17";
        ctx.font = "bold 9px JetBrains Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(`${lv.tag} ${fmt(lv.p)}`, chartRight + priceAxisWidth / 2, y + 3);
      }
    }

    // 7. Live Price Badge on Right Axis
    if (snapshot.livePrice >= minP && snapshot.livePrice <= maxP) {
      const y = priceToY(snapshot.livePrice);
      ctx.strokeStyle = "rgba(248, 250, 252, 0.35)";
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(chartLeft, y);
      ctx.lineTo(chartRight, y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#F59E0B";
      ctx.fillRect(chartRight + 2, y - 9, priceAxisWidth - 4, 18);
      ctx.fillStyle = "#0B0F17";
      ctx.font = "bold 10px JetBrains Mono, monospace";
      ctx.textAlign = "center";
      ctx.fillText(fmt(snapshot.livePrice), chartRight + priceAxisWidth / 2, y + 3.5);
    }
  }, [bars, snapshot, activeSignal, showSpotCalibrated]);

  // Draw 1m Cum. Delta Divergence sub-chart
  useEffect(() => {
    const canvas = deltaCanvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = parent.clientWidth;
    const height = 88;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = "#0B0F17";
    ctx.fillRect(0, 0, width, height);

    const b1 = snapshot.bars1m.slice(-40);
    if (b1.length < 3) return;

    const padX = 12;
    const usableW = width - padX * 2;
    const minP = Math.min(...b1.map((b) => b.close));
    const maxP = Math.max(...b1.map((b) => b.close));
    const minD = Math.min(...b1.map((b) => b.cumDelta));
    const maxD = Math.max(...b1.map((b) => b.cumDelta));

    const spanP = Math.max(maxP - minP, snapshot.tickSize);
    const spanD = Math.max(maxD - minD, 1);

    // Price line (amber)
    ctx.strokeStyle = "#F59E0B";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    b1.forEach((b, i) => {
      const x = padX + (i / (b1.length - 1)) * usableW;
      const y = 10 + (1 - (b.close - minP) / spanP) * (height - 20);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Cum. Delta line (sky blue)
    ctx.strokeStyle = "#38BDF8";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    b1.forEach((b, i) => {
      const x = padX + (i / (b1.length - 1)) * usableW;
      const y = 10 + (1 - (b.cumDelta - minD) / spanD) * (height - 20);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }, [snapshot.bars1m, snapshot.tickSize]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || bars.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const vpWidth = Math.min(118, Math.max(76, rect.width * 0.11));
    const priceAxisWidth = 72;
    const chartLeft = vpWidth + 8;
    const chartRight = rect.width - priceAxisWidth;
    const chartBottom = rect.height - 64;
    const topPad = 14;

    if (x < chartLeft || x > chartRight || y < topPad || y > chartBottom) {
      setHoverInfo(null);
      return;
    }

    const barIdx = Math.min(
      bars.length - 1,
      Math.max(
        0,
        Math.floor(((x - chartLeft) / (chartRight - chartLeft)) * bars.length)
      )
    );
    const bar = bars[barIdx];

    let minP = Math.min(...bars.map((b) => b.low));
    let maxP = Math.max(...bars.map((b) => b.high));
    if (activeSignal) {
      minP = Math.min(minP, activeSignal.stopLoss, activeSignal.takeProfit);
      maxP = Math.max(maxP, activeSignal.stopLoss, activeSignal.takeProfit);
    }
    const pad = Math.max((maxP - minP) * 0.08, snapshot.tickSize * 3);
    minP -= pad;
    maxP += pad;
    const priceAtY = maxP - ((y - topPad) / (chartBottom - topPad)) * (maxP - minP);

    const closestCell = bar.cells.reduce((best, c) =>
      Math.abs(c.price - priceAtY) < Math.abs(best.price - priceAtY) ? c : best
    );

    const dt = new Date(bar.ts);
    setHoverInfo({
      x,
      y,
      price: closestCell.price,
      barTime: `${dt.getHours().toString().padStart(2, "0")}:${dt.getMinutes().toString().padStart(2, "0")}`,
      bid: closestCell.bid,
      ask: closestCell.ask,
      delta: bar.delta,
      cumDelta: bar.cumDelta,
      isHvn: closestCell.isHvn,
      isBuyImb: closestCell.buyImbalance,
      isSellImb: closestCell.sellImbalance,
    });
  };

  return (
    <div className="flex flex-col h-full bg-[#0B0F17] border border-slate-800/80 rounded-lg overflow-hidden">
      {/* Chart Subheader */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#111827] border-b border-slate-800/80">
        <div className="flex items-center gap-4 text-xs">
          <span className="font-semibold text-slate-100">
            مخطط الفوت برينت والفوليوم بروفايل
          </span>
          <span className="text-slate-400">
            POC:{" "}
            <strong className="font-mono text-amber-400">
              {fmt(snapshot.volumeProfile.poc)}
            </strong>{" "}
            · شكل البروفايل:{" "}
            <strong className="font-mono text-sky-400">
              {snapshot.volumeProfile.shape}
            </strong>
          </span>
          {snapshot.symbol === "XAUUSDT" && (
            <button
              type="button"
              onClick={() => setShowSpotCalibrated((v) => !v)}
              className="text-xs text-slate-300 hover:text-amber-300 underline decoration-slate-600 underline-offset-4 cursor-pointer"
            >
              {showSpotCalibrated ? "السعر: معايرة Spot XAU" : "السعر: العقود الآجلة"}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {(["30m", "5m", "1m"] as TimeframeId[]).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`px-2.5 py-1 text-xs font-mono rounded transition cursor-pointer ${
                timeframe === tf
                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold"
                  : "text-slate-400 hover:text-slate-200 border border-transparent"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>

      {/* Main Footprint Canvas */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-[380px] w-full select-none"
      >
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="block w-full h-full cursor-crosshair"
        />

        {hoverInfo && (
          <div className="pointer-events-none absolute top-3 right-20 bg-[#111827]/95 border border-slate-700/80 rounded px-3 py-2 text-[11px] font-mono text-slate-200 flex items-center gap-3">
            <span>
              P: <strong className="text-amber-300">{fmt(hoverInfo.price)}</strong>
            </span>
            <span>
              Bid:{" "}
              <strong className={hoverInfo.isSellImb ? "text-sky-400" : "text-rose-400"}>
                {Math.round(hoverInfo.bid)}
              </strong>
            </span>
            <span>
              Ask:{" "}
              <strong className={hoverInfo.isBuyImb ? "text-sky-400" : "text-emerald-400"}>
                {Math.round(hoverInfo.ask)}
              </strong>
            </span>
            <span className="text-slate-400">T: {hoverInfo.barTime}</span>
            {hoverInfo.isHvn && <span className="text-amber-400 font-bold">HVN</span>}
          </div>
        )}
      </div>

      {/* 1m Price vs Cum. Delta Confirmation Strip */}
      <div className="border-t border-slate-800/80 bg-[#0F1623] px-4 py-2">
        <div className="flex items-center justify-between text-[11px] mb-1">
          <span className="text-slate-300 font-medium">
            مقارنة الدلتا التراكمية مع السعر (1m Cum. Delta Divergence — التأكيد الرابع)
          </span>
          <div className="flex items-center gap-4 font-mono">
            <span className="text-amber-400">— السعر (Price)</span>
            <span className="text-sky-400">— الدلتا التراكمية (Cum. Delta)</span>
          </div>
        </div>
        <div className="w-full h-[88px]">
          <canvas ref={deltaCanvasRef} className="block w-full h-full" />
        </div>
      </div>
    </div>
  );
};
