import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import RefreshIcon from "@mui/icons-material/Refresh";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import api from "../../services/axios";
import DiscountDrawer from "./DiscountDrawer";
import PackagePayments from "./PackagePayments";
import RemindButton from "./RemindButton";

const METHODS = [
  { value: "CASH", label: "Naqd" },
  { value: "CARD", label: "Karta" },
  { value: "TRANSFER", label: "O'tkazma" },
];
const METHOD_LABEL = Object.fromEntries(METHODS.map((m) => [m.value, m.label]));

const money = (n) => `${Number(n || 0).toLocaleString("ru-RU")} so'm`;
const tashkentDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tashkent" });
const fmtDateTime = (iso) =>
  new Date(iso).toLocaleString("ru-RU", {
    timeZone: "Asia/Tashkent",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const errText = (e, fallback) => {
  const m = e?.response?.data?.message;
  return Array.isArray(m) ? m.join(", ") : m || fallback;
};

const discountValue = (d) =>
  d.type === "PERCENT" ? `${Number(d.value)}%` : money(d.value);

const ddmm = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const OY = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const oyNomi = (m) => (m ? OY[Number(m.slice(5, 7)) - 1] : "");

function statusOf(r) {
  // Hali birorta haqiqiy darsga kelmagan (faqat qo'shilgan yoki probniy) — bu oy uchun to'lov yo'q
  if (r.join_pending && r.due <= 0) return { text: "Probniy / hali kelmagan", cls: "bg-sky-100 text-sky-700" };
  // O'tgan oydan o'tgan pul to'liq qoplagan bo'lsa — to'langan
  if (r.due <= 0 && r.carry_in > 0) return { text: "To'langan", cls: "bg-green-100 text-green-700" };
  if (r.due <= 0) return { text: "Bepul", cls: "bg-gray-100 text-gray-600" };
  if (r.debt <= 0) return { text: "To'langan", cls: "bg-green-100 text-green-700" };
  if (r.paid > 0) return { text: "Qisman", cls: "bg-amber-100 text-amber-700" };
  return { text: "To'lanmagan", cls: "bg-red-100 text-red-600" };
}

const inputCls =
  "w-full border border-gray-200 dark:border-slate-700 rounded-lg px-3 py-2.5 text-sm text-gray-800 dark:text-slate-50 dark:bg-slate-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1f39a1]/30 focus:border-[#1f39a1] transition-all duration-200";

export default function Payments() {
  const [groups, setGroups] = useState([]);
  const [groupId, setGroupId] = useState("");
  // Bosh sahifadan kelganda: /payments?group=ID&month=YYYY-MM
  const [month, setMonth] = useState(() => {
    const m = new URLSearchParams(window.location.search).get("month");
    return m && /^\d{4}-\d{2}$/.test(m) ? m : tashkentDay().slice(0, 7);
  });
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [search, setSearch] = useState("");

  const [toast, setToast] = useState({ show: false, message: "", type: "success" });

  // To'lov qo'shish
  const [payFor, setPayFor] = useState(null);
  const [form, setForm] = useState({ amount: "", method: "CASH", paid_at: tashkentDay(), note: "" });
  const [saving, setSaving] = useState(false);

  // Bekor qilish
  const [cancelFor, setCancelFor] = useState(null);
  const [reason, setReason] = useState("");

  // Chegirmalar (tanlangan guruh bo'yicha)
  const [discounts, setDiscounts] = useState([]);
  const [discFor, setDiscFor] = useState(null);

  const showToast = (message, type = "success") => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast((p) => ({ ...p, show: false })), 3000);
  };

  // Guruhlar va ruxsat
  useEffect(() => {
    (async () => {
      try {
        const res = await api.get("/groups/all");
        const d = res.data?.data;
        const list = Array.isArray(d) ? d : (d?.data ?? d?.items ?? d?.groups ?? []);
        setGroups(list);
        const want = new URLSearchParams(window.location.search).get("group");
        if (want && list.some((g) => String(g.id) === want)) setGroupId(want);
        else if (list.length) setGroupId(String(list[0].id));
      } catch (e) {
        showToast(errText(e, "Guruhlarni yuklashda xatolik"), "error");
      }
      try {
        const res = await api.get("/finance/access");
        setIsOwner(res.data?.data?.is_owner === true);
      } catch {
        setIsOwner(false);
      }
    })();
  }, []);

  const selectedGroup = groups.find((g) => String(g.id) === String(groupId));
  const isPackage = selectedGroup?.course_billing_type === "PACKAGE";

  const load = useCallback(async () => {
    if (!groupId || isPackage || !/^\d{4}-\d{2}$/.test(month)) return;
    setLoading(true);
    const [charges, disc] = await Promise.allSettled([
      api.get("/finance/charges", { params: { group_id: groupId, month } }),
      api.get("/finance/discounts", { params: { group_id: groupId } }),
    ]);
    if (charges.status === "fulfilled") {
      setRows(charges.value.data?.data ?? []);
    } else {
      setRows([]);
      showToast(errText(charges.reason, "To'lovlarni yuklashda xatolik"), "error");
    }
    if (disc.status === "fulfilled") {
      setDiscounts(disc.value.data?.data ?? []);
    } else {
      setDiscounts([]);
      showToast(errText(disc.reason, "Chegirmalarni yuklashda xatolik"), "error");
    }
    setLoading(false);
  }, [groupId, month, isPackage]);

  useEffect(() => {
    setExpanded(null);
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => !q || r.student.full_name.toLowerCase().includes(q));
  }, [rows, search]);

  const totals = useMemo(
    () => ({
      paid: rows.reduce((s, r) => s + r.paid, 0),
      debt: rows.reduce((s, r) => s + r.debt, 0),
      debtors: rows.filter((r) => r.debt > 0).length,
    }),
    [rows],
  );

  // O'quvchi bo'yicha chegirmalar (eng yangisi birinchi)
  const discountsByStudent = useMemo(() => {
    const map = new Map();
    for (const d of discounts) {
      if (!map.has(d.student_id)) map.set(d.student_id, []);
      map.get(d.student_id).push(d);
    }
    return map;
  }, [discounts]);

  const openDiscount = (row) => setDiscFor(row);
  const closeDiscount = () => setDiscFor(null);

  const cancelDiscount = async (d) => {
    const text = `${d.student?.full_name || "O'quvchi"}: ${discountValue(d)} chegirma bekor qilinsinmi?`;
    if (!window.confirm(text)) return;
    setSaving(true);
    try {
      await api.patch(`/finance/discounts/${d.id}/cancel`);
      showToast("Chegirma bekor qilindi");
      await load();
    } catch (e) {
      showToast(errText(e, "Chegirmani bekor qilishda xatolik"), "error");
    } finally {
      setSaving(false);
    }
  };

  const openPay = (row) => {
    setPayFor(row);
    setForm({ amount: String(row.debt), method: "CASH", paid_at: tashkentDay(), note: "" });
  };
  const closePay = () => setPayFor(null);

  const savePayment = async () => {
    const amount = Number(form.amount);
    if (!Number.isInteger(amount) || amount < 1) {
      showToast("Summa butun son bo'lishi kerak", "error");
      return;
    }
    setSaving(true);
    try {
      await api.post("/finance/payments", {
        student_id: payFor.student.id,
        group_id: Number(groupId),
        month,
        amount,
        method: form.method,
        paid_at: form.paid_at || undefined,
        note: form.note.trim() || undefined,
      });
      showToast("To'lov saqlandi");
      closePay();
      await load();
    } catch (e) {
      showToast(errText(e, "To'lovni saqlashda xatolik"), "error");
    } finally {
      setSaving(false);
    }
  };

  const doCancel = async () => {
    if (!reason.trim()) return;
    setSaving(true);
    try {
      await api.patch(`/finance/payments/${cancelFor.id}/cancel`, { reason: reason.trim() });
      showToast("To'lov bekor qilindi");
      setCancelFor(null);
      setReason("");
      await load();
    } catch (e) {
      showToast(errText(e, "Bekor qilishda xatolik"), "error");
    } finally {
      setSaving(false);
    }
  };

  const monthLabel = rows.length || month ? month : "";

  return (
    <div className="relative">
      {toast.show && (
        <div
          className={`fixed top-5 right-5 z-[100] px-4 py-3 rounded-lg shadow-lg text-white text-sm font-medium ${
            toast.type === "success" ? "bg-green-600" : "bg-red-600"
          }`}
        >
          {toast.type === "success" ? "✅" : "❌"} {toast.message}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-sm p-6">
        {/* Sarlavha va filtrlar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-gray-800 dark:text-blue-400">To'lovlar</h2>
            <button
              onClick={load}
              className="text-gray-400 hover:text-[#1f39a1] transition-colors"
              title="Yangilash"
            >
              <RefreshIcon className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <select
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              className={`${inputCls} sm:w-56`}
            >
              {groups.length === 0 && <option value="">Guruh yo'q</option>}
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            {!isPackage && (
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className={`${inputCls} sm:w-44`}
              />
            )}
            <input
              type="text"
              placeholder="O'quvchi qidirish..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${inputCls} sm:w-52`}
            />
          </div>
        </div>

        {isPackage ? (
          <PackagePayments group={selectedGroup} isOwner={isOwner} search={search} showToast={showToast} />
        ) : (
        <>
        {/* Umumiy ko'rsatkichlar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
          <div className="rounded-xl border border-gray-100 dark:border-slate-800 px-4 py-3 bg-green-50/60 dark:bg-slate-800">
            <p className="text-xs text-gray-500 dark:text-slate-400">Tushgan ({monthLabel})</p>
            <p className="text-lg font-semibold text-green-700 dark:text-green-400">{money(totals.paid)}</p>
          </div>
          <div className="rounded-xl border border-gray-100 dark:border-slate-800 px-4 py-3 bg-red-50/60 dark:bg-slate-800">
            <p className="text-xs text-gray-500 dark:text-slate-400">Umumiy qarz</p>
            <p className="text-lg font-semibold text-red-600 dark:text-red-400">{money(totals.debt)}</p>
          </div>
          <div className="rounded-xl border border-gray-100 dark:border-slate-800 px-4 py-3 bg-[#f0f4ff] dark:bg-slate-800">
            <p className="text-xs text-gray-500 dark:text-slate-400">Qarzdorlar soni</p>
            <p className="text-lg font-semibold text-[#1f39a1] dark:text-blue-400">{totals.debtors}</p>
          </div>
        </div>

        {/* Jadval */}
        {loading ? (
          <div className="flex justify-center items-center h-40">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1f39a1]"></div>
          </div>
        ) : filtered.length === 0 ? (
          <p className="text-gray-400 text-sm text-center py-12">O'quvchilar topilmadi</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500 dark:text-slate-400 border-b border-gray-100 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">O'quvchi</th>
                  <th className="py-2 pr-3 font-medium">Narx</th>
                  <th className="py-2 pr-3 font-medium">Chegirma</th>
                  <th className="py-2 pr-3 font-medium">To'langan</th>
                  <th className="py-2 pr-3 font-medium">Qarz</th>
                  <th className="py-2 pr-3 font-medium">Holat</th>
                  <th className="py-2 font-medium text-right">Amal</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const st = statusOf(r);
                  const open = expanded === r.student.id;
                  const sDisc = discountsByStudent.get(r.student.id) || [];
                  const hasHistory =
                    r.payments.length > 0 || sDisc.length > 0 || r.credit > 0 || r.join_off > 0 || r.carry_in > 0 || r.carried_next > 0;
                  return (
                    <Fragment key={r.student.id}>
                      <tr className="border-b border-gray-50 dark:border-slate-800 hover:bg-[#f0f4ff]/60 dark:hover:bg-slate-800/60">
                        <td className="py-3 pr-3 text-gray-800 dark:text-slate-100 font-medium">
                          <button
                            className="flex items-center gap-1 text-left"
                            onClick={() => setExpanded(open ? null : r.student.id)}
                            disabled={!hasHistory}
                            title={hasHistory ? "To'lovlar va chegirmalar tarixi" : ""}
                          >
                            <ExpandMoreIcon
                              className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""} ${
                                hasHistory ? "text-gray-400" : "text-transparent"
                              }`}
                            />
                            {r.student.full_name}
                            {r.archived && (
                              <span className="ml-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 dark:bg-slate-800 dark:text-slate-400">
                                arxiv
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">{money(r.price)}</td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          {r.discount || r.credit || r.join_off || r.carry_in ? (
                            <>
                              {r.discount > 0 && <div>{money(r.discount)}</div>}
                              {r.credit > 0 && (
                                <div className="text-xs text-amber-600" title="O'tgan oydagi sababli darslar puli">
                                  Sababli: −{money(r.credit)}
                                </div>
                              )}
                              {r.join_off > 0 && r.join_pending && (
                                <div
                                  className="text-xs text-sky-600"
                                  title="Hali birorta oddiy darsga kelmagan. To'lov birinchi haqiqiy darsdan hisoblanadi"
                                >
                                  Hali kelmagan: −{money(r.join_off)}
                                </div>
                              )}
                              {r.join_off > 0 && !r.join_pending && (
                                <div
                                  className="text-xs text-purple-600"
                                  title={`${ddmm(r.join_date)} dan darsga kelgan: oydagi ${r.join_planned} ta darsdan ${r.join_left} tasi uchun to'laydi`}
                                >
                                  Kech qo'shildi ({r.join_left}/{r.join_planned} dars): −{money(r.join_off)}
                                </div>
                              )}
                              {r.carry_in > 0 && (
                                <div className="text-xs text-emerald-600" title="O'tgan oyda ortiqcha to'langan summa">
                                  {oyNomi(r.carry_from)}dan o'tgan: −{money(r.carry_in)}
                                </div>
                              )}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap text-green-700 dark:text-green-400">
                          {money(r.paid)}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap text-red-600 dark:text-red-400">
                          {r.debt ? (
                            money(r.debt)
                          ) : r.carried_next > 0 ? (
                            <span className="text-green-600 dark:text-green-400" title="Ortiqcha to'lov keyingi oy summasidan ayriladi">
                              Ortiqcha {money(r.carried_next)} → keyingi oyga o'tadi
                            </span>
                          ) : r.overpaid > 0 ? (
                            <span className="text-green-600 dark:text-green-400" title="To'langan summa shu oy to'lovidan ko'p">
                              Ortiqcha: {money(r.overpaid)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${st.cls}`}>{st.text}</span>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            {isOwner && (
                              <button
                                onClick={() => openDiscount(r)}
                                className="text-xs font-medium px-3 py-1.5 rounded-lg border border-[#1f39a1]/30 text-[#1f39a1] hover:bg-[#f0f4ff] dark:text-blue-400 dark:hover:bg-slate-800 transition-all"
                              >
                                Chegirma
                              </button>
                            )}
                            {r.debt > 0 && r.tg_linked && (
                              <RemindButton student={r.student} showToast={showToast} />
                            )}
                            {r.debt > 0 && (
                              <button
                                onClick={() => openPay(r)}
                                className="inline-flex items-center gap-1 bg-[#1f39a1] hover:bg-[#162870] text-white text-xs font-medium px-3 py-1.5 rounded-lg transition-all shadow-sm"
                              >
                                <AddIcon className="w-4 h-4" />
                                To'lov
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {open && (
                        <tr className="bg-gray-50/70 dark:bg-slate-800/50">
                          <td colSpan={7} className="px-6 py-3">
                            <div className="space-y-2">
                              {r.join_off > 0 && r.join_pending && (
                                <div className="text-xs bg-sky-50 dark:bg-slate-900 border border-sky-200 dark:border-slate-800 rounded-lg px-3 py-2 text-gray-700 dark:text-slate-200">
                                  <span className="font-semibold text-sky-600">Probniy / hali kelmagan</span> · {ddmm(r.join_date)} da
                                  qo'shilgan, hali birorta oddiy darsga kelmagan. To'lov birinchi haqiqiy darsdan hisoblanadi
                                </div>
                              )}
                              {r.join_off > 0 && !r.join_pending && (
                                <div className="text-xs bg-purple-50 dark:bg-slate-900 border border-purple-200 dark:border-slate-800 rounded-lg px-3 py-2 text-gray-700 dark:text-slate-200">
                                  <span className="font-semibold text-purple-600">Kech qo'shildi −{money(r.join_off)}</span> ·{" "}
                                  {ddmm(r.join_date)} dan darsga kelgan: oydagi {r.join_planned} ta darsdan {r.join_left} tasi uchun
                                  to'laydi
                                </div>
                              )}
                              {r.carry_in > 0 && (
                                <div className="text-xs bg-emerald-50 dark:bg-slate-900 border border-emerald-200 dark:border-slate-800 rounded-lg px-3 py-2 text-gray-700 dark:text-slate-200">
                                  <span className="font-semibold text-emerald-600">{oyNomi(r.carry_from)}dan o'tgan −{money(r.carry_in)}</span>{" "}
                                  · o'tgan oyda ortiqcha to'langan summa shu oy to'lovidan ayrildi
                                </div>
                              )}
                              {r.carried_next > 0 && (
                                <div className="text-xs bg-emerald-50 dark:bg-slate-900 border border-emerald-200 dark:border-slate-800 rounded-lg px-3 py-2 text-gray-700 dark:text-slate-200">
                                  <span className="font-semibold text-emerald-600">Ortiqcha {money(r.carried_next)}</span> · keyingi
                                  oy to'lovidan ayriladi
                                </div>
                              )}
                              {r.credit > 0 && (
                                <div className="text-xs bg-amber-50 dark:bg-slate-900 border border-amber-200 dark:border-slate-800 rounded-lg px-3 py-2 text-gray-700 dark:text-slate-200">
                                  <span className="font-semibold text-amber-600">Sababli darslar puli {money(r.credit)}</span>{" "}
                                  · {r.credit_from} oyidagi {r.credit_dates.length} ta sababli dars (
                                  {r.credit_dates.map(ddmm).join(", ")}) → shu oy to'lovidan ayrildi
                                </div>
                              )}
                              {sDisc.map((d) => {
                                const dCancelled = !!d.cancelled_at;
                                return (
                                  <div
                                    key={`d${d.id}`}
                                    className="flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs bg-[#f0f4ff] dark:bg-slate-900 border border-[#1f39a1]/10 dark:border-slate-800 rounded-lg px-3 py-2"
                                  >
                                    <div className={dCancelled ? "line-through text-gray-400" : "text-gray-700 dark:text-slate-200"}>
                                      <span className="font-semibold text-[#1f39a1] dark:text-blue-400">Chegirma {discountValue(d)}</span>{" "}
                                      · {d.from_month} — {d.to_month || "muddatsiz"} · {d.reason} ·{" "}
                                      {d.affects_salary
                                        ? d.teacher_amount != null
                                          ? `ustozga ${money(d.teacher_amount)}`
                                          : "ustoz oyligidan ham"
                                        : "markaz qoplaydi"}
                                    </div>
                                    <div className="text-gray-500 dark:text-slate-400">
                                      Berildi: {fmtDateTime(d.created_at)}
                                      {dCancelled && (
                                        <span className="text-red-500"> · Bekor qilingan: {fmtDateTime(d.cancelled_at)}</span>
                                      )}
                                    </div>
                                    {!dCancelled && isOwner && (
                                      <button
                                        onClick={() => cancelDiscount(d)}
                                        disabled={saving}
                                        className="text-red-500 hover:text-red-700 font-medium disabled:opacity-40"
                                      >
                                        Bekor qilish
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                              {r.payments.map((p) => {
                                const cancelled = !!p.cancelled_at;
                                return (
                                  <div
                                    key={p.id}
                                    className="flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 rounded-lg px-3 py-2"
                                  >
                                    <div className={cancelled ? "line-through text-gray-400" : "text-gray-700 dark:text-slate-200"}>
                                      <span className="font-semibold">{money(p.amount)}</span>{" "}
                                      · {METHOD_LABEL[p.method] || p.method} · to'lov sanasi {String(p.paid_at).slice(0, 10)}
                                      {p.note ? ` · ${p.note}` : ""}
                                    </div>
                                    <div className="text-gray-500 dark:text-slate-400">
                                      Kiritdi: <b>{p.created_by_name || `#${p.created_by}`}</b>, {fmtDateTime(p.created_at)}
                                      {cancelled && (
                                        <span className="text-red-500">
                                          {" "}· Bekor qilingan: {fmtDateTime(p.cancelled_at)} ({p.cancel_reason})
                                        </span>
                                      )}
                                    </div>
                                    {!cancelled && isOwner && (
                                      <button
                                        onClick={() => {
                                          setCancelFor(p);
                                          setReason("");
                                        }}
                                        className="text-red-500 hover:text-red-700 font-medium"
                                      >
                                        Bekor qilish
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        </>
        )}
      </div>

      {/* To'lov qo'shish paneli */}
      {payFor && <div className="fixed inset-0 bg-black/20 dark:bg-black/60 z-40" onClick={closePay} />}
      <div
        className={`fixed top-0 right-0 h-full w-96 max-w-full bg-white dark:bg-slate-900 shadow-2xl z-50 flex flex-col transition-transform duration-300 ease-in-out ${
          payFor ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-slate-800">
          <h3 className="font-semibold text-gray-800 dark:text-blue-400">To'lov qo'shish</h3>
          <button onClick={closePay} className="text-gray-400 hover:text-[#1f39a1]">
            <CloseIcon className="w-5 h-5" />
          </button>
        </div>

        {payFor && (
          <div className="flex-1 px-6 py-6 space-y-5 overflow-y-auto">
            <div className="rounded-lg bg-[#f0f4ff] dark:bg-slate-800 px-4 py-3 text-sm">
              <p className="font-medium text-gray-800 dark:text-slate-100">{payFor.student.full_name}</p>
              <p className="text-xs text-gray-500 dark:text-slate-400 mt-1">
                Oy: {month} · To'lanishi kerak: {money(payFor.due)} · Qarz: {money(payFor.debt)}
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-blue-400 mb-1.5">
                Summa (so'm) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                min="1"
                max={payFor.debt}
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-blue-400 mb-1.5">To'lov turi</label>
              <select
                value={form.method}
                onChange={(e) => setForm({ ...form, method: e.target.value })}
                className={inputCls}
              >
                {METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-blue-400 mb-1.5">To'lov sanasi</label>
              <input
                type="date"
                max={tashkentDay()}
                value={form.paid_at}
                onChange={(e) => setForm({ ...form, paid_at: e.target.value })}
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-blue-400 mb-1.5">Izoh</label>
              <input
                type="text"
                maxLength={300}
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                className={inputCls}
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-100 dark:border-slate-800">
          <button
            onClick={closePay}
            className="px-4 py-2 text-sm text-gray-600 dark:text-slate-400 font-medium rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800"
          >
            Bekor qilish
          </button>
          <button
            onClick={savePayment}
            disabled={!form.amount || saving}
            className="px-5 py-2 text-sm font-medium text-white bg-[#1f39a1] hover:bg-[#162870] rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed shadow-md"
          >
            {saving ? "Saqlanmoqda..." : "Saqlash"}
          </button>
        </div>
      </div>

      {/* Chegirma berish paneli (umumiy komponent) */}
      <DiscountDrawer
        student={discFor?.student ?? null}
        groupId={groupId}
        price={discFor?.price ?? 0}
        isPackage={false}
        defaultMonth={month}
        onClose={closeDiscount}
        onSaved={() => {
          closeDiscount();
          load();
        }}
        showToast={showToast}
      />

      {/* To'lovni bekor qilish oynasi */}
      {cancelFor && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 px-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-md p-6">
            <h3 className="font-semibold text-gray-800 dark:text-blue-400 mb-1">To'lovni bekor qilish</h3>
            <p className="text-xs text-gray-500 dark:text-slate-400 mb-4">
              {money(cancelFor.amount)} — to'lov o'chirilmaydi, "bekor qilingan" deb belgilanadi va jurnalga yoziladi.
            </p>
            <label className="block text-sm font-medium text-gray-700 dark:text-blue-400 mb-1.5">
              Sabab <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Masalan: xato summa kiritilgan"
              className={inputCls}
              autoFocus
            />
            <div className="flex justify-end gap-3 mt-5">
              <button
                onClick={() => setCancelFor(null)}
                className="px-4 py-2 text-sm text-gray-600 dark:text-slate-400 font-medium rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800"
              >
                Yopish
              </button>
              <button
                onClick={doCancel}
                disabled={!reason.trim() || saving}
                className="px-5 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {saving ? "..." : "Bekor qilish"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}