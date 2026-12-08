import React, { useState, useMemo } from 'react';
import { useStore } from '../context/StoreContext';
import { AppHeader } from '../components/AppHeader';
import { BottomNav } from '../components/BottomNav';
import { exportAndSaveExcel, copyTransactionsToClipboard, ExportReportParams } from '../utils/excelExporter';
import { Transaction } from '../types';

const CATEGORY_COLORS: Record<string, string> = {
  Mercadería: '#2B7BBE',
  Abarrotes: '#EE754C',
  Lácteos: '#0284C7',
  Bebidas: '#2B7BBE',
  Refrescos: '#2B7BBE',
  Carnes: '#EF4444',
  'Verduras / Frutas': '#8EA838',
  Servicios: '#8B5CF6',
  'Servicio eléctrico local': '#8B5CF6',
  'Servicios (Luz/Agua)': '#8B5CF6',
  Alquiler: '#F97316',
  'Panadería fresca': '#EAB308',
  'Panadería / Snacks': '#EAB308',
  Snacks: '#8EA838',
  'Venta Rápida': '#2B7BBE',
  Otros: '#252524',
};

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function computeCategoryDonut(txs: Transaction[]) {
  const catMap: Record<string, number> = {};
  let total = 0;

  txs.forEach((tx) => {
    const cat = tx.category || 'Otros';
    catMap[cat] = (catMap[cat] || 0) + tx.amount;
    total += tx.amount;
  });

  const entries = Object.entries(catMap).sort((a, b) => b[1] - a[1]);
  const CIRCUMFERENCE = 238.7;
  let accumulatedOffset = 0;
  const donutCircles: Array<{ stroke: string; dash: string; offset: string }> = [];

  const breakdown = entries.map(([name, bs]) => {
    const pctNum = total > 0 ? (bs / total) * 100 : 0;
    const stroke = CATEGORY_COLORS[name] || '#2B7BBE';
    const dashLength = (pctNum / 100) * CIRCUMFERENCE;

    donutCircles.push({
      stroke,
      dash: `${dashLength.toFixed(1)} ${CIRCUMFERENCE}`,
      offset: `-${accumulatedOffset.toFixed(1)}`,
    });
    accumulatedOffset += dashLength;

    return {
      name,
      color: stroke,
      pct: Math.round(pctNum),
      bs,
    };
  });

  return { total, breakdown, donutCircles };
}

function computeTopProducts(ventas: Transaction[], topMode: 'ingresos' | 'unidades') {
  const prodMap: Record<string, { name: string; units: number; revenue: number; unitLabel: string }> = {};

  ventas.forEach((tx) => {
    if (tx.items && tx.items.length > 0) {
      tx.items.forEach((it) => {
        const key = (it.producto || 'Producto').trim();
        const normKey = key.toLowerCase();
        if (!prodMap[normKey]) {
          prodMap[normKey] = {
            name: key,
            units: 0,
            revenue: 0,
            unitLabel: it.unidad || 'ud',
          };
        }
        prodMap[normKey].units += it.cantidad || 1;
        prodMap[normKey].revenue += it.subtotal || (it.precioUnitario || 0) * (it.cantidad || 1);
      });
    } else {
      const cleanName = (tx.title || 'Venta de mostrador')
        .replace(/^\d+(?:[.,]\d+)?\s*(?:uds?\.?|kg\.?|l\.?)\s+/i, '')
        .trim();
      const normKey = cleanName.toLowerCase();
      if (!prodMap[normKey]) {
        prodMap[normKey] = {
          name: cleanName || tx.title || 'Venta de mostrador',
          units: 0,
          revenue: 0,
          unitLabel: 'ud',
        };
      }
      prodMap[normKey].units += tx.qty || 1;
      prodMap[normKey].revenue += tx.amount;
    }
  });

  return Object.values(prodMap).sort((a, b) =>
    topMode === 'ingresos' ? b.revenue - a.revenue : b.units - a.units
  );
}

