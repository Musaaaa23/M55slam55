import crypto from "node:crypto";
import type { TelegramLogEntry, TradeSignal } from "../shared/types.ts";

const BOT_USERNAME = "AtlasGold_Trade_bot";

export interface TelegramCommandHandlers {
  getPriceReport: () => string;
  getStatusReport: () => string;
  isBotEnabled: () => boolean;
  setBotEnabled: (enabled: boolean) => boolean;
  scanNow: () => Promise<number>;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat?: { id: number | string };
    text?: string;
  };
  callback_query?: {
    id: string;
    message?: { chat?: { id: number | string } };
    data?: string;
  };
}

class TelegramService {
  private logs: TelegramLogEntry[] = [];
  private pollingActive = false;
  private updateOffset = 0;
  private pollTimeout: NodeJS.Timeout | null = null;
  private commandHandlers: TelegramCommandHandlers | null = null;

  public getBotToken(): string {
    return (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  }

  public getChatId(): string {
    return (process.env.TELEGRAM_CHAT_ID || "").trim();
  }

  public isConfigured(): boolean {
    return this.getBotToken().length > 10 && this.getChatId().length > 0;
  }

  public getStatus() {
    return {
      configured: this.isConfigured(),
      botUsername: BOT_USERNAME,
      chatId: this.getChatId(),
      logs: this.logs.slice(0, 40),
    };
  }

  private pushLog(entry: TelegramLogEntry) {
    this.logs.unshift(entry);
    if (this.logs.length > 50) {
      this.logs.pop();
    }
  }

  private formatPrice(p: number, symbol: string): string {
    if (symbol.includes("EUR")) return p.toFixed(4);
    if (symbol.includes("XAG")) return p.toFixed(3);
    if (p >= 100) return p.toFixed(2);
    return p.toFixed(4);
  }

  public formatSignalMessage(signal: TradeSignal): string {
    const isBuy = signal.direction === "BUY";
    const isDirect = signal.directEntryTriggered || signal.status === "ACTIVE";
    const header = isDirect
      ? isBuy
        ? "🚨 <b>دخول مباشر الآن — شراء (BUY / LONG)</b>"
        : "🚨 <b>دخول مباشر الآن — بيع (SELL / SHORT)</b>"
      : isBuy
        ? "⏳ <b>صفقة شراء جاهزة على المنطقة (BUY / LONG)</b>"
        : "⏳ <b>صفقة بيع جاهزة على المنطقة (SELL / SHORT)</b>";

    const fmt = (v: number) => this.formatPrice(v, signal.symbol);
    const confList =
      signal.confirmationLabelsAr.length > 0
        ? signal.confirmationLabelsAr.map((c) => `  • ${c}`).join("\n")
        : "  • تفاعل مباشر عند المنطقة (اللمسة الأولى)";

    const ubLine = signal.ubWarningAr
      ? `\n⚠️ <b>ملاحظة المزاد غير المكتمل:</b> ${signal.ubWarningAr}`
      : "\n✅ <b>فحص العمل غير المكتمل (UB):</b> المسار آمن";

    const statusNotice = isDirect
      ? "⚡ <b>وصل السعر إلى المنطقة المطلوبة — دخول مباشر الآن!</b>"
      : "🕒 <b>بانتظار وصول السعر للمنطقة وسيصلك تنبيه دخول مباشر فور اللمس.</b>";

    return [
      `${header} — <b>${signal.symbol}</b>`,
      statusNotice,
      `━━━━━━━━━━━━━━━━━━`,
      `📐 <b>الإعداد الرئيسي (Book Setup):</b>`,
      `  • ${signal.setupLabelAr}`,
      `🔎 <b>تأكيدات تدفق الطلبات:</b>`,
      confList,
      `━━━━━━━━━━━━━━━━━━`,
      `📍 <b>منطقة الدخول:</b> <code>${fmt(signal.zoneLow)} - ${fmt(signal.zoneHigh)}</code>`,
      `🎯 <b>نقطة الدخول (Entry):</b> <code>${fmt(signal.entryPrice)}</code>`,
      `✅ <b>الهدف (TP):</b> <code>${fmt(signal.takeProfit)}</code>`,
      `   <i>↳ ${signal.tpReasonAr}</i>`,
      `🛑 <b>وقف الخسارة (SL):</b> <code>${fmt(signal.stopLoss)}</code>`,
      `   <i>↳ ${signal.slReasonAr} (${signal.slAtrPercent.toFixed(1)}% من ATR اليومي)</i>`,
      `⚖️ <b>نسبة المخاطرة للعائد (RRR):</b> <code>1 : ${signal.rrr.toFixed(2)}</code>`,
      `📊 <b>قوة التوافق:</b> <b>${signal.confidence}%</b>`,
      ubLine,
      `━━━━━━━━━━━━━━━━━━`,
      `🤖 <i>@${BOT_USERNAME} • استراتيجية Trader Dale</i>`,
    ].join("\n");
  }

  private buildControlKeyboard() {
    return {
      inline_keyboard: [
        [
          { text: "💰 أين وصل السعر؟", callback_data: "cb:price" },
          { text: "📊 حالة البوت", callback_data: "cb:status" },
        ],
        [
          { text: "▶️ تفعيل البوت", callback_data: "cb:resume" },
          { text: "⏸️ إيقاف البوت", callback_data: "cb:pause" },
        ],
        [{ text: "🔎 فحص الصفقات الآن", callback_data: "cb:scan" }],
      ],
    };
  }

  public verifyWebhookSecret(headerValue: string | undefined): boolean {
    const secret = (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
    if (!secret) return true;
    if (!headerValue) return false;
    const a = Buffer.from(headerValue);
    const b = Buffer.from(secret);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  public async sendRawMessage(
    text: string,
    type: TelegramLogEntry["type"],
    signalId?: string,
    withKeyboard = false
  ): Promise<{ ok: boolean; messageId?: number; error?: string }> {
    const token = this.getBotToken();
    const chatId = this.getChatId();

    if (!token || !chatId) {
      const errMsg = !token
        ? "TELEGRAM_BOT_TOKEN غير مضاف في أسرار السيرفر (Environment Secrets)"
        : "TELEGRAM_CHAT_ID غير مضاف في أسرار السيرفر (Environment Secrets)";
      this.pushLog({
        id: `tg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        signalId,
        type,
        chatId: chatId ? "configured" : "unset",
        ok: false,
        messagePreview: text.replace(/<[^>]+>/g, "").slice(0, 140),
        error: errMsg,
        timestamp: Date.now(),
      });
      return { ok: false, error: errMsg };
    }

    try {
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      };
      if (withKeyboard) {
        payload.reply_markup = this.buildControlKeyboard();
      }

      const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });

      const data = (await resp.json()) as {
        ok: boolean;
        result?: { message_id?: number };
        description?: string;
      };

      if (!resp.ok || !data.ok) {
        const err = data.description || `HTTP ${resp.status}`;
        this.pushLog({
          id: `tg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          signalId,
          type,
          chatId,
          ok: false,
          messagePreview: text.replace(/<[^>]+>/g, "").slice(0, 140),
          error: err,
          timestamp: Date.now(),
        });
        return { ok: false, error: err };
      }

      const messageId = data.result?.message_id;
      this.pushLog({
        id: `tg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        signalId,
        type,
        chatId,
        ok: true,
        messagePreview: text.replace(/<[^>]+>/g, "").slice(0, 140),
        timestamp: Date.now(),
      });
      return { ok: true, messageId };
    } catch (error) {
      const err = error instanceof Error ? error.message : "Network error";
      this.pushLog({
        id: `tg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        signalId,
        type,
        chatId,
        ok: false,
        messagePreview: text.replace(/<[^>]+>/g, "").slice(0, 140),
        error: err,
        timestamp: Date.now(),
      });
      return { ok: false, error: err };
    }
  }

  public async sendSignalAlert(signal: TradeSignal) {
    const text = this.formatSignalMessage(signal);
    const logType: TelegramLogEntry["type"] = signal.directEntryTriggered ? "DIRECT_ENTRY" : "SIGNAL";
    return this.sendRawMessage(text, logType, signal.id);
  }

  public async sendZoneSetupAlert(signal: TradeSignal) {
    const text = this.formatSignalMessage(signal);
    return this.sendRawMessage(text, "SIGNAL", signal.id);
  }

  public async sendDirectEntryAlert(signal: TradeSignal) {
    const fmt = (v: number) => this.formatPrice(v, signal.symbol);
    const isBuy = signal.direction === "BUY";
    const text = [
      `🚨 <b>دخول مباشر الآن — ${isBuy ? "شراء (BUY ▲)" : "بيع (SELL ▼)"} — ${signal.symbol}</b>`,
      `⚡ <b>وصل السعر إلى المنطقة المطلوبة — دخول مباشر!</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `📍 <b>منطقة الدخول:</b> <code>${fmt(signal.zoneLow)} - ${fmt(signal.zoneHigh)}</code>`,
      `🎯 <b>سعر الدخول المباشر:</b> <code>${fmt(signal.entryPrice)}</code>`,
      `✅ <b>الهدف (TP):</b> <code>${fmt(signal.takeProfit)}</code>`,
      `🛑 <b>وقف الخسارة (SL):</b> <code>${fmt(signal.stopLoss)}</code>`,
      `⚖️ <b>نسبة المخاطرة للعائد (RRR):</b> <code>1 : ${signal.rrr.toFixed(2)}</code>`,
      `📐 <b>الإعداد:</b> ${signal.setupLabelAr}`,
      `━━━━━━━━━━━━━━━━━━`,
      `🤖 <i>@${BOT_USERNAME} • تنفيذ مباشر عند وصول السعر للمنطقة</i>`,
    ].join("\n");
    return this.sendRawMessage(text, "DIRECT_ENTRY", signal.id);
  }

  public async sendOutcomeAlert(
    signal: TradeSignal,
    outcome: "TP_HIT" | "SL_HIT" | "WARNING",
    detail?: string
  ) {
    const fmt = (v: number) => this.formatPrice(v, signal.symbol);
    const closePrice = signal.exitPrice ?? (outcome === "TP_HIT" ? signal.takeProfit : signal.stopLoss);
    let text = "";
    if (outcome === "TP_HIT") {
      text = [
        `🎯✅ <b>ضربت هدف! (Take Profit Hit) — ${signal.symbol}</b>`,
        `الاتجاه: ${signal.direction === "BUY" ? "شراء ▲" : "بيع ▼"}`,
        `سعر الدخول: <code>${fmt(signal.entryPrice)}</code> ← الهدف: <code>${fmt(closePrice)}</code>`,
        `النتيجة: <b>+${signal.rrr.toFixed(2)}R</b>`,
        `🤖 <i>@${BOT_USERNAME} • إغلاق بربح</i>`,
      ].join("\n");
    } else if (outcome === "SL_HIT") {
      text = [
        `🛑❌ <b>ضربت ستوب! (Stop Loss Hit) — ${signal.symbol}</b>`,
        `الاتجاه: ${signal.direction === "BUY" ? "شراء ▲" : "بيع ▼"}`,
        `سعر الدخول: <code>${fmt(signal.entryPrice)}</code> ← الستوب: <code>${fmt(closePrice)}</code>`,
        `النتيجة: <b>-1.00R</b>`,
        `🤖 <i>@${BOT_USERNAME} • تفعيل وقف الخسارة</i>`,
      ].join("\n");
    } else {
      text = [
        `⚠️ <b>إشارة تحذير إدارة الصفقة (Warning Signal)</b> — <b>${signal.symbol}</b>`,
        `الصفقة الحالية: ${signal.direction === "BUY" ? "شراء ▲" : "بيع ▼"} عند <code>${fmt(signal.entryPrice)}</code>`,
        `التنبيه: ${detail || "ظهور زخم معاكس على تدفق الطلبات — راجع تأمين الصفقة أو الإغلاق"}`,
      ].join("\n");
    }
    return this.sendRawMessage(text, outcome, signal.id);
  }

  public async sendTestMessage() {
    const text = [
      `✅ <b>تم ربط بوت AtlasGold Order Flow بنجاح</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `🤖 البوت: @${BOT_USERNAME}`,
      `🆔 معرف المحادثة: <code>${this.getChatId()}</code>`,
      `📘 الاستراتيجية: <b>Order Flow & Volume Profile (Trader Dale)</b>`,
      `استخدم الأزرار أدناه في أي وقت لمعرفة أين وصل السعر أو لتفعيل/إيقاف البوت:`,
    ].join("\n");
    return this.sendRawMessage(text, "TEST", undefined, true);
  }

  private async answerCallbackQuery(callbackQueryId: string, label?: string): Promise<void> {
    const token = this.getBotToken();
    if (!token) return;
    try {
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callback_query_id: callbackQueryId,
          text: label,
        }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Ignore transient callback ack failure
    }
  }

  public async handleIncomingUpdate(
    update: TelegramUpdate,
    handlers?: TelegramCommandHandlers
  ): Promise<void> {
    const activeHandlers = handlers || this.commandHandlers;
    const authorizedChatId = this.getChatId();
    if (!activeHandlers || !authorizedChatId) return;

    let incomingChatId = "";
    let rawCmd = "";
    let callbackId: string | null = null;

    if (update.callback_query?.data) {
      incomingChatId = String(update.callback_query.message?.chat?.id ?? "");
      rawCmd = update.callback_query.data;
      callbackId = update.callback_query.id;
    } else if (update.message?.text) {
      incomingChatId = String(update.message.chat?.id ?? "");
      rawCmd = update.message.text.trim();
    }

    if (!incomingChatId || !rawCmd) return;
    if (incomingChatId !== authorizedChatId) {
      if (callbackId) {
        await this.answerCallbackQuery(callbackId, "غير مصرح لك بالتحكم في هذا البوت");
      }
      return;
    }

    if (callbackId) {
      await this.answerCallbackQuery(callbackId);
    }

    const cmd = rawCmd.toLowerCase().split("@")[0].trim();

    if (cmd === "cb:price" || cmd === "/price" || cmd === "السعر" || cmd === "وين السعر") {
      const report = activeHandlers.getPriceReport();
      await this.sendRawMessage(report, "COMMAND", undefined, true);
      return;
    }

    if (cmd === "cb:status" || cmd === "/status" || cmd === "الحالة") {
      const report = activeHandlers.getStatusReport();
      await this.sendRawMessage(report, "COMMAND", undefined, true);
      return;
    }

    if (cmd === "cb:resume" || cmd === "/resume" || cmd === "تشغيل" || cmd === "تفعيل") {
      activeHandlers.setBotEnabled(true);
      await this.sendRawMessage(
        "🟢 <b>تم تفعيل البوت بنجاح!</b>\nالبوت يراقب المناطق الآن وسيرسل إشارات <b>دخول مباشر</b> فور وصول السعر.",
        "COMMAND",
        undefined,
        true
      );
      return;
    }

    if (cmd === "cb:pause" || cmd === "/pause" || cmd === "ايقاف" || cmd === "إيقاف" || cmd === "توقف") {
      activeHandlers.setBotEnabled(false);
      await this.sendRawMessage(
        "⏸️ <b>تم إيقاف البوت مؤقتاً.</b>\nلن يرسل إشارات تلقائية حتى تضغط على <b>تفعيل البوت</b>.",
        "COMMAND",
        undefined,
        true
      );
      return;
    }

    if (cmd === "cb:scan" || cmd === "/scan" || cmd === "فحص") {
      const count = await activeHandlers.scanNow();
      await this.sendRawMessage(
        `🔎 <b>تم إتمام الفحص الفوري للسوق</b>\nعدد الصفقات/المناطق المرصودة: <code>${count}</code>`,
        "COMMAND",
        undefined,
        true
      );
      return;
    }

    // Default /start /menu /help
    const welcome = [
      `🤖 <b>لوحة تحكم بوت AtlasGold Order Flow</b>`,
      `حالة البوت الآن: ${activeHandlers.isBotEnabled() ? "🟢 <b>مفعّل</b>" : "⏸️ <b>متوقف مؤقتاً</b>"}`,
      `━━━━━━━━━━━━━━━━━━`,
      `الأوامر المتاحة:`,
      `/price — أين وصل السعر وأقرب منطقة دخول`,
      `/status — حالة البوت والصفقات النشطة`,
      `/resume — تفعيل البوت`,
      `/pause — إيقاف البوت مؤقتاً`,
      `/scan — فحص الصفقات الآن`,
    ].join("\n");
    await this.sendRawMessage(welcome, "COMMAND", undefined, true);
  }

  public startPolling(handlers: TelegramCommandHandlers): void {
    this.commandHandlers = handlers;
    if (this.pollingActive) return;
    this.pollingActive = true;

    const tick = async () => {
      if (!this.pollingActive) return;
      const token = this.getBotToken();
      const chatId = this.getChatId();

      if (token && chatId) {
        try {
          const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${this.updateOffset}&timeout=2&allowed_updates=${encodeURIComponent(JSON.stringify(["message", "callback_query"]))}`;
          const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
          if (resp.ok) {
            const data = (await resp.json()) as {
              ok: boolean;
              result?: TelegramUpdate[];
            };
            if (data.ok && Array.isArray(data.result)) {
              for (const upd of data.result) {
                this.updateOffset = Math.max(this.updateOffset, upd.update_id + 1);
                await this.handleIncomingUpdate(upd, handlers);
              }
            }
          }
        } catch {
          // Retry gracefully on next cycle
        }
      }

      if (this.pollingActive) {
        this.pollTimeout = setTimeout(() => {
          void tick();
        }, 3500);
      }
    };

    void tick();
  }
}

export const telegramService = new TelegramService();
