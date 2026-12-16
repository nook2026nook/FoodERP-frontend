import { useCallback, useEffect, useMemo, useState } from 'react';
import { X, Trash2, Pencil, RefreshCw, AlertTriangle } from 'lucide-react';
import { qboAPI, shipmentsAPI, recipesAPI, inventoryAPI, errorMessage } from '../../api/client';
import { inputClass } from '../ui';

const UNIT_LABEL = { box: 'Box (12 bags)', bag: 'Single bag' };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default function QboMappingModal({ showToast, onClose }) {
  const [tab, setTab] = useState('items');
  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-200 space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">QuickBooks Item Mapping</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-600" aria-label="Close"><X size={20} /></button>
        </div>
        <div className="flex bg-slate-100 p-1 rounded-xl w-fit">
          {[['items', 'Products'], ['lines', 'Lines Needing Attention']].map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tab === id ? 'bg-white shadow-sm' : 'text-slate-500'}`}>{label}</button>
          ))}
        </div>
        {tab === 'items' ? <ItemMapping showToast={showToast} /> : <OpenLines showToast={showToast} />}
      </div>
    </div>
  );
}

/** The re-apply panel in its own dialog: opened from an invoice line whose mapping changed (Shipping page). */
export function ReapplyDialog({ mapping, showToast, onClose }) {
  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-200 space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">Re-apply QuickBooks mapping</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-600" aria-label="Close"><X size={20} /></button>
        </div>
        <ReapplyPanel mapping={mapping} showToast={showToast} onClose={onClose} />
      </div>
    </div>
  );
}

/**
 * Invoice lines synced under an older version of a mapping. Preview (nothing changes), then apply:
 * lines with no stock taken are updated and allocated; lines that already hold stock must be unmapped
 * first (it returns the stock), then re-applied.
 */
function ReapplyPanel({ mapping, showToast, onClose, onChanged }) {
  const [data, setData] = useState(null);       // latest preview or result from the server
  const [summary, setSummary] = useState(null); // what the last real run did
  const [unmapped, setUnmapped] = useState(0);  // lines unmapped in this panel
  const [busy, setBusy] = useState(false);
  const [unmapBusy, setUnmapBusy] = useState(null);

  const run = useCallback(async (dryRun) => {
    setBusy(true);
    try {
      const { data: r } = await qboAPI.reapplyMapping(mapping.id, dryRun);
      setData(r);
      return r;
    } catch (e) {
      showToast(errorMessage(e, dryRun ? 'Could not preview the invoice lines' : 'Could not apply the mapping'), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }, [mapping.id, showToast]);

  useEffect(() => { run(true); }, [run]);

  const apply = async () => {
    const r = await run(false);
    if (!r) return;
    setSummary(r.counts);
    showToast(`${plural(r.counts.updated, 'invoice line', 'invoice lines')} updated, ${r.counts.allocated} allocated${r.counts.still_open ? `, ${r.counts.still_open} still open (not enough released stock)` : ''}`,
      r.counts.still_open ? 'error' : undefined);
    onChanged?.();
  };

  const unmap = async (line) => {
    if (!window.confirm(`This returns the stock to inventory.\n\nUnmap the line on invoice ${line.invoice_number} (${line.quantity} × ${line.current_product})?`)) return;
    setUnmapBusy(line.line_id);
    try {
      await shipmentsAPI.unmapLine(line.line_id);
      setUnmapped((n) => n + 1);
      showToast('Stock returned to inventory. Re-apply to put the new product on the line');
      await run(true);
    } catch (e) {
      showToast(errorMessage(e, 'Could not unmap the line'), 'error');
    } finally {
      setUnmapBusy(null);
    }
  };

  if (!data) return <p className="text-xs text-slate-500">Checking the invoice lines…</p>;

  const { counts } = data;
  const held = data.needs_unmap_first;
  const result = !data.dry_run;
  const again = Boolean(summary) || unmapped > 0;
  // After a real run the updated lines are done: only lines that hold stock still use the old mapping.
  const ready = result ? 0 : counts.to_update;
  const pending = ready + held.length;

  return (
    <div className="border border-amber-300 bg-amber-50/60 rounded-xl p-4 space-y-3" role="region" aria-label="Re-apply mapping">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle size={14} />
            {pending > 0
              ? `${plural(pending, 'synced invoice line', 'synced invoice lines')} still ${pending === 1 ? 'uses' : 'use'} the old mapping`
              : `All ${plural(counts.lines, 'invoice line', 'invoice lines')} of this item already match the mapping`}
          </p>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {mapping.qbo_item_name} → <b>{data.mapping.recipe_name} {data.mapping.format}</b> · {UNIT_LABEL[data.mapping.unit_type]}
          </p>
        </div>
        {onClose && <button onClick={onClose} className="text-[11px] font-bold text-slate-500 hover:text-slate-800">Close</button>}
      </div>

      {summary && (
        <p className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          Last apply: {summary.updated} updated · {summary.allocated} allocated · {summary.still_open} still open{summary.still_open ? ' (not enough released stock)' : ''}
        </p>
      )}

      {data.changes.length > 0 && (
        <div className="overflow-x-auto">
          <p className="text-[11px] font-bold uppercase text-slate-500 mb-1">{result ? 'Updated lines' : 'Preview: these lines will change'}</p>
          <table className="w-full text-left text-xs bg-white border rounded-lg">
            <thead className="text-slate-500 font-bold uppercase border-b">
              <tr><th className="px-3 py-1.5">Invoice #</th><th className="px-3 py-1.5 text-right">Qty</th><th className="px-3 py-1.5">From → to</th>{result && <th className="px-3 py-1.5">Stock</th>}</tr>
            </thead>
            <tbody className="divide-y">
              {data.changes.map((c) => (
                <tr key={c.line_id}>
                  <td className="px-3 py-1.5 font-mono font-bold">{c.invoice_number}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{c.quantity}</td>
                  <td className="px-3 py-1.5"><span className="text-rose-700 line-through">{c.from}</span> → <span className="font-bold text-emerald-800">{c.to}</span></td>
                  {result && <td className="px-3 py-1.5">{c.allocation_status === 'allocated' ? 'Allocated' : 'Open: not enough released stock'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {held.length > 0 && (
        <div className="overflow-x-auto">
          <p className="text-[11px] font-bold uppercase text-rose-700 mb-1">Already hold stock: unmap first</p>
          <table className="w-full text-left text-xs bg-white border border-rose-200 rounded-lg">
            <thead className="text-slate-500 font-bold uppercase border-b">
              <tr><th className="px-3 py-1.5">Invoice #</th><th className="px-3 py-1.5">Customer</th><th className="px-3 py-1.5 text-right">Qty</th><th className="px-3 py-1.5">Current → should be</th><th className="px-3 py-1.5" /></tr>
            </thead>
            <tbody className="divide-y">
              {held.map((l) => (
                <tr key={l.line_id}>
                  <td className="px-3 py-1.5 font-mono font-bold">{l.invoice_number}</td>
                  <td className="px-3 py-1.5">{l.customer_name}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{l.quantity}</td>
                  <td className="px-3 py-1.5"><span className="text-rose-700">{l.current_product}</span> → <span className="font-bold text-emerald-800">{l.should_be}</span></td>
                  <td className="px-3 py-1.5 text-right">
                    <button onClick={() => unmap(l)} disabled={unmapBusy === l.line_id || busy}
                      className="px-2.5 py-1 text-[11px] font-bold bg-white border border-rose-300 text-rose-700 rounded-lg disabled:opacity-40">
                      {unmapBusy === l.line_id ? 'Unmapping…' : 'Unmap'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-slate-500 mt-1">Unmapping returns the line's stock to inventory. Then re-apply to give the line the corrected product and take stock again.</p>
        </div>
      )}

      {(pending > 0 || !result) && (
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={apply} disabled={busy || ready === 0}
            className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-40">
            <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
            {again ? `Re-apply again${ready ? ` (${plural(ready, 'line', 'lines')})` : ''}` : `Apply to ${plural(ready, 'line', 'lines')}`}
          </button>
          <span className="text-[11px] text-slate-500">
            {held.length > 0 && ready === 0 ? 'Unmap the lines above first.' : 'Updated lines take stock from the oldest released batches, like the invoice sync does.'}
          </span>
        </div>
      )}
    </div>
  );
}

function ItemMapping({ showToast }) {
  const [items, setItems] = useState(null);
  const [mappings, setMappings] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [editing, setEditing] = useState(null); // { item, mapping|null, draft }
  const [saving, setSaving] = useState(false);
  const [panel, setPanel] = useState(null);     // mapping whose invoice lines are being re-applied
  const [search, setSearch] = useState('');
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);

  const load = useCallback(async () => {
    try {
      const [i, m, r] = await Promise.all([qboAPI.getItems(), qboAPI.getItemMappings(), recipesAPI.options()]);
      setItems(i.data);
      setMappings(m.data);
      setRecipes(r.data);
    } catch (e) {
      showToast(errorMessage(e, 'Could not load QuickBooks products'), 'error');
      setItems([]);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);

  const mapByItem = useMemo(() => Object.fromEntries(mappings.map((m) => [m.qbo_item_id, m])), [mappings]);

  // Box or single bag is never assumed: an existing mapping keeps its unit; a new one takes the backend's suggestion
  // (only when the item name clearly says Case / Pack 12 or Bag / Single), otherwise it stays empty.
  const startEdit = (item) => {
    const mapping = mapByItem[item.id] || null;
    setEditing({
      item, mapping,
      suggested: !mapping && Boolean(item.suggested_unit_type),
      draft: {
        recipe_id: mapping?.recipe_id || '',
        format: mapping?.format || '575g',
        unit_type: mapping?.unit_type || item.suggested_unit_type || ''
      }
    });
  };
  const setDraft = (field, value) => setEditing((e) => ({ ...e, draft: { ...e.draft, [field]: value } }));

  const save = async () => {
    const { item, mapping, draft } = editing;
    if (!draft.recipe_id) { showToast('Pick the recipe this product is', 'error'); return; }
    if (!draft.unit_type) { showToast('Choose box or single bag', 'error'); return; }
    setSaving(true);
    try {
      const { data } = mapping
        ? await qboAPI.updateMapping(mapping.id, draft)
        : await qboAPI.createMapping({ qbo_item_id: item.id, qbo_item_name: item.name, ...draft });
      if (mapping) showToast(`${item.name} mapping updated`);
      else {
        showToast(data.applied.lines
          ? `${item.name} mapped; ${data.applied.allocated} waiting line(s) allocated${data.applied.still_open ? `, ${data.applied.still_open} still short of stock` : ''}`
          : `${item.name} mapped`);
      }
      setEditing(null);
      await load();
      // Lines synced under the old mapping keep their product until it is re-applied.
      if (data.lines_to_update > 0 || data.lines_needing_unmap > 0) {
        setPanel({ id: data.mapping.id, qbo_item_name: data.mapping.qbo_item_name });
      }
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the mapping'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item) => {
    const m = mapByItem[item.id];
    if (!m || !window.confirm(`Remove the mapping for ${item.name}?\n\nInvoice lines already synced keep their product and their stock. New invoice lines of this item will be unmapped until you map it again.`)) return;
    try {
      const { data } = await qboAPI.deleteMapping(m.id);
      showToast(`Mapping removed${data.lines_with_this_item ? `; ${plural(data.lines_with_this_item, 'synced line keeps', 'synced lines keep')} its product` : ''}`);
      if (panel?.id === m.id) setPanel(null);
      if (editing?.item.id === item.id) setEditing(null);
      await load();
    } catch (e) {
      showToast(errorMessage(e, 'Could not remove the mapping'), 'error');
    }
  };

  if (items === null) return <p className="text-xs text-slate-500">Loading QuickBooks products…</p>;

  const q = search.trim().toLowerCase();
  const shown = items.filter((i) => (!onlyUnmapped || !mapByItem[i.id]) && (!q || i.name.toLowerCase().includes(q) || (i.sku || '').toLowerCase().includes(q)));
  const recipeName = (id) => recipes.find((r) => r.id === id)?.name || '—';

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">Tell the ERP what each QuickBooks product is: which recipe, which size, and whether one unit on an invoice is a box of 12 or a single bag. Invoice lines for unmapped products are kept for review, never guessed.</p>
      {panel && <ReapplyPanel key={panel.id} mapping={panel} showToast={showToast} onClose={() => setPanel(null)} />}
      <div className="flex flex-wrap gap-3 items-center">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products or SKU" className={`${inputClass} max-w-xs`} aria-label="Search products" />
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={onlyUnmapped} onChange={(e) => setOnlyUnmapped(e.target.checked)} /> Unmapped only</label>
        <span className="text-xs text-slate-500">{mappings.length} of {items.length} mapped</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
            <tr><th className="px-3 py-2">QuickBooks product</th><th className="px-3 py-2">Recipe</th><th className="px-3 py-2">Size</th><th className="px-3 py-2">1 unit is</th><th className="px-3 py-2" /></tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((item) => {
              const mapped = mapByItem[item.id];
              const isEditing = editing?.item.id === item.id;
              const d = editing?.draft;
              return (
                <tr key={item.id} className={mapped ? '' : 'bg-amber-50/40'}>
                  <td className="px-3 py-2">
                    <div className="font-bold">{item.name}</div>
                    <div className="text-[10px] text-slate-500">{item.type}{item.sku ? ` · SKU ${item.sku}` : ''}{item.active ? '' : ' · inactive'}</div>
                  </td>
                  {isEditing ? (
                    <>
                      <td className="px-3 py-2">
                        <select aria-label={`Recipe for ${item.name}`} value={d.recipe_id} onChange={(e) => setDraft('recipe_id', e.target.value)} className={inputClass}>
                          <option value="">Pick a recipe…</option>
                          {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select aria-label={`Size for ${item.name}`} value={d.format} onChange={(e) => setDraft('format', e.target.value)} className={inputClass}>
                          <option value="575g">575g</option><option value="312g">312g</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select aria-label={`Unit for ${item.name}`} value={d.unit_type} onChange={(e) => setDraft('unit_type', e.target.value)} required className={inputClass}>
                          <option value="">Choose box or single bag…</option>
                          <option value="box">{UNIT_LABEL.box}</option><option value="bag">{UNIT_LABEL.bag}</option>
                        </select>
                        {editing.suggested && d.unit_type === item.suggested_unit_type && (
                          <span className="block text-[10px] text-slate-500 mt-0.5">suggested from the item name</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button onClick={save} disabled={saving || !d.recipe_id || !d.unit_type} className="px-3 py-1.5 text-[11px] font-bold bg-slate-900 text-white rounded-lg disabled:opacity-30">{saving ? 'Saving…' : 'Save'}</button>
                        <button onClick={() => setEditing(null)} className="ml-1 px-2 py-1.5 text-[11px] font-bold text-slate-500">Cancel</button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-3 py-2">{mapped ? <span className="font-semibold">{recipeName(mapped.recipe_id)}</span> : <span className="text-amber-800 font-bold">Not mapped</span>}</td>
                      <td className="px-3 py-2">{mapped ? mapped.format : '—'}</td>
                      <td className="px-3 py-2">{mapped ? UNIT_LABEL[mapped.unit_type] : '—'}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {mapped ? (
                          <>
                            <button onClick={() => startEdit(item)} className="p-1 text-slate-500 hover:text-slate-800" aria-label={`Edit mapping for ${item.name}`} title="Edit"><Pencil size={14} /></button>
                            <button onClick={() => setPanel({ id: mapped.id, qbo_item_name: mapped.qbo_item_name })} className="p-1 text-slate-500 hover:text-slate-800" aria-label={`Re-apply mapping for ${item.name}`} title="Re-apply to synced invoice lines"><RefreshCw size={14} /></button>
                            <button onClick={() => remove(item)} className="p-1 text-slate-500 hover:text-red-600" aria-label={`Remove mapping for ${item.name}`} title="Delete"><Trash2 size={14} /></button>
                          </>
                        ) : (
                          <button onClick={() => startEdit(item)} className="px-3 py-1.5 text-[11px] font-bold bg-slate-900 text-white rounded-lg">Map</button>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">No products match.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function OpenLines({ showToast }) {
  const [lines, setLines] = useState(null);
  const [batches, setBatches] = useState([]);
  const [picked, setPicked] = useState({});

  const load = useCallback(async () => {
    try {
      const [l, b] = await Promise.all([qboAPI.openLines(), inventoryAPI.batches()]);
      setLines(l.data);
      setBatches(b.data.filter((x) => x.shippable));
    } catch (e) {
      showToast(errorMessage(e, 'Could not load open lines'), 'error');
      setLines([]);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);

  const allocate = async (line) => {
    try {
      const { data } = await qboAPI.allocateLine(line.id, picked[line.id]);
      showToast(data.status === 'allocated' ? 'Line allocated' : `Allocated ${data.allocated}; ${data.shortfall} still short of released stock`, data.status === 'allocated' ? 'success' : 'error');
      await load();
    } catch (e) {
      showToast(errorMessage(e, 'Could not allocate'), 'error');
    }
  };

  const release = async (line) => {
    if (!window.confirm('Undo this line\'s batch allocation so it can be re-allocated?')) return;
    try {
      await qboAPI.releaseLine(line.id);
      showToast('Allocation removed');
      await load();
    } catch (e) {
      showToast(errorMessage(e, 'Could not release'), 'error');
    }
  };

  if (lines === null) return <p className="text-xs text-slate-500">Loading…</p>;
  if (lines.length === 0) return <p className="text-xs text-slate-500">Every invoice line is mapped and allocated to batches.</p>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
          <tr><th className="px-3 py-2">Invoice</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Product</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2">Problem</th><th className="px-3 py-2">Fix</th></tr>
        </thead>
        <tbody className="divide-y">
          {lines.map((l) => {
            const options = batches.filter((b) => b.recipe_id === l.recipe_id && b.format === l.format);
            return (
              <tr key={l.id}>
                <td className="px-3 py-2 font-mono whitespace-nowrap">{l.invoice_number}<div className="text-[10px] text-slate-500">{l.shipped_at}</div></td>
                <td className="px-3 py-2">{l.customer_name}</td>
                <td className="px-3 py-2">{l.product_description}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.allocated}/{l.quantity} {l.unit_type || ''}</td>
                <td className="px-3 py-2 text-rose-700 font-bold">{l.recipe_id ? 'Not enough released stock' : 'Product not mapped'}</td>
                <td className="px-3 py-2">
                  {l.recipe_id ? (
                    <div className="flex flex-wrap gap-1 items-center">
                      <select aria-label="Batch" value={picked[l.id] || ''} onChange={(e) => setPicked((p) => ({ ...p, [l.id]: e.target.value }))} className={`${inputClass} !w-44 font-mono`}>
                        <option value="">Oldest batch first</option>
                        {options.map((b) => <option key={b.batch_id} value={b.batch_id}>{b.batch_number} ({b.boxes_on_hand} box · {b.bags_on_hand} bag)</option>)}
                      </select>
                      <button onClick={() => allocate(l)} className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 text-white rounded-lg">Allocate</button>
                      {l.allocated > 0 && <button onClick={() => release(l)} className="px-2 py-1.5 text-[11px] font-bold text-slate-500">Undo</button>}
                    </div>
                  ) : (
                    <span className="text-slate-500">Map it on the Products tab</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
