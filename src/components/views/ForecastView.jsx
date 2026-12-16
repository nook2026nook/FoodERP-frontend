import { Fragment, useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Download, TrendingUp } from 'lucide-react';
import { forecastAPI, errorMessage } from '../../api/client';
import { Field, fmt, inputClass, money, useDebounced } from '../ui';
import { usePageExport } from '../PageExport';
import { EmptyState, ErrorBox, Spinner, day } from './amazonUi';

const HORIZONS = [['weekly', 'Weekly (1 week)'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']];
const LOOKBACKS = [30, 90, 180, 365];
const BASES = [['combined', 'Higher of production and shipments'], ['production', 'Production only'], ['shipments', 'Shipments only']];
const DEFAULT_GROWTH = 10;

const inRange = (text) => {
  const n = Number(text);
  return text.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 200;
};
const amount = (n, unit) => (unit === 'kg' ? `${fmt(n, 3)} kg` : `${fmt(n, 0)} units`);
const packLabel = (m) => (m.unit === 'kg' ? `${fmt(m.pack_size, 2)} kg` : `${fmt(m.pack_size, 0)} units`);

export default function ForecastView({ showToast }) {
  const [horizon, setHorizon] = useState('monthly');
  const [lookback, setLookback] = useState(90);
  const [basis, setBasis] = useState('combined');
  const [growthInput, setGrowthInput] = useState(String(DEFAULT_GROWTH));
  const [growth, setGrowth] = useState(DEFAULT_GROWTH);   // the last valid, debounced growth buffer
  const [open, setOpen] = useState({});                   // material rows expanded to show their flavors
  const [exporting, setExporting] = useState(false);

  // Typing in the buffer field only refetches once it has settled and is a number from 0 to 200.
  const settled = useDebounced(growthInput, 500);
  useEffect(() => { if (inRange(settled)) setGrowth(Number(settled)); }, [settled]);
  const growthOk = inRange(growthInput);

  const params = { horizon, lookback_days: lookback, growth_pct: growth, basis };
  const forecast = useQuery({
    queryKey: ['forecast', params],
    queryFn: () => forecastAPI.get(params).then((r) => r.data),
    placeholderData: keepPreviousData,   // keep the old numbers (dimmed) while new ones load
    staleTime: 30 * 1000
  });
  const data = forecast.data;

  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await forecastAPI.exportCsv(params);
      const name = /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '')?.[1] || `forecast_${horizon}.csv`;
      const url = URL.createObjectURL(new Blob([`\uFEFF${res.data}`], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Forecast CSV downloaded');
    } catch (e) {
      showToast(errorMessage(e, 'Could not export the forecast'), 'error');
    } finally {
      setExporting(false);
    }
  };
  usePageExport(exportCsv);   // the header's Export menu exports the same file

  const hasHistory = data?.flavors.some((f) => f.hist_boxes_575 > 0 || f.hist_boxes_312 > 0 || f.hist_shipped_boxes > 0);
  const baking = data?.materials.filter((m) => m.category === 'Baking') || [];
  const packaging = data?.materials.filter((m) => m.category !== 'Baking') || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-black text-slate-800 flex items-center gap-2"><TrendingUp size={18} className="text-emerald-600" /> Future Demand &amp; Material Forecast</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {data ? <>History {day(data.period.from)} to {day(data.period.to)} · {data.params.horizon_weeks} week{data.params.horizon_weeks === 1 ? '' : 's'} ahead · {data.params.growth_pct}% growth buffer</> : 'Projects boxes, batches and the materials to order from your production and shipment history.'}
          </p>
        </div>
        <button type="button" onClick={exportCsv} disabled={exporting || !data}
          className="flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-lg disabled:opacity-50">
          <Download size={14} /> {exporting ? 'Exporting…' : 'Export Forecast CSV'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex bg-slate-200/60 p-1 rounded-xl w-fit" role="tablist" aria-label="Forecast horizon">
          {HORIZONS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={horizon === id} onClick={() => setHorizon(id)}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold ${horizon === id ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500 hover:text-slate-700'}`}>
              {label}
            </button>
          ))}
        </div>
        {forecast.isFetching && data && <span className="text-[11px] text-slate-500">Updating…</span>}
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Field label="Look-back window" htmlFor="fc-lookback">
          <select id="fc-lookback" value={lookback} onChange={(e) => setLookback(Number(e.target.value))} className={inputClass}>
            {LOOKBACKS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </Field>
        <Field label="Demand basis" htmlFor="fc-basis">
          <select id="fc-basis" value={basis} onChange={(e) => setBasis(e.target.value)} className={inputClass}>
            {BASES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </Field>
        <Field label="Growth buffer %" htmlFor="fc-growth">
          <input id="fc-growth" type="number" inputMode="decimal" min={0} max={200} step={1} value={growthInput} onChange={(e) => setGrowthInput(e.target.value)}
            aria-invalid={!growthOk} aria-describedby="fc-growth-help" className={`${inputClass} ${growthOk ? '' : '!border-rose-400'}`} />
          <span id="fc-growth-help" className={`block text-[10px] mt-0.5 ${growthOk ? 'text-slate-500' : 'font-bold text-rose-700'}`}>
            {growthOk ? 'Extra on top of the trend, 0 to 200' : 'Enter a number from 0 to 200 (the forecast keeps the last valid value)'}
          </span>
        </Field>
      </div>

      {forecast.isPending && <Spinner label="Calculating the forecast…" />}
      {forecast.isError && (
        <div className="space-y-2">
          <ErrorBox error={forecast.error} fallback="Could not calculate the forecast" />
          <button type="button" onClick={() => forecast.refetch()} className="text-xs font-bold underline text-slate-600">Try again</button>
        </div>
      )}

      {data && !hasHistory && (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200">
          <EmptyState title="No history in this window"
            text={`Nothing was packaged or shipped between ${day(data.period.from)} and ${day(data.period.to)}, so there is nothing to project. Try a longer look-back window.`} />
        </div>
      )}

      {data && hasHistory && (
        <div className={`space-y-6 transition-opacity ${forecast.isPlaceholderData ? 'opacity-50' : ''}`}>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Kpi label="Projected 575g boxes" value={fmt(data.totals.boxes_575, 0)} hint={`${fmt(data.totals.boxes_575 * 12, 0)} bags`} />
            <Kpi label="Projected 312g boxes" value={fmt(data.totals.boxes_312, 0)} hint={`${fmt(data.totals.boxes_312 * 12, 0)} bags`} />
            <Kpi label="Total baking batches" value={fmt(data.totals.batches, 2)} hint="including wastage" />
            <Kpi label="Estimated purchase cost" value={money(data.totals.purchase_cost)} hint="net of stock on hand" tone="emerald" />
          </div>

          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <h4 className="px-5 py-3.5 text-sm font-bold text-slate-800 border-b">Projected boxes &amp; batches by flavor</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-b">
                  <tr>
                    <th className="px-4 py-2.5">Flavor</th>
                    <th className="px-4 py-2.5 text-right">575g boxes</th>
                    <th className="px-4 py-2.5 text-right">312g boxes</th>
                    <th className="px-4 py-2.5 text-right">Total boxes</th>
                    <th className="px-4 py-2.5 text-right">Dough (kg)</th>
                    <th className="px-4 py-2.5 text-right">Batches</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.flavors.map((f) => {
                    const total = f.boxes_575 + f.boxes_312;
                    return (
                      <tr key={f.recipe_id} className={total === 0 ? 'text-slate-500' : ''}>
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-800">{f.recipe_name}</div>
                          <div className="text-[10px] text-slate-500">
                            History: produced {fmt(f.hist_boxes_575 + f.hist_boxes_312, 1)} boxes · shipped {fmt(f.hist_shipped_boxes, 1)} boxes
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums"><b>{fmt(f.boxes_575, 0)}</b><div className="text-[10px] text-slate-500">{fmt(f.bags_575, 0)} bags</div></td>
                        <td className="px-4 py-2.5 text-right tabular-nums"><b>{fmt(f.boxes_312, 0)}</b><div className="text-[10px] text-slate-500">{fmt(f.bags_312, 0)} bags</div></td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-bold">{fmt(total, 0)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {fmt(f.dough_kg, 2)}
                          {f.wastage_percent > 0 && f.dough_kg > 0 && <div className="text-[10px] text-slate-500">{fmt(f.gross_dough_kg, 2)} with {fmt(f.wastage_percent, 1)}% wastage</div>}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-bold">{fmt(f.batches, 2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50 font-bold text-slate-700 border-t">
                  <tr>
                    <td className="px-4 py-2.5">Total</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmt(data.totals.boxes_575, 0)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmt(data.totals.boxes_312, 0)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmt(data.totals.boxes_575 + data.totals.boxes_312, 0)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmt(data.flavors.reduce((a, f) => a + f.dough_kg, 0), 2)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmt(data.totals.batches, 2)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <h4 className="px-5 py-3.5 text-sm font-bold text-slate-800 border-b">Ingredients &amp; packaging to order</h4>
            {data.materials.length === 0 ? (
              <p className="px-5 py-8 text-xs text-slate-500 text-center">No ingredients or packaging are needed: the flavors have no formulation or packaging list yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-b">
                    <tr>
                      <th className="px-4 py-2.5">Item</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5 text-right">Per 575g bag (g)</th>
                      <th className="px-4 py-2.5 text-right">Per 312g bag (g)</th>
                      <th className="px-4 py-2.5 text-right">Required</th>
                      <th className="px-4 py-2.5 text-right">On hand</th>
                      <th className="px-4 py-2.5 text-right">Shortfall</th>
                      <th className="px-4 py-2.5 text-right">Pack size</th>
                      <th className="px-4 py-2.5 text-right">Packs to order</th>
                      <th className="px-4 py-2.5 text-right">Order cost</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {[['Baking ingredients', baking], ['Packaging', packaging]].map(([title, rows]) => rows.length > 0 && (
                      <Fragment key={title}>
                        <tr className="bg-slate-50/70"><td colSpan={11} className="px-4 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">{title}</td></tr>
                        {rows.map((m) => {
                          const expanded = Boolean(open[m.item_id]);
                          return (
                            <Fragment key={m.item_id}>
                              <tr>
                                <td className="px-4 py-2.5">
                                  <button type="button" onClick={() => setOpen((o) => ({ ...o, [m.item_id]: !expanded }))} aria-expanded={expanded}
                                    className="flex items-center gap-1 font-bold text-slate-800 text-left">
                                    {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {m.name}
                                  </button>
                                </td>
                                <td className="px-4 py-2.5 text-slate-500">{m.category}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{m.grams_per_bag_575 == null ? '—' : fmt(m.grams_per_bag_575, 1)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{m.grams_per_bag_312 == null ? '—' : fmt(m.grams_per_bag_312, 1)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{amount(m.required, m.unit)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{amount(m.on_hand, m.unit)}</td>
                                <td className={`px-4 py-2.5 text-right tabular-nums ${m.shortfall > 0 ? 'font-bold text-rose-700' : 'text-slate-500'}`}>{amount(m.shortfall, m.unit)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{packLabel(m)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums font-bold">{fmt(m.packs_to_order, 0)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{m.packs_to_order > 0 ? money(m.order_cost) : '—'}</td>
                                <td className="px-4 py-2.5 whitespace-nowrap">
                                  <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${m.packs_to_order > 0 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{m.status}</span>
                                </td>
                              </tr>
                              {expanded && (
                                <tr className="bg-slate-50/60">
                                  <td colSpan={11} className="px-4 py-2.5">
                                    <p className="text-[10px] font-bold uppercase text-slate-500 mb-1">Needed by flavor</p>
                                    <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-0.5 text-xs">
                                      {m.by_flavor.map((f) => (
                                        <li key={f.recipe_id} className="flex justify-between gap-3"><span className="text-slate-600 truncate">{f.recipe_name}</span><span className="tabular-nums font-semibold">{amount(f.required, m.unit)}</span></li>
                                      ))}
                                    </ul>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, hint, tone }) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`text-2xl font-black mt-1 tabular-nums ${tone === 'emerald' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</p>
      <p className="text-[11px] text-slate-500 mt-0.5">{hint}</p>
    </div>
  );
}
