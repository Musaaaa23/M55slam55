import React from "react";
import { BookOpen, ExternalLink, X } from "lucide-react";

interface StrategyGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export const StrategyGuideModal: React.FC<StrategyGuideModalProps> = ({
  open,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-[#111827] border border-slate-700 rounded-lg max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-slate-100">
              ملخص قواعد استراتيجية الكتاب (Trader Dale — Order Flow Trading Setups)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs leading-relaxed text-slate-300">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-[#0B0F17] border border-slate-800 rounded p-3.5 space-y-1.5">
              <div className="text-amber-400 font-semibold">
                أولاً: الإعدادات الرئيسية الأربعة (30m)
              </div>
              <p>
                <strong>1. تجمعات الفوليوم (Volume Clusters):</strong> عُقد فوليوم ثقيلة تتشكّل داخل موجة اتجاه قوية أو داخل ذيل رفض سعري حاد.
              </p>
              <p>
                <strong>2. تعدد نقاط الحجم القصوى (Multiple HVNs):</strong> تطابق أعلى مستوى حجم بين شمعتين أو ثلاث متجاورة على نفس السعر.
              </p>
              <p>
                <strong>3. فلتر الصفقات الضخمة (Trades Filter):</strong> رصد دخول صفقات مؤسسية مفردة تفوق الحد المعتاد للأداة.
              </p>
              <p>
                <strong>4. الاختلالات المتكدسة (Stacked Imbalances):</strong> 3 مستويات أو أكثر متتالية بنسبة اختلال 300%+ (Bid vs Ask قطرياً).
              </p>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded p-3.5 space-y-1.5">
              <div className="text-sky-400 font-semibold">
                ثانياً: تأكيدات الدخول الأربعة (5m و 1m)
              </div>
              <p>
                <strong>1. الأوامر الحدية الكبيرة (Big Limit Orders):</strong> جدار سيولة معلق واضح في دفتر الأوامر عند مستوى المنطقة.
              </p>
              <p>
                <strong>2. الامتصاص (Absorption):</strong> تداول كثيف في جانبي Bid و Ask مع فشل السعر في كسر المستوى.
              </p>
              <p>
                <strong>3. أوامر السوق العدوانية والدلتا:</strong> انقلاب دلتا شمعة 5m لصالح الاتجاه المتوقع مع اختلالات نشطة.
              </p>
              <p>
                <strong>4. دايفرجنس الدلتا التراكمية 1m:</strong> قاع سعري أقل مقابل قاع دلتا أعلى للشراء (والعكس للبيع).
              </p>
            </div>
          </div>

          <div className="bg-[#0B0F17] border border-slate-800 rounded p-3.5 space-y-1.5">
            <div className="text-emerald-400 font-semibold">
              ثالثاً: قواعد وقف الخسارة (SL) والأهداف (TP) وإدارة المخاطرة
            </div>
            <p>
              • <strong>قاعدة اللمسة الأولى والابتعاد:</strong> يشترط ابتعاد السعر بمقدار شمعتين على الأقل بعد تكوّن المنطقة، ولا يتم التداول إلا على إعادة الاختبار الأولى فقط.
            </p>
            <p>
              • <strong>وضع الستوب لوز (SL):</strong> يوضع خلف منطقة الفوليوم الثقيل داخل منطقة الفوليوم المنخفض (LVN)، وبما يتراوح بين <strong>10% إلى 20% من متوسط المدى اليومي (Daily ATR)</strong> مع تجنّب وضعه قبل مستوى عمل غير مكتمل (Unfinished Business).
            </p>
            <p>
              • <strong>وضع الهدف (TP):</strong> يوضع قبل أقرب منطقة فوليوم مقابلة أو نقطة تحكم (POC) لضمان إغلاق الصفقة قبل ارتداد المؤسسات.
            </p>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-800 bg-[#0F1623] flex items-center justify-between">
          <a
            href="/assets/aistudio/Order_Flow_Trading_Setups_En_Arabe__1__f6815d1e.pdf"
            target="_blank"
            rel="noreferrer"
            className="text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            فتح ملف الكتاب الكامل (PDF)
          </a>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-100 cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