export const ReportesScreen: React.FC = () => {
  const { transactions, products, storeInfo, user, showToast, setCurrentScreen } = useStore();

  const [activeTab, setActiveTab] = useState<'semana' | 'mes' | 'productos'>('mes');
  const [topMode, setTopMode] = useState<'ingresos' | 'unidades'>('ingresos');
  const [donutMode, setDonutMode] = useState<'ventas' | 'salidas'>('ventas');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [showExportModal, setShowExportModal] = useState<boolean>(false);

  const today = useMemo(() => new Date(), []);
  const [selectedMonthOffset, setSelectedMonthOffset] = useState<number>(0);

  const targetDate = useMemo(() => {
    return new Date(today.getFullYear(), today.getMonth() + selectedMonthOffset, 1);
  }, [today, selectedMonthOffset]);

  const monthYearStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`;
  const monthDisplayName = `${MONTH_NAMES[targetDate.getMonth()]} ${targetDate.getFullYear()}`;

  // 1. REAL MONTHLY TRANSACTIONS & STATS
  const monthTransactions = useMemo(() => {
    return transactions.filter((t) => t.date && t.date.startsWith(monthYearStr));
  }, [transactions, monthYearStr]);

  const monthlyStats = useMemo(() => {
    const ventas = monthTransactions.filter((t) => t.type === 'venta');
    const compras = monthTransactions.filter((t) => t.type === 'compra');
    const gastos = monthTransactions.filter((t) => t.type === 'gasto');
    const salidas = [...compras, ...gastos];

    const totalVentas = ventas.reduce((acc, t) => acc + t.amount, 0);
    const totalCompras = compras.reduce((acc, t) => acc + t.amount, 0);
    const totalGastosDirectos = gastos.reduce((acc, t) => acc + t.amount, 0);
    const totalSalidas = totalCompras + totalGastosDirectos;
    const gananciaNeta = totalVentas - totalSalidas;

    const promedioPorVenta = ventas.length > 0 ? totalVentas / ventas.length : 0;

    // Payment methods breakdown (Efectivo vs QR)
    const ventasQr = ventas
      .filter((t) => t.paymentMethod === 'qr' || t.paymentMethod === 'transferencia')
      .reduce((acc, t) => acc + t.amount, 0);
    const ventasEfectivo = totalVentas - ventasQr;
    const ventasFiado = ventas.filter((t) => t.title.toLowerCase().includes('fiado'));
    const totalFiado = ventasFiado.reduce((acc, t) => acc + t.amount, 0);

    // Previous month comparison
    const prevDate = new Date(targetDate.getFullYear(), targetDate.getMonth() - 1, 1);
    const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    const prevTotalVentas = transactions
      .filter((t) => t.date && t.date.startsWith(prevMonthStr) && t.type === 'venta')
      .reduce((acc, t) => acc + t.amount, 0);

    const diffPct =
      prevTotalVentas > 0
        ? ((totalVentas - prevTotalVentas) / prevTotalVentas) * 100
        : totalVentas > 0
        ? 100
        : 0;
    const diffPctLabel =
      prevTotalVentas === 0 && totalVentas === 0
        ? 'Sin ventas aún'
        : prevTotalVentas === 0
        ? 'Primer mes con ventas'
        : `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(0)}% vs. mes pasado`;

    // Weekly buckets inside the month
    const weekBuckets = [
      { label: '1-7', fullLabel: 'Del 1 al 7', min: 1, max: 7, total: 0 },
      { label: '8-14', fullLabel: 'Del 8 al 14', min: 8, max: 14, total: 0 },
      { label: '15-21', fullLabel: 'Del 15 al 21', min: 15, max: 21, total: 0 },
      { label: '22-28', fullLabel: 'Del 22 al 28', min: 22, max: 28, total: 0 },
      { label: '29-31', fullLabel: 'Del 29 al 31', min: 29, max: 31, total: 0 },
    ];

    ventas.forEach((tx) => {
      if (tx.date) {
        const day = parseInt(tx.date.split('-')[2], 10);
        const b = weekBuckets.find((w) => day >= w.min && day <= w.max);
        if (b) b.total += tx.amount;
      }
    });

    const maxWeekTotal = Math.max(...weekBuckets.map((w) => w.total), 1);
    const bestWeek = weekBuckets.reduce((best, cur) => (cur.total > best.total ? cur : best), weekBuckets[0]);

    const chartPoints = weekBuckets.map((w, idx) => ({
      shortLabel: w.label,
      fullLabel: w.fullLabel,
      val: w.total,
      isPeak: w.total > 0 && w.total === maxWeekTotal,
      x: 30 + idx * 62,
      y: totalVentas > 0 ? 110 - (w.total / maxWeekTotal) * 75 : 105,
    }));

    const svgPath = chartPoints.reduce(
      (acc, pt, idx) => (idx === 0 ? `M ${pt.x} ${pt.y}` : `${acc} L ${pt.x} ${pt.y}`),
      ''
    );
    const svgArea = `${svgPath} L ${chartPoints[chartPoints.length - 1].x} 120 L ${chartPoints[0].x} 120 Z`;

    return {
      txs: monthTransactions,
      totalVentas,
      totalCompras,
      totalGastosDirectos,
      totalGastos: totalSalidas,
      gananciaNeta,
      promedioPorVenta,
      ventasEfectivo,
      ventasQr,
      totalFiado,
      fiadoCount: ventasFiado.length,
      diffPctLabel,
      bestPeriodLabel: bestWeek.total > 0 ? `${bestWeek.fullLabel} (Bs. ${bestWeek.total.toFixed(2)})` : null,
      chartPoints,
      svgPath,
      svgArea,
      ventasDonut: computeCategoryDonut(ventas),
      salidasDonut: computeCategoryDonut(salidas),
      topList: computeTopProducts(ventas, topMode),
      salesCount: ventas.length,
      comprasCount: compras.length,
      gastosCount: gastos.length,
    };
  }, [monthTransactions, targetDate, transactions, topMode]);

  // 2. REAL WEEKLY STATS (Current 7 Days: Lun - Dom)
  const weeklyStats = useMemo(() => {
    const now = new Date();
    const currentDay = now.getDay();
    const mondayOffset = currentDay === 0 ? -6 : 1 - currentDay;

    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);

    const days = [
      { short: 'Lun', full: 'Lunes' },
      { short: 'Mar', full: 'Martes' },
      { short: 'Mié', full: 'Miércoles' },
      { short: 'Jue', full: 'Jueves' },
      { short: 'Vie', full: 'Viernes' },
      { short: 'Sáb', full: 'Sábado' },
      { short: 'Dom', full: 'Domingo' },
    ];

    const daysData = days.map((dInfo, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return {
        short: dInfo.short,
        full: dInfo.full,
        date: iso,
        ventas: 0,
      };
    });

    const weekDates = new Set(daysData.map((d) => d.date));
    const weekTxs = transactions.filter((t) => t.date && weekDates.has(t.date));

    const ventas = weekTxs.filter((t) => t.type === 'venta');
    const compras = weekTxs.filter((t) => t.type === 'compra');
    const gastos = weekTxs.filter((t) => t.type === 'gasto');
    const salidas = [...compras, ...gastos];

    ventas.forEach((tx) => {
      const dObj = daysData.find((d) => d.date === tx.date);
      if (dObj) dObj.ventas += tx.amount;
    });

    const totalVentas = ventas.reduce((acc, t) => acc + t.amount, 0);
    const totalCompras = compras.reduce((acc, t) => acc + t.amount, 0);
    const totalGastosDirectos = gastos.reduce((acc, t) => acc + t.amount, 0);
    const totalSalidas = totalCompras + totalGastosDirectos;
    const gananciaNeta = totalVentas - totalSalidas;
    const promedioPorVenta = ventas.length > 0 ? totalVentas / ventas.length : 0;

    const ventasQr = ventas
      .filter((t) => t.paymentMethod === 'qr' || t.paymentMethod === 'transferencia')
      .reduce((acc, t) => acc + t.amount, 0);
    const ventasEfectivo = totalVentas - ventasQr;
    const ventasFiado = ventas.filter((t) => t.title.toLowerCase().includes('fiado'));
    const totalFiado = ventasFiado.reduce((acc, t) => acc + t.amount, 0);

    const maxDayVal = Math.max(...daysData.map((d) => d.ventas), 1);
    const bestDay = daysData.reduce((best, cur) => (cur.ventas > best.ventas ? cur : best), daysData[0]);

    const chartPoints = daysData.map((d, idx) => ({
      shortLabel: d.short,
      fullLabel: d.full,
      val: d.ventas,
      isPeak: d.ventas > 0 && d.ventas === maxDayVal,
      x: 20 + idx * 45,
      y: totalVentas > 0 ? 110 - (d.ventas / maxDayVal) * 75 : 105,
    }));

    const svgPath = chartPoints.reduce(
      (acc, pt, idx) => (idx === 0 ? `M ${pt.x} ${pt.y}` : `${acc} L ${pt.x} ${pt.y}`),
      ''
    );
    const svgArea = `${svgPath} L ${chartPoints[chartPoints.length - 1].x} 120 L ${chartPoints[0].x} 120 Z`;

    return {
      txs: weekTxs,
      totalVentas,
      totalCompras,
      totalGastosDirectos,
      totalGastos: totalSalidas,
      gananciaNeta,
      promedioPorVenta,
      ventasEfectivo,
      ventasQr,
      totalFiado,
      fiadoCount: ventasFiado.length,
      diffPctLabel: 'Semana en curso (Lun-Dom)',
      bestPeriodLabel: bestDay.ventas > 0 ? `${bestDay.full} (Bs. ${bestDay.ventas.toFixed(2)})` : null,
      chartPoints,
      svgPath,
      svgArea,
      ventasDonut: computeCategoryDonut(ventas),
      salidasDonut: computeCategoryDonut(salidas),
      topList: computeTopProducts(ventas, topMode),
      salesCount: ventas.length,
      comprasCount: compras.length,
      gastosCount: gastos.length,
    };
  }, [transactions, topMode]);

  const activeStats = activeTab === 'semana' ? weeklyStats : monthlyStats;
  const activeDonut = donutMode === 'ventas' ? activeStats.ventasDonut : activeStats.salidasDonut;
  const lowStockProducts = useMemo(
    () => products.filter((p) => p.stock <= p.minStock),
    [products]
  );

  // Plain-language health summary for everyday shopkeepers
  const plainSummary = useMemo(() => {
    if (activeStats.totalVentas === 0 && activeStats.totalGastos === 0) {
      return {
        tone: 'neutral' as const,
        icon: 'info',
        title: 'Todavía no hay movimientos aquí',
        message: 'Cuando registres tus ventas, compras o gastos, aquí te explicaremos en palabras sencillas cuánto ganaste.',
      };
    }

    if (activeStats.gananciaNeta > 0) {
      const margen = activeStats.totalVentas > 0
        ? Math.round((activeStats.gananciaNeta / activeStats.totalVentas) * 100)
        : 0;
      return {
        tone: 'positive' as const,
        icon: 'thumb_up',
        title: '¡Tu negocio va dejando ganancia!',
        message: `Vendiste Bs. ${activeStats.totalVentas.toFixed(2)} y gastaste Bs. ${activeStats.totalGastos.toFixed(2)}. Te quedan Bs. ${activeStats.gananciaNeta.toFixed(2)} libres (de cada Bs. 100 que entran, te quedan Bs. ${margen}).`,
      };
    }

    if (activeStats.gananciaNeta === 0) {
      return {
        tone: 'neutral' as const,
        icon: 'balance',
        title: 'Estás empatado (ni ganancia ni pérdida)',
        message: `Lo que vendiste (Bs. ${activeStats.totalVentas.toFixed(2)}) alcanzó justo para cubrir tus compras y gastos del período.`,
      };
    }

    const faltante = Math.abs(activeStats.gananciaNeta);
    const motivo =
      activeStats.totalCompras > activeStats.totalGastosDirectos
        ? 'porque invertiste en surtir mercadería (que luego recuperarás al venderla)'
        : 'porque los gastos del local superaron a las ventas registradas';

    return {
      tone: 'warning' as const,
      icon: 'lightbulb',
      title: `Salieron Bs. ${faltante.toFixed(2)} más de lo que entró`,
      message: `Esto pasó principalmente ${motivo}. Sigue anotando todas tus ventas para ver cómo sube tu saldo.`,
    };
  }, [activeStats]);

  const getExportParams = (): ExportReportParams => {
    const period = activeTab === 'semana' ? 'Esta Semana (Lun-Dom)' : monthDisplayName;
    return {
      title: 'Informe Contable y Balance',
      storeName: storeInfo?.name || user?.storeName || 'Mi Negocio',
      ownerName: storeInfo?.owner || user?.name || 'Administrador',
      periodLabel: period,
      transactions: activeStats.txs,
      summary: {
        totalIngresos: activeStats.totalVentas,
        totalGastos: activeStats.totalGastos,
        balanceNeto: activeStats.gananciaNeta,
      },
    };
  };

  const handleDownloadCsv = async () => {
    setIsExporting(true);
    const res = await exportAndSaveExcel(getExportParams(), 'csv');
    setIsExporting(false);
    showToast(res.message, res.success ? 'success' : 'warning');
  };

  const handleDownloadXls = async () => {
    setIsExporting(true);
    const res = await exportAndSaveExcel(getExportParams(), 'xls');
    setIsExporting(false);
    showToast(res.message, res.success ? 'success' : 'warning');
  };

  const handleCopyTable = async () => {
    const res = await copyTransactionsToClipboard(getExportParams());
    showToast(res.message, res.success ? 'success' : 'warning');
  };

  return (
    <div className="bg-[#F6F8FA] dark:bg-[#13171D] text-[#252524] dark:text-stone-100 min-h-screen flex flex-col pb-28 select-none transition-colors">
      <AppHeader title="Reportes" />

      <main className="flex-1 max-w-md mx-auto w-full px-4 pt-3 space-y-3.5">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('mes')}
            className={`px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer ${
              activeTab === 'mes'
                ? 'bg-[#B0CC5D] text-slate-950 shadow-xs ring-2 ring-[#B0CC5D]/30'
                : 'bg-white dark:bg-[#1A1F26] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
            }`}
          >
            Mensual
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('semana')}
            className={`px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer ${
              activeTab === 'semana'
                ? 'bg-[#B0CC5D] text-slate-950 shadow-xs ring-2 ring-[#B0CC5D]/30'
                : 'bg-white dark:bg-[#1A1F26] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
            }`}
          >
            Esta Semana
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('productos')}
            className={`px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer ${
              activeTab === 'productos'
                ? 'bg-[#B0CC5D] text-slate-950 shadow-xs ring-2 ring-[#B0CC5D]/30'
                : 'bg-white dark:bg-[#1A1F26] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
            }`}
          >
            Productos
          </button>
        </div>

        {/* Date Filter & Excel Download Bar */}
        <div className="flex items-center justify-between gap-2">
          {activeTab !== 'semana' ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-[#1A1F26] rounded-full border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 shadow-xs">
              <button
                type="button"
                onClick={() => setSelectedMonthOffset((prev) => prev - 1)}
                className="material-symbols-outlined text-sm text-slate-400 hover:text-[#2B7BBE] cursor-pointer"
                title="Mes anterior"
              >
                chevron_left
              </button>
              <span className="material-symbols-outlined text-[17px] text-[#2B7BBE]">calendar_month</span>
              <span>{monthDisplayName}</span>
              <button
                type="button"
                disabled={selectedMonthOffset >= 0}
                onClick={() => setSelectedMonthOffset((prev) => prev + 1)}
                className="material-symbols-outlined text-sm text-slate-400 hover:text-[#2B7BBE] disabled:opacity-30 cursor-pointer"
                title="Mes siguiente"
              >
                chevron_right
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-[#1A1F26] rounded-full border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 shadow-xs">
              <span className="material-symbols-outlined text-[17px] text-[#2B7BBE]">date_range</span>
              <span>Semana Actual (Lun - Dom)</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#F4F8E8] dark:bg-[#1B2F23] text-[#4B6B16] dark:text-[#B0CC5D] rounded-full border border-[#B0CC5D]/60 text-xs font-black hover:bg-[#eaf4d5] transition-all cursor-pointer shadow-xs active:scale-95 shrink-0"
          >
            <span className="material-symbols-outlined text-[16px]">table_view</span>
            <span>Excel</span>
          </button>
        </div>

        {/* 1. RESUMEN EN PALABRAS SENCILLAS (Fácil de entender para cualquier persona) */}
        <section
          className={`rounded-2xl p-3.5 border shadow-xs flex items-start gap-3 ${
            plainSummary.tone === 'positive'
              ? 'bg-[#F4F8E8] dark:bg-[#1A2616] border-[#B0CC5D]/60 text-[#252524] dark:text-stone-100'
              : plainSummary.tone === 'warning'
              ? 'bg-[#FDF3EF] dark:bg-[#2B1B15] border-[#EE754C]/50 text-[#252524] dark:text-stone-100'
              : 'bg-[#EAF3FA] dark:bg-[#162433] border-[#2B7BBE]/30 text-[#252524] dark:text-stone-100'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              plainSummary.tone === 'positive'
                ? 'bg-[#8EA838] text-white'
                : plainSummary.tone === 'warning'
                ? 'bg-[#EE754C] text-white'
                : 'bg-[#2B7BBE] text-white'
            }`}
          >
            <span className="material-symbols-outlined text-xl">{plainSummary.icon}</span>
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-black leading-tight">{plainSummary.title}</h3>
            <p className="text-[11.5px] text-slate-600 dark:text-slate-300 mt-1 leading-snug">
              {plainSummary.message}
            </p>
          </div>
        </section>

        {/* 2. DESGLOSE CLARO DEL DINERO (4 Tarjetas Específicas) */}
        <section className="grid grid-cols-2 gap-2.5">
          {/* Entró por ventas */}
          <div className="bg-white dark:bg-[#1A1F26] rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                Lo que vendiste
              </span>
              <span className="material-symbols-outlined text-[#8EA838] text-lg">trending_up</span>
            </div>
            <div className="text-xl font-black text-[#252524] dark:text-white tracking-tight">
              Bs. {activeStats.totalVentas.toFixed(2)}
            </div>
            <p className="text-[10.5px] font-semibold text-[#5B781E] dark:text-[#B0CC5D] mt-0.5">
              {activeStats.salesCount} {activeStats.salesCount === 1 ? 'venta' : 'ventas'} • Prom. Bs. {activeStats.promedioPorVenta.toFixed(0)}
            </p>
          </div>

          {/* Te quedó libre */}
          <div className="bg-white dark:bg-[#1A1F26] rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                Te quedó libre
              </span>
              <span
                className={`material-symbols-outlined text-lg ${
                  activeStats.gananciaNeta >= 0 ? 'text-[#2B7BBE]' : 'text-[#EE754C]'
                }`}
              >
                account_balance_wallet
              </span>
            </div>
            <div
              className={`text-xl font-black tracking-tight ${
                activeStats.gananciaNeta >= 0
                  ? 'text-[#2B7BBE] dark:text-[#60A5FA]'
                  : 'text-[#EE754C]'
              }`}
            >
              {activeStats.gananciaNeta >= 0 ? '' : '-'}Bs. {Math.abs(activeStats.gananciaNeta).toFixed(2)}
            </div>
            <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              {activeStats.diffPctLabel}
            </p>
          </div>

          {/* Compras de mercadería */}
          <div className="bg-white dark:bg-[#1A1F26] rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                Compras de surtido
              </span>
              <span className="material-symbols-outlined text-[#EE754C] text-lg">local_shipping</span>
            </div>
            <div className="text-lg font-black text-[#252524] dark:text-white tracking-tight">
              Bs. {activeStats.totalCompras.toFixed(2)}
            </div>
            <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              {activeStats.comprasCount} {activeStats.comprasCount === 1 ? 'compra de mercadería' : 'compras de mercadería'}
            </p>
          </div>

          {/* Gastos del local */}
          <div className="bg-white dark:bg-[#1A1F26] rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                Gastos del local
              </span>
              <span className="material-symbols-outlined text-rose-500 text-lg">receipt_long</span>
            </div>
            <div className="text-lg font-black text-[#252524] dark:text-white tracking-tight">
              Bs. {activeStats.totalGastosDirectos.toFixed(2)}
            </div>
            <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              {activeStats.gastosCount} {activeStats.gastosCount === 1 ? 'gasto (luz, alquiler...)' : 'gastos (luz, alquiler...)'}
            </p>
          </div>
        </section>

        {/* 3. ¿CÓMO TE PAGARON? (Efectivo vs QR + Fiados) */}
        {activeTab !== 'productos' && activeStats.totalVentas > 0 && (
          <section className="bg-white dark:bg-[#1A1F26] rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-2.5">
            <h3 className="text-xs font-black text-[#252524] dark:text-white uppercase tracking-wider">
              ¿Cómo te pagaron tus clientes?
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-2.5 rounded-xl bg-[#F4F8E8] dark:bg-[#1A2616] border border-[#B0CC5D]/40 flex items-center gap-2.5">
                <span className="text-lg">💵</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 block">
                    En Efectivo (Caja)
                  </span>
                  <span className="text-sm font-black text-[#252524] dark:text-white">
                    Bs. {activeStats.ventasEfectivo.toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#EAF3FA] dark:bg-[#162433] border border-[#2B7BBE]/30 flex items-center gap-2.5">
                <span className="text-lg">📱</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 block">
                    Por QR / Banco
                  </span>
                  <span className="text-sm font-black text-[#252524] dark:text-white">
                    Bs. {activeStats.ventasQr.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
            {activeStats.fiadoCount > 0 && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex items-center justify-between text-xs">
                <span className="font-bold text-amber-900 dark:text-amber-200">
                  📝 Ventas anotadas al fiado ({activeStats.fiadoCount})
                </span>
                <span className="font-black text-amber-800 dark:text-amber-300">
                  Bs. {activeStats.totalFiado.toFixed(2)}
                </span>
              </div>
            )}
          </section>
        )}

        {/* 4. EVOLUCIÓN DE VENTAS CHART */}
        {activeTab !== 'productos' && (
          <section className="bg-white dark:bg-[#1A1F26] rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-black text-[#252524] dark:text-white uppercase tracking-wider">
                  {activeTab === 'semana' ? '¿Qué día vendiste más?' : '¿Qué semana vendiste más?'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {activeStats.bestPeriodLabel
                    ? `Tu mejor momento: ${activeStats.bestPeriodLabel}`
                    : 'Aún no hay ventas registradas en este período'}
                </p>
              </div>
              <span className="text-[10px] font-bold text-[#EE754C] bg-[#FDF3EF] dark:bg-orange-950/40 px-2 py-0.5 rounded-full">
                ● Punto más alto
              </span>
            </div>

            <div className="w-full h-36 relative">
              <svg className="w-full h-full overflow-visible" viewBox="0 0 310 130">
                <defs>
                  <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2B7BBE" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#2B7BBE" stopOpacity="0.0" />
                  </linearGradient>
                </defs>

                <path d={activeStats.svgArea} fill="url(#chartGradient)" />

                <path
                  d={activeStats.svgPath}
                  fill="none"
                  stroke="#2B7BBE"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {activeStats.chartPoints.map((pt, idx) => (
                  <g key={idx}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={pt.isPeak ? '5.5' : '4.5'}
                      fill={pt.isPeak ? '#EE754C' : '#2B7BBE'}
                      stroke="#ffffff"
                      strokeWidth="2"
                    />
                    {pt.val > 0 && (
                      <text
                        x={pt.x}
                        y={pt.y - 9}
                        textAnchor="middle"
                        className="text-[9px] fill-[#2B7BBE] dark:fill-[#60A5FA] font-extrabold"
                      >
                        Bs.{pt.val.toFixed(0)}
                      </text>
                    )}
                    <text
                      x={pt.x}
                      y={126}
                      textAnchor="middle"
                      className="text-[10px] fill-slate-400 font-bold"
                    >
                      {pt.shortLabel}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          </section>
        )}

        {/* 5. CATEGORÍAS (Separadas limpiamente: Ventas vs Salidas) */}
        {activeTab !== 'productos' && (
          <section className="bg-white dark:bg-[#1A1F26] rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-black text-[#252524] dark:text-white uppercase tracking-wider">
                  {donutMode === 'ventas' ? '¿Qué tipo de cosas vendes más?' : '¿En qué se fue tu dinero?'}
                </h3>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  Ordenado de mayor a menor monto
                </p>
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-[10px] font-bold shrink-0">
                <button
                  type="button"
                  onClick={() => setDonutMode('ventas')}
                  className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                    donutMode === 'ventas'
                      ? 'bg-white dark:bg-slate-700 text-[#2B7BBE] dark:text-[#60A5FA] shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Ventas
                </button>
                <button
                  type="button"
                  onClick={() => setDonutMode('salidas')}
                  className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                    donutMode === 'salidas'
                      ? 'bg-white dark:bg-slate-700 text-[#EE754C] shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Salidas
                </button>
              </div>
            </div>

            {activeDonut.breakdown.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-4">
                No hay {donutMode === 'ventas' ? 'ventas' : 'compras ni gastos'} registrados en este período.
              </p>
            ) : (
              <div className="flex items-center gap-5">
                <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                    <circle cx="50" cy="50" r="38" fill="transparent" stroke="#E5E7EB" strokeWidth="14" />
                    {activeDonut.donutCircles.map((c, i) => (
                      <circle
                        key={i}
                        cx="50"
                        cy="50"
                        r="38"
                        fill="transparent"
                        stroke={c.stroke}
                        strokeDasharray={c.dash}
                        strokeDashoffset={c.offset}
                        strokeWidth="14"
                      />
                    ))}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-[9px] font-bold text-slate-400 leading-none">Total</span>
                    <span className="text-xs font-black text-[#252524] dark:text-white leading-tight">
                      Bs. {activeDonut.total.toFixed(0)}
                    </span>
                  </div>
                </div>

                <div className="flex-1 space-y-2 min-w-0">
                  {activeDonut.breakdown.map((cat, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        ></span>
                        <span className="font-semibold text-slate-700 dark:text-slate-300 truncate">
                          {cat.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-black text-[#252524] dark:text-white">
                          {cat.pct}%
                        </span>
                        <span className="text-[10px] text-slate-400">
                          (Bs. {cat.bs.toFixed(0)})
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* 6. TOP PRODUCTOS LIST (Con barras visuales y desglose multi-producto) */}
        <section className="bg-white dark:bg-[#1A1F26] rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black text-[#252524] dark:text-white uppercase tracking-wider">
                Lo que más te piden tus clientes
              </h3>
              <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                {topMode === 'ingresos' ? 'Ordenado por dinero ganado' : 'Ordenado por cantidad vendida'}
              </p>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-[10px] font-bold shrink-0">
              <button
                type="button"
                onClick={() => setTopMode('ingresos')}
                className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                  topMode === 'ingresos'
                    ? 'bg-white dark:bg-slate-700 text-[#2B7BBE] dark:text-[#60A5FA] shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                Por Bs.
              </button>
              <button
                type="button"
                onClick={() => setTopMode('unidades')}
                className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                  topMode === 'unidades'
                    ? 'bg-white dark:bg-slate-700 text-[#2B7BBE] dark:text-[#60A5FA] shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                Por cant.
              </button>
            </div>
          </div>

          {activeStats.topList.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-4">
              No hay ventas de productos registradas en este período.
            </p>
          ) : (
            <div className="space-y-2.5">
              {activeStats.topList.slice(0, activeTab === 'productos' ? 12 : 5).map((p, idx) => {
                const maxVal =
                  topMode === 'ingresos'
                    ? activeStats.topList[0]?.revenue || 1
                    : activeStats.topList[0]?.units || 1;
                const barPct = Math.max(
                  8,
                  Math.round(((topMode === 'ingresos' ? p.revenue : p.units) / maxVal) * 100)
                );

                return (
                  <div
                    key={idx}
                    className="pb-2.5 border-b border-slate-100 dark:border-slate-800 last:border-none last:pb-0 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-full font-black text-[11px] flex items-center justify-center shrink-0 ${
                            idx === 0
                              ? 'bg-[#B0CC5D] text-slate-950'
                              : 'bg-[#EAF3FA] dark:bg-blue-950/60 text-[#2B7BBE] dark:text-blue-300'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span className="font-bold text-xs text-[#252524] dark:text-slate-200 truncate">
                          {p.name}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-black text-xs text-[#5B781E] dark:text-[#B0CC5D]">
                          Bs. {p.revenue.toFixed(2)}
                        </span>
                        <span className="text-[10px] text-slate-400 block">
                          {p.units} {p.unitLabel === 'kg' ? 'kg' : p.unitLabel === 'L' ? 'L' : p.units === 1 ? 'unidad' : 'unidades'}
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#2B7BBE] to-[#B0CC5D]"
                        style={{ width: `${barPct}%` }}
                      ></div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 7. AVISO DE PRODUCTOS POR ACABARSE (Útil y práctico) */}
        {lowStockProducts.length > 0 && (
          <section className="bg-white dark:bg-[#1A1F26] rounded-2xl p-4 border border-[#EE754C]/40 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[#EE754C] text-xl">inventory</span>
                <div>
                  <h3 className="text-xs font-black text-[#252524] dark:text-white uppercase tracking-wider">
                    Productos por acabarse ({lowStockProducts.length})
                  </h3>
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    Conviene volver a comprar para no perder ventas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCurrentScreen('inventario')}
                className="text-[11px] font-black text-[#2B7BBE] dark:text-[#60A5FA] hover:underline cursor-pointer shrink-0"
              >
                Ver todo
              </button>
            </div>
            <div className="space-y-1.5">
              {lowStockProducts.slice(0, 4).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-[#FDF3EF] dark:bg-[#2B1B15]"
                >
                  <span className="font-bold text-[#252524] dark:text-white truncate">{p.name}</span>
                  <span className="font-black text-[#EE754C] shrink-0 ml-2">
                    Quedan {p.stock} {p.unit}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* ================= MODAL: EXPORTAR A EXCEL ================= */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150">
          <div
            className="bg-white dark:bg-[#1A1F26] text-[#252524] dark:text-white w-full max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[88dvh] overflow-y-auto overscroll-contain modal-bottom-sheet flex flex-col"
            style={{ touchAction: 'pan-y' }}
          >
            {/* Modal Header */}
            <div className="p-4 bg-[#2B7BBE] text-white rounded-t-3xl flex items-center justify-between shrink-0 shadow-md">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[22px]">table_view</span>
                </div>
                <div>
                  <h3 className="font-black text-base leading-tight">Exportar Resumen de Ventas</h3>
                  <p className="text-[11px] text-blue-100">
                    {activeTab === 'semana' ? 'Esta Semana (Lun-Dom)' : monthDisplayName} • Bs. {activeStats.totalVentas.toFixed(2)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-5 space-y-4 flex-1">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-[#F4F8E8] dark:bg-[#1B2F23] border border-[#B0CC5D]/60">
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">Ventas</span>
                  <span className="text-xs sm:text-sm font-black text-[#5B781E] dark:text-[#B0CC5D]">
                    Bs. {activeStats.totalVentas.toFixed(2)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FDF3EF] dark:bg-[#341F1A] border border-[#EE754C]/50">
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">Salidas</span>
                  <span className="text-xs sm:text-sm font-black text-[#EE754C]">
                    Bs. {activeStats.totalGastos.toFixed(2)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-[#EAF3FA] dark:bg-[#162738] border border-[#2B7BBE]/40">
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">Libre</span>
                  <span className="text-xs sm:text-sm font-black text-[#2B7BBE] dark:text-[#60A5FA]">
                    Bs. {activeStats.gananciaNeta.toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Opciones de Descarga
                </label>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleDownloadCsv}
                  className="w-full p-3 rounded-2xl bg-[#F4F8E8] dark:bg-[#1B2F23] border-2 border-[#B0CC5D]/60 hover:border-[#8EA838] transition-all flex items-center justify-between text-left cursor-pointer shadow-xs active:scale-98 group disabled:opacity-50"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#8EA838] text-white flex items-center justify-center shrink-0 shadow-xs">
                      <span className="material-symbols-outlined text-2xl font-bold">description</span>
                    </div>
                    <div>
                      <div className="text-xs font-black text-[#252524] dark:text-white leading-tight">
                        Descargar archivo CSV para Excel
                      </div>
                      <div className="text-[10px] font-semibold text-[#5B781E] dark:text-[#B0CC5D]">
                        Compatible con Excel, Google Sheets y celular
                      </div>
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-[#5B781E] text-xl">download</span>
                </button>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleDownloadXls}
                  className="w-full p-3 rounded-2xl bg-white dark:bg-[#20252D] border-2 border-slate-200 dark:border-slate-700 hover:border-[#2B7BBE] transition-all flex items-center justify-between text-left cursor-pointer shadow-xs active:scale-98 group disabled:opacity-50"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#2B7BBE] text-white flex items-center justify-center shrink-0 shadow-xs">
                      <span className="material-symbols-outlined text-2xl font-bold">table_chart</span>
                    </div>
                    <div>
                      <div className="text-xs font-black text-[#252524] dark:text-white leading-tight">
                        Descargar formato Excel (.xls con colores)
                      </div>
                      <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        Tabla ordenada con colores oficiales de Metrika
                      </div>
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-[#2B7BBE] text-xl">download</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyTable}
                  className="w-full p-3 rounded-2xl bg-white dark:bg-[#20252D] border border-slate-200 dark:border-slate-700 hover:border-slate-400 transition-all flex items-center justify-between text-left cursor-pointer shadow-xs active:scale-98 group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 shadow-xs">
                      <span className="material-symbols-outlined text-2xl">content_copy</span>
                    </div>
                    <div>
                      <div className="text-xs font-black text-[#252524] dark:text-white leading-tight">
                        Copiar tabla al portapapeles
                      </div>
                      <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        Para pegar directo en Excel o WhatsApp
                      </div>
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-slate-500 text-xl">copy_all</span>
                </button>
              </div>

              {/* Transactions Preview Table */}
              <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                  Vista previa ({activeStats.txs.length} registros)
                </span>

                <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold sticky top-0 text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="p-1.5">Fecha</th>
                        <th className="p-1.5">Detalle</th>
                        <th className="p-1.5 text-right">Monto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activeStats.txs.map((tx) => (
                        <tr key={tx.id} className="text-[11px]">
                          <td className="p-1.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">{tx.date}</td>
                          <td className="p-1.5 font-semibold truncate max-w-[150px]">{tx.title}</td>
                          <td
                            className={`p-1.5 text-right font-black whitespace-nowrap ${
                              tx.type === 'venta' ? 'text-[#5B781E] dark:text-[#B0CC5D]' : 'text-[#EE754C]'
                            }`}
                          >
                            {tx.type === 'venta' ? '+' : '-'}Bs. {tx.amount.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-300 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      <BottomNav />
    </div>
  );
};
