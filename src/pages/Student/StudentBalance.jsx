// Talabaning umumiy hisobi: barcha guruhlar bo'yicha oylar/paketlar, jami qarz va to'lovlar tarixi.
// Admin: url = `/finance/students/${id}/balance`; talaba o'zi: url = "/finance/my/balance".
// Hisob To'lovlar sahifasidagi bilan bir xil (backend o'sha hisobni qayta ishlatadi).
import { useEffect, useState } from "react";
import api from "../../services/axios";

const MONTHS = [
  "Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun",
  "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr",
];
const METHOD_LABEL = { CASH: "Naqd", CARD: "Karta", TRANSFER: "O'tkazma" };

const fmt = (n) => `${Math.round(Number(n) || 0).toLocaleString("ru-RU")} so'm`;
const monthLabel = (m) => {
  const [y, mm] = m.split("-").map(Number);
  return `${MONTHS[mm - 1]} ${y}`;
};
const keyLabel = (k) => (k?.startsWith("P") ? `${Number(k.slice(1))}-paket` : monthLabel(k));
const fmtDate = (iso) => {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
};

function Total({ label, value, tone }) {
  const tones = {
    blue: "bg-[#f0f4ff] text-[#1f39a1] dark:bg-slate-800 dark:text-blue-300",
    green: "bg-green-50 text-green-700 dark:bg-slate-800 dark:text-green-400",
    red: "bg-red-50 text-red-600 dark:bg-slate-800 dark:text-red-400",
    gray: "bg-gray-50 text-gray-600 dark:bg-slate-800 dark:text-gray-300",
  };
  return (
    <div className={`rounded-xl px-4 py-3 ${tones[tone]}`}>
      <p className="text-xs opacity-80">{label}</p>
      <p className="text-base font-bold mt-0.5 whitespace-nowrap">{value}</p>
    </div>
  );
}

function Status({ item }) {
  if (item.debt > 0) return <span className="text-red-600 dark:text-red-400 font-semibold">{fmt(item.debt)}</span>;
  if (item.started === false && item.paid > 0) return <span className="text-blue-600">oldindan</span>;
  if (item.overpaid > 0) return <span className="text-blue-600">+{fmt(item.overpaid)}</span>;
  return <span className="text-green-600 dark:text-green-400">to'langan</span>;
}

export default function StudentBalance({ url, showAdmin = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    api
      .get(url)
      .then((res) => alive && setData(res.data?.data ?? null))
      .catch((e) => {
        const m = e?.response?.data?.message;
        if (alive) setError((Array.isArray(m) ? m.join(", ") : m) || "Hisobni yuklab bo'lmadi");
      });
    return () => {
      alive = false;
    };
  }, [url]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-sm text-gray-400">Yuklanmoqda...</p>;

  const t = data.totals;
  return (
    <div className="space-y-4">
      {/* Jami */}
      <div className="grid grid-cols-2 gap-2">
        <Total label="To'lanishi kerak" value={fmt(t.due)} tone="blue" />
        <Total label="To'langan" value={fmt(t.paid)} tone="green" />
        <Total label="Qarz" value={fmt(t.debt)} tone={t.debt > 0 ? "red" : "gray"} />
        <Total label="Ortiqcha / oldindan" value={fmt(t.overpaid)} tone="gray" />
      </div>

      {data.groups.length === 0 && <p className="text-sm text-gray-400">Hisoblar yo'q</p>}

      {/* Guruhlar bo'yicha */}
      {data.groups.map((g) => {
        const rows = g.billing_type === "PACKAGE" ? g.packages : g.months;
        return (
          <div key={g.group.id} className="border border-gray-100 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-2.5 bg-gray-50 dark:bg-slate-800/60">
              <span className="text-sm font-semibold text-[#1f39a1] dark:text-blue-300">{g.group.name}</span>
              <span className="text-xs text-gray-500">
                {g.group.course} · {g.billing_type === "PACKAGE" ? "paket" : "oylik"}
              </span>
              {g.archived && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-200 text-gray-600">arxiv</span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-gray-400 border-b border-gray-100 dark:border-slate-800">
                    <th className="px-4 py-2 font-medium">{g.billing_type === "PACKAGE" ? "Paket" : "Oy"}</th>
                    <th className="px-3 py-2 font-medium text-right">Narx</th>
                    <th className="px-3 py-2 font-medium text-right">To'langan</th>
                    <th className="px-4 py-2 font-medium text-right">Qarz</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-slate-800 text-[#4a5568] dark:text-gray-200">
                  {rows.map((r) => (
                    <tr key={r.key ?? r.month}>
                      <td className="px-4 py-2 whitespace-nowrap">
                        {r.key ? `${r.no}-paket` : monthLabel(r.month)}
                        {r.key && (
                          <span className="ml-1.5 text-xs text-gray-400">
                            {r.used}/{r.per_package} dars
                          </span>
                        )}
                        {(r.discount > 0 || r.credit > 0 || r.join_off > 0 || r.carry_in > 0) && (
                          <span className="block text-[11px] text-gray-400">
                            {[
                              r.discount > 0 && `chegirma ${fmt(r.discount)}`,
                              r.credit > 0 && `sababli darslar −${fmt(r.credit)}`,
                              r.join_off > 0 &&
                                (r.join_pending
                                  ? `probniy / hali kelmagan −${fmt(r.join_off)}`
                                  : `kech qo'shildi (${r.join_left}/${r.join_planned} dars) −${fmt(r.join_off)}`),
                              r.carry_in > 0 && `o'tgan oydan o'tgan −${fmt(r.carry_in)}`,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        )}
                        {r.carried_next > 0 && (
                          <span className="block text-[11px] text-emerald-600">
                            ortiqcha {fmt(r.carried_next)} keyingi oyga o'tadi
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {r.started === false ? "—" : fmt(r.due)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">{fmt(r.paid)}</td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <Status item={r} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {/* To'lovlar tarixi */}
      <div>
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">To'lovlar tarixi</p>
        {data.payments.length === 0 ? (
          <p className="text-sm text-gray-400">To'lovlar yo'q</p>
        ) : (
          <div className="border border-gray-100 dark:border-slate-800 rounded-xl divide-y divide-gray-50 dark:divide-slate-800">
            {data.payments.map((p) => (
              <div
                key={p.id}
                className={`flex items-center justify-between gap-3 px-4 py-2.5 text-sm ${p.cancelled ? "opacity-50" : ""}`}
              >
                <div>
                  <span className={`font-semibold ${p.cancelled ? "line-through" : "text-[#4a5568] dark:text-gray-200"}`}>
                    {fmt(p.amount)}
                  </span>
                  <span className="text-xs text-gray-400 ml-2">
                    {p.group} · {keyLabel(p.key)} · {METHOD_LABEL[p.method] ?? p.method}
                  </span>
                  {showAdmin && (p.created_by_name || p.note) && (
                    <span className="block text-[11px] text-gray-400">
                      {p.created_by_name}
                      {p.note ? ` — ${p.note}` : ""}
                    </span>
                  )}
                </div>
                <div className="text-right text-xs text-gray-500 whitespace-nowrap">
                  {fmtDate(p.paid_at)}
                  {p.cancelled && <span className="block text-red-500">bekor qilingan</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
