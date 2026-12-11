import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Pencil, Plus, RefreshCw, Save, Search, Settings2, Truck, X } from 'lucide-react';
import { amazonAPI, recipesAPI, errorMessage } from '../../api/client';
import { Card, Field, fmt, inputClass, todayIso, useDebounced } from '../ui';
import { EDIT_ROLES, EmptyState, ErrorBox, Spinner, dateTime, day } from './amazonUi';
import ShipmentsTab from './AmazonShipments';

const STATES = ['New', 'Acknowledged', 'Closed'];
const STATE_STYLES = {
  New: 'bg-blue-50 text-blue-700',
  Acknowledged: 'bg-amber-50 text-amber-700',
  Closed: 'bg-slate-100 text-slate-600'
};

const shipWindow = (po) => (po.ship_window_start ? `${day(po.ship_window_start)} – ${day(po.ship_window_end)}` : '—');
// Late: Amazon's ship window has opened and the PO is still open.
const isLate = (po) => po.po_state !== 'Closed' && po.ship_window_start && new Date(po.ship_window_start) <= new Date();
const qtyLabel = (i) => (i.ordered_qty == null ? '—' : `${i.ordered_qty} ${i.ordered_unit || ''}${i.ordered_unit_size ? ` (x${i.ordered_unit_size})` : ''}`);
// shortcut: Amazon's netCost is per each, so a case line costs qty × unit size × cost; confirm against a real PO once keys are set.
const lineTotal = (i) => (i.net_cost == null || i.ordered_qty == null ? null : Number(i.net_cost) * i.ordered_qty * (i.ordered_unit_size || 1));
const price = (n, currency) => (n == null ? '—' : `${fmt(n)} ${currency || ''}`.trim());
const productLabel = (x) => `${x.recipe_name} ${x.format} · ${x.unit_type === 'bag' ? 'bag' : 'box of 12'}`;

export default function AmazonView({ currentUserRole, showToast }) {
  const isAdmin = currentUserRole === 'Administrator';
  const canEdit = EDIT_ROLES.includes(currentUserRole);
  const [tab, setTab] = useState('orders');
  const [openShipment, setOpenShipment] = useState(null);
  const [result, setResult] = useState(null);
  const tabs = [['orders', 'Purchase Orders'], ['shipments', 'Shipments'], ...(isAdmin ? [['settings', 'Settings']] : [])];
  const openShipmentTab = (id) => { setOpenShipment(id); setTab('shipments'); };
  const status = useQuery({ queryKey: ['amazon', 'status'], queryFn: () => amazonAPI.getStatus().then((r) => r.data) });

  const last = status.data?.last_sync;
  // SKUs the latest sync could not map: from this session's sync, else from the last good run.
  const unmappedSkus = (result || (last?.ok ? last.counts : null))?.unmapped_skus || [];

  return (
    <div className="space-y-6 max-w-6xl">
      <StatusBar
        status={status}
        canSync={canEdit}
        isAdmin={isAdmin}
        showToast={showToast}
        result={result}
        onResult={setResult}
        unmappedSkus={unmappedSkus}
        onOpenMapping={() => setTab('settings')}
      />

      <div className="flex bg-slate-200/60 p-1 rounded-xl w-fit" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => { setTab(id); if (id === 'shipments') setOpenShipment(null); }}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold ${tab === id ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'orders' && <PurchaseOrders configured={status.data?.configured} canEdit={canEdit} showToast={showToast} onCreated={openShipmentTab} />}
      {tab === 'shipments' && (
        <ShipmentsTab canEdit={canEdit} isAdmin={isAdmin} showToast={showToast} openId={openShipment} onOpen={setOpenShipment} onOpenSettings={() => setTab('settings')} />
      )}
      {tab === 'settings' && isAdmin && (
        <>
          <AmazonSettings showToast={showToast} />
          <SkuMapping unmappedSkus={unmappedSkus} showToast={showToast} />
        </>
      )}
    </div>
  );
}

function AmazonSettings({ showToast }) {
  const settings = useQuery({ queryKey: ['amazon', 'settings'], queryFn: () => amazonAPI.getSettings().then((r) => r.data) });
  if (settings.isPending) return <Card><Spinner label="Loading settings…" /></Card>;
  if (settings.isError) return <Card><ErrorBox error={settings.error} fallback="Could not load Amazon settings" /></Card>;
  // Re-mounts with fresh values after each save.
  return <SettingsForm key={settings.dataUpdatedAt} data={settings.data} showToast={showToast} />;
}

function SettingsForm({ data, showToast }) {
  const qc = useQueryClient();
  const str = (v) => (v == null ? '' : String(v));
  const [days, setDays] = useState(str(data.default_shelf_life_days));
  const [shipFrom, setShipFrom] = useState(str(data.ship_from));
  const [recipeDays, setRecipeDays] = useState(() => Object.fromEntries(data.recipes.map((r) => [r.id, str(r.shelf_life_days)])));
  const [prefix, setPrefix] = useState(str(data.gs1_company_prefix));
  const [extDigit, setExtDigit] = useState(str(data.sscc_extension_digit ?? 0));
  const prefixError = prefix.trim() && !/^\d{7,10}$/.test(prefix.trim()) ? 'Digits only, 7 to 10 of them' : null;
  const [shipFromParty, setShipFromParty] = useState(str(data.amazon_ship_from_party_id));
  const [sellingParty, setSellingParty] = useState(str(data.amazon_selling_party_id));
  const partyError = (v) => (v.trim() && !/^[A-Za-z0-9]{1,50}$/.test(v.trim()) ? 'Letters and digits only' : null);
  const shipFromPartyError = partyError(shipFromParty);
  const sellingPartyError = partyError(sellingParty);
  const poParties = data.po_selling_party_ids || [];
  const changedRecipes = data.recipes.filter((r) => recipeDays[r.id] !== str(r.shelf_life_days));
  const dirty = days !== str(data.default_shelf_life_days) || shipFrom !== str(data.ship_from) || changedRecipes.length > 0
    || prefix.trim() !== str(data.gs1_company_prefix) || extDigit !== str(data.sscc_extension_digit ?? 0)
    || shipFromParty.trim() !== str(data.amazon_ship_from_party_id) || sellingParty.trim() !== str(data.amazon_selling_party_id);
  const invalid = Boolean(prefixError || shipFromPartyError || sellingPartyError);
  const toDays = (v) => (v === '' ? null : Number(v));

  const save = useMutation({
    mutationFn: () => amazonAPI.saveSettings({
      default_shelf_life_days: toDays(days),
      ship_from: shipFrom.trim() || null,
      gs1_company_prefix: prefix.trim() || null,
      sscc_extension_digit: Number(extDigit),
      amazon_ship_from_party_id: shipFromParty.trim() || null,
      amazon_selling_party_id: sellingParty.trim() || null,
      recipes: changedRecipes.map((r) => ({ id: r.id, shelf_life_days: toDays(recipeDays[r.id]) }))
    }).then((r) => r.data),
    onSuccess: (saved) => {
      qc.setQueryData(['amazon', 'settings'], saved);
      // Expiry suggestions depend on shelf life.
      qc.invalidateQueries({ queryKey: ['amazon', 'shipment'] });
      showToast('Amazon settings saved');
    },
    onError: (e) => showToast(errorMessage(e, 'Could not save the settings'), 'error')
  });

  return (
    <Card title="Shipment Settings" actions={
      <button onClick={() => save.mutate()} disabled={!dirty || invalid || save.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-40">
        <Save size={14} /> {save.isPending ? 'Saving…' : 'Save settings'}
      </button>
    }>
      <p className="text-xs text-slate-500">Expiry on Amazon cartons = the batch's production date + the recipe's shelf life, or the default below when the recipe has none. With neither, a shipment can't be marked ready unless the expiry is typed on the carton line.</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Default shelf life (days)" htmlFor="amz-default-days">
          <input id="amz-default-days" type="number" min={1} max={3650} step={1} value={days} onChange={(e) => setDays(e.target.value)} placeholder="Not set" className={inputClass} />
        </Field>
        <Field label="Ship-from address (default for new shipments)" htmlFor="amz-ship-from" className="sm:col-span-2">
          <input id="amz-ship-from" maxLength={1000} value={shipFrom} onChange={(e) => setShipFrom(e.target.value)} className={inputClass} />
        </Field>
        <Field label="GS1 company prefix" htmlFor="amz-gs1-prefix">
          <input id="amz-gs1-prefix" inputMode="numeric" maxLength={10} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Not set"
            aria-invalid={!!prefixError} aria-describedby="amz-gs1-help" className={`${inputClass} font-mono ${prefixError ? '!border-rose-400' : ''}`} />
          <span id="amz-gs1-help" className={`block text-[10px] mt-0.5 ${prefixError ? 'font-bold text-rose-700' : 'text-slate-500'}`}>
            {prefixError || 'The first digits of your UPC barcodes, from GS1. Needed to mark shipments ready.'}
          </span>
        </Field>
        <Field label="SSCC extension digit" htmlFor="amz-sscc-ext">
          <select id="amz-sscc-ext" value={extDigit} onChange={(e) => setExtDigit(e.target.value)} className={inputClass}>
            {[...Array(10).keys()].map((d) => <option key={d} value={String(d)}>{d}</option>)}
          </select>
          <span className="block text-[10px] mt-0.5 text-slate-500">First digit of every carton number (SSCC). Leave 0 unless GS1 told you otherwise.</span>
        </Field>
        <div className="hidden sm:block" />
        <Field label="Amazon ship-from party ID" htmlFor="amz-ship-from-party">
          <input id="amz-ship-from-party" maxLength={50} value={shipFromParty} onChange={(e) => setShipFromParty(e.target.value)} placeholder="Not set"
            aria-invalid={!!shipFromPartyError} aria-describedby="amz-ship-from-party-help" className={`${inputClass} font-mono ${shipFromPartyError ? '!border-rose-400' : ''}`} />
          <span id="amz-ship-from-party-help" className={`block text-[10px] mt-0.5 ${shipFromPartyError ? 'font-bold text-rose-700' : 'text-slate-500'}`}>
            {shipFromPartyError || 'Required to send ASNs: your warehouse ID at Amazon. Ask Vendor Central support if unsure.'}
          </span>
        </Field>
        <Field label="Selling party ID / vendor code" htmlFor="amz-selling-party">
          <input id="amz-selling-party" maxLength={50} value={sellingParty} onChange={(e) => setSellingParty(e.target.value)} placeholder="9ZMS5"
            aria-invalid={!!sellingPartyError} aria-describedby="amz-selling-party-help" className={`${inputClass} font-mono ${sellingPartyError ? '!border-rose-400' : ''}`} />
          <span id="amz-selling-party-help" className={`block text-[10px] mt-0.5 ${sellingPartyError ? 'font-bold text-rose-700' : 'text-slate-500'}`}>
            {sellingPartyError || (poParties.length ? `Empty: taken from the POs (${poParties.join(', ')}).` : 'Empty: taken from the POs.')}
          </span>
        </Field>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
            <tr><th className="px-3 py-2">Recipe</th><th className="px-3 py-2 w-48">Shelf life (days)</th></tr>
          </thead>
          <tbody className="divide-y">
            {data.recipes.map((r) => (
              <tr key={r.id}>
                <td className="px-3 py-2 font-bold">{r.name}</td>
                <td className="px-3 py-1.5">
                  <input aria-label={`Shelf life for ${r.name}`} type="number" min={1} max={3650} step={1} value={recipeDays[r.id]}
                    onChange={(e) => setRecipeDays((d) => ({ ...d, [r.id]: e.target.value }))}
                    placeholder={days ? `Default (${days})` : 'Not set'} className={`${inputClass} !w-36`} />
                </td>
              </tr>
            ))}
            {data.recipes.length === 0 && <tr><td colSpan={2} className="px-3 py-6 text-center text-slate-400">No recipes yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function StatusBar({ status, canSync, isAdmin, showToast, result, onResult, unmappedSkus, onOpenMapping }) {
  const qc = useQueryClient();
  const [since, setSince] = useState('');
  const sync = useMutation({
    mutationFn: () => amazonAPI.sync(since ? new Date(`${since}T00:00:00`).toISOString() : undefined).then((r) => r.data),
    onSuccess: (data) => {
      onResult(data);
      showToast(`Amazon sync finished: ${data.pos} PO(s), ${data.items} item(s)${data.unmapped_skus.length ? `, ${data.unmapped_skus.length} SKU(s) not mapped` : ''}`,
        data.unmapped_skus.length ? 'error' : 'success');
      setSince('');
    },
    onError: (e) => showToast(errorMessage(e, 'Amazon sync failed'), 'error'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['amazon'] })
  });

  if (status.isPending) return <Card><Spinner label="Loading Amazon status…" /></Card>;
  if (status.isError) return <Card><ErrorBox error={status.error} fallback="Could not load Amazon status" /></Card>;

  const { configured, last_sync: last, counts } = status.data;
  const shown = result || (last?.ok ? last.counts : null);

  return (
    <div className="bg-white rounded-2xl shadow-sm border p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`w-2.5 h-2.5 rounded-full ${configured ? 'bg-emerald-500' : 'bg-slate-300'}`} aria-hidden="true" />
          <div>
            <h3 className="text-sm font-bold text-slate-800">
              Amazon Vendor Central {configured ? 'configured' : '· Amazon keys not set'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {!last && 'Never synced.'}
              {last?.ok === true && <>Last sync: {dateTime(last.finished_at)} · {last.counts.pos} PO(s), {last.counts.items} item(s)</>}
              {last?.ok === false && <span className="text-rose-700 font-bold">Last sync failed {dateTime(last.finished_at)}: {last.error}</span>}
              {last && last.ok == null && <>Last sync started {dateTime(last.started_at)} and did not finish.</>}
              {' · '}{counts.open_pos} open of {counts.pos} PO(s)
            </p>
          </div>
        </div>
        {canSync && configured && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="amz-since" className="font-bold text-slate-600">Since (optional)</label>
            <input id="amz-since" type="date" value={since} max={todayIso()} onChange={(e) => setSince(e.target.value)} className="border rounded-lg px-2 py-1" />
            <button onClick={() => sync.mutate()} disabled={sync.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60">
              <RefreshCw size={14} className={sync.isPending ? 'animate-spin' : ''} /> {sync.isPending ? 'Syncing…' : 'Sync now'}
            </button>
          </div>
        )}
      </div>

      {canSync && configured && (
        <p className="text-[11px] text-slate-500">Leave “Since” empty to pick up changes since the last sync (the first sync reads 30 days). Set it for a first full sync; Amazon keeps 6 months.</p>
      )}

      {result && (
        <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          Sync finished: {result.pos} purchase order(s) and {result.items} item(s) saved.
        </p>
      )}

      {shown && counts.unmapped_items > 0 && unmappedSkus.length > 0 && (
        <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 space-y-1">
          <p className="font-bold flex items-center gap-1"><AlertTriangle size={14} /> {counts.unmapped_items} PO item(s) use SKUs that aren't mapped to a product:</p>
          <p className="font-mono">{unmappedSkus.join(', ')}</p>
          {isAdmin
            ? <button onClick={onOpenMapping} className="font-bold underline">Open SKU mapping →</button>
            : <p>Ask an administrator to map them.</p>}
        </div>
      )}
    </div>
  );
}

function PurchaseOrders({ configured, canEdit, showToast, onCreated }) {
  const qc = useQueryClient();
  const [state, setState] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [openPo, setOpenPo] = useState(null);
  const [selected, setSelected] = useState({}); // po_number -> FC
  const list = useQuery({
    queryKey: ['amazon', 'purchase-orders', state, q],
    queryFn: () => amazonAPI.getPurchaseOrders({ state: state || undefined, q: q || undefined }).then((r) => r.data)
  });
  const filtered = Boolean(state || q);
  const picked = Object.keys(selected);
  const fc = picked.length ? selected[picked[0]] : null; // one shipment = one FC
  const toggle = (po) => setSelected((sel) => {
    const next = { ...sel };
    if (next[po.po_number]) delete next[po.po_number]; else next[po.po_number] = po.ship_to_party_id;
    return next;
  });
  const create = useMutation({
    mutationFn: () => amazonAPI.createShipment(picked).then((r) => r.data),
    onSuccess: (data) => {
      setSelected({});
      qc.invalidateQueries({ queryKey: ['amazon', 'shipments'] });
      showToast(`Draft shipment created for ${picked.join(', ')}`);
      onCreated(data.id);
    },
    onError: (e) => showToast(errorMessage(e, 'Could not create the shipment'), 'error')
  });

  return (
    <Card title="Amazon Purchase Orders" actions={
      <div className="flex flex-wrap gap-2">
        <select aria-label="Filter by state" value={state} onChange={(e) => setState(e.target.value)} className={`${inputClass} !w-40`}>
          <option value="">All states</option>
          {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PO number" aria-label="Search PO number" className={`${inputClass} !w-48 pl-8`} />
        </div>
      </div>
    }>
      {list.isPending && <Spinner label="Loading purchase orders…" />}
      {list.isError && <ErrorBox error={list.error} fallback="Could not load purchase orders" />}
      {list.data && list.data.length === 0 && (
        configured === false && !filtered
          ? <EmptyState title="Amazon is not connected yet" text="Once the Amazon API keys are set on the server, use Sync now to bring in your Vendor Central purchase orders." />
          : <EmptyState title={filtered ? 'No purchase orders match' : 'No purchase orders yet'} text={filtered ? 'Try another state or PO number.' : 'Use Sync now to pull purchase orders from Amazon.'} />
      )}
      {canEdit && list.data?.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border rounded-lg px-3 py-2">
          <span className="text-slate-600">
            {picked.length
              ? <>{picked.length} PO(s) for FC <b className="font-mono">{fc}</b> selected. POs for other FCs can't join this shipment.</>
              : 'Tick open POs going to the same FC, then create one shipment for them.'}
          </span>
          <div className="flex gap-2">
            {picked.length > 0 && <button onClick={() => setSelected({})} className="px-2 py-1.5 font-bold text-slate-500">Clear</button>}
            <button onClick={() => create.mutate()} disabled={!picked.length || create.isPending} className="flex items-center gap-1 px-3 py-1.5 font-bold bg-slate-900 text-white rounded-lg disabled:opacity-40">
              <Truck size={14} /> {create.isPending ? 'Creating…' : 'Create shipment'}
            </button>
          </div>
        </div>
      )}
      {list.data?.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
              <tr>
                {canEdit && <th className="px-3 py-2 w-8"><span className="sr-only">Select</span></th>}
                <th className="px-3 py-2">PO number</th><th className="px-3 py-2">State</th><th className="px-3 py-2">Order date</th>
                <th className="px-3 py-2">Ship window</th><th className="px-3 py-2">Ship to</th><th className="px-3 py-2 text-right">Items</th><th className="px-3 py-2">Mapping</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.data.map((po) => {
                const late = isLate(po);
                const otherFc = fc && po.ship_to_party_id !== fc;
                const selectable = po.po_state !== 'Closed' && po.ship_to_party_id && !otherFc;
                return (
                  <tr key={po.id} onClick={() => setOpenPo(po.po_number)} className={`cursor-pointer ${late ? 'bg-rose-50 hover:bg-rose-100' : 'hover:bg-slate-50'}`}>
                    {canEdit && (
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select PO ${po.po_number}`} checked={Boolean(selected[po.po_number])}
                          disabled={!selected[po.po_number] && !selectable} onChange={() => toggle(po)}
                          title={po.po_state === 'Closed' ? 'Closed POs cannot ship' : otherFc ? `Goes to ${po.ship_to_party_id}; the selected POs go to ${fc}` : ''} />
                      </td>
                    )}
                    <td className="px-3 py-2 font-mono font-bold">
                      <button onClick={(e) => { e.stopPropagation(); setOpenPo(po.po_number); }} className="hover:underline">{po.po_number}</button>
                    </td>
                    <td className="px-3 py-2"><StateBadge state={po.po_state} /></td>
                    <td className="px-3 py-2 whitespace-nowrap">{day(po.po_date)}</td>
                    <td className={`px-3 py-2 whitespace-nowrap ${late ? 'text-rose-700 font-bold' : ''}`}>
                      {shipWindow(po)}{late && <span className="ml-1 text-[10px] uppercase">· window open</span>}
                    </td>
                    <td className="px-3 py-2 font-mono">{po.ship_to_party_id || '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{po.item_count}</td>
                    <td className="px-3 py-2"><MappingBadge po={po} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {list.data.length === 500 && <p className="text-[11px] text-slate-500 mt-2">Showing the first 500; filter by state or search to narrow down.</p>}
        </div>
      )}
      {openPo && <PoDrawer poNumber={openPo} onClose={() => setOpenPo(null)} />}
    </Card>
  );
}


function StateBadge({ state }) {
  return <span className={`inline-block text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${STATE_STYLES[state] || 'bg-slate-100 text-slate-700'}`}>{state || '—'}</span>;
}

function MappingBadge({ po }) {
  if (!po.item_count) return <span className="text-slate-400">No items</span>;
  return po.all_mapped
    ? <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">All mapped</span>
    : <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700">{po.unmapped_count} not mapped</span>;
}

function PoDrawer({ poNumber, onClose }) {
  const po = useQuery({
    queryKey: ['amazon', 'purchase-order', poNumber],
    queryFn: () => amazonAPI.getPurchaseOrder(poNumber).then((r) => r.data)
  });
  const d = po.data;
  const currencies = d ? [...new Set(d.items.map((i) => i.currency).filter(Boolean))] : [];
  const total = d && currencies.length <= 1 ? d.items.reduce((sum, i) => sum + (lineTotal(i) || 0), 0) : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={`Purchase order ${poNumber}`} className="relative bg-white w-full max-w-3xl h-full overflow-y-auto p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">Purchase order <span className="font-mono">{poNumber}</span></h3>
            {d && <div className="mt-1 flex items-center gap-2"><StateBadge state={d.po_state} />{isLate(d) && <span className="text-[11px] font-bold text-rose-700">Ship window has opened</span>}</div>}
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close"><X size={20} /></button>
        </div>

        {po.isPending && <Spinner label="Loading purchase order…" />}
        {po.isError && <ErrorBox error={po.error} fallback="Could not load the purchase order" />}
        {d && (
          <>
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              {[
                ['Order date', day(d.po_date)],
                ['Ship window', shipWindow(d)],
                ['Cancel deadline', day(d.cancel_deadline)],
                ['Ship to (FC)', d.ship_to_party_id || '—'],
                ['Vendor code', d.selling_party_id || '—'],
                ['Freight terms', d.freight_terms || '—'],
                ['Payment', d.payment_terms || '—'],
                ['Last changed at Amazon', dateTime(d.last_changed_at)],
                ['Synced', dateTime(d.synced_at)]
              ].map(([label, value]) => (
                <div key={label} className="bg-slate-50 rounded-lg px-3 py-2">
                  <dt className="text-[10px] font-bold uppercase text-slate-500">{label}</dt>
                  <dd className="font-semibold text-slate-800">{value}</dd>
                </div>
              ))}
            </dl>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
                  <tr>
                    <th className="px-3 py-2">#</th><th className="px-3 py-2">ASIN</th><th className="px-3 py-2">SKU</th><th className="px-3 py-2 text-right">Quantity</th>
                    <th className="px-3 py-2 text-right">Unit cost</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2">Product</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {d.items.map((i) => (
                    <tr key={i.id} className={i.recipe_id ? '' : 'bg-amber-50/50'}>
                      <td className="px-3 py-2 text-slate-500">{i.item_seq}</td>
                      <td className="px-3 py-2 font-mono">{i.asin || '—'}</td>
                      <td className="px-3 py-2 font-mono">{i.vendor_sku || '—'}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">{qtyLabel(i)}</td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{price(i.net_cost, i.currency)}</td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{price(lineTotal(i), i.currency)}</td>
                      <td className="px-3 py-2">
                        {i.recipe_id
                          ? productLabel(i)
                          : <span className="inline-flex items-center gap-1 font-bold text-rose-700"><AlertTriangle size={12} /> Not mapped</span>}
                      </td>
                    </tr>
                  ))}
                  {d.items.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">This purchase order has no items.</td></tr>}
                </tbody>
                {total != null && d.items.length > 0 && (
                  <tfoot>
                    <tr className="border-t font-bold">
                      <td colSpan={5} className="px-3 py-2 text-right">PO total</td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{price(total, currencies[0])}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const emptyForm = { vendor_sku: '', asin: '', recipe_id: '', format: '575g', unit_type: 'box', units_per_case: '', notes: '' };

function SkuMapping({ unmappedSkus, showToast }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(null);
  const [editing, setEditing] = useState(false);
  const map = useQuery({ queryKey: ['amazon', 'item-map'], queryFn: () => amazonAPI.getItemMap().then((r) => r.data) });
  const recipes = useQuery({ queryKey: ['recipes', 'options'], queryFn: () => recipesAPI.options().then((r) => r.data) });
  const save = useMutation({
    mutationFn: (data) => amazonAPI.saveItemMap(data).then((r) => r.data),
    onSuccess: (data) => {
      showToast(`${data.mapping.vendor_sku} mapped${data.applied ? `; ${data.applied} PO item(s) updated` : ''}`);
      setForm(null);
      qc.invalidateQueries({ queryKey: ['amazon'] });
    },
    onError: (e) => showToast(errorMessage(e, 'Could not save the mapping'), 'error')
  });

  const mappedSkus = new Set((map.data || []).map((m) => m.vendor_sku));
  const pending = unmappedSkus.filter((s) => !mappedSkus.has(s));
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const startNew = (sku = '') => {
    setEditing(false);
    // The sync reports items without a vendor SKU as "ASIN <asin>".
    setForm(sku.startsWith('ASIN ') ? { ...emptyForm, asin: sku.slice(5) } : { ...emptyForm, vendor_sku: sku });
  };
  const startEdit = (m) => {
    setEditing(true);
    setForm({ ...emptyForm, ...m, asin: m.asin || '', units_per_case: m.units_per_case ?? '', notes: m.notes || '' });
  };
  const submit = (e) => {
    e.preventDefault();
    save.mutate({
      vendor_sku: form.vendor_sku.trim(),
      asin: form.asin.trim() || null,
      recipe_id: form.recipe_id,
      format: form.format,
      unit_type: form.unit_type,
      units_per_case: form.units_per_case === '' ? null : Number(form.units_per_case),
      notes: form.notes.trim() || null
    });
  };

  return (
    <Card title="Amazon SKU Mapping" actions={
      !form && <button onClick={() => startNew()} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg"><Plus size={14} /> Add mapping</button>
    }>
      <p className="text-xs text-slate-500">Tell the ERP what each Amazon vendor SKU is: which recipe, which size, and whether one unit is a box of 12 or a single bag. PO items with unmapped SKUs are kept for review, never guessed.</p>

      {pending.length > 0 && (
        <div className="text-xs bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-2">
          <p className="font-bold text-amber-800 flex items-center gap-1"><AlertTriangle size={14} /> Not mapped yet (from the last sync). Click one to map it:</p>
          <div className="flex flex-wrap gap-1.5">
            {pending.map((s) => (
              <button key={s} onClick={() => startNew(s)} className="font-mono px-2 py-1 bg-white border border-amber-300 rounded-md hover:bg-amber-100">{s}</button>
            ))}
          </div>
        </div>
      )}

      {form && (
        <form onSubmit={submit} className="border rounded-xl p-4 bg-slate-50 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase text-slate-600 flex items-center gap-1"><Settings2 size={14} /> {editing ? `Edit ${form.vendor_sku}` : 'New mapping'}</h4>
            <button type="button" onClick={() => setForm(null)} className="text-slate-400 hover:text-slate-600" aria-label="Cancel"><X size={18} /></button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Vendor SKU" htmlFor="amz-sku">
              <input id="amz-sku" required maxLength={100} value={form.vendor_sku} onChange={set('vendor_sku')} readOnly={editing} className={`${inputClass} font-mono ${editing ? 'bg-slate-100' : ''}`} />
            </Field>
            <Field label="ASIN (optional)" htmlFor="amz-asin">
              <input id="amz-asin" maxLength={20} value={form.asin} onChange={set('asin')} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Recipe" htmlFor="amz-recipe">
              <select id="amz-recipe" required value={form.recipe_id} onChange={set('recipe_id')} className={inputClass} disabled={recipes.isPending}>
                <option value="">{recipes.isPending ? 'Loading recipes…' : 'Pick a recipe'}</option>
                {(recipes.data || []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
            <Field label="Size" htmlFor="amz-format">
              <select id="amz-format" value={form.format} onChange={set('format')} className={inputClass}>
                <option value="575g">575g</option><option value="312g">312g</option>
              </select>
            </Field>
            <Field label="1 unit is" htmlFor="amz-unit">
              <select id="amz-unit" value={form.unit_type} onChange={set('unit_type')} className={inputClass}>
                <option value="box">Box (12 bags)</option><option value="bag">Bag</option>
              </select>
            </Field>
            <Field label="Units per case (optional)" htmlFor="amz-upc">
              <input id="amz-upc" type="number" min={1} step={1} value={form.units_per_case} onChange={set('units_per_case')} className={inputClass} />
            </Field>
          </div>
          <Field label="Notes (optional)" htmlFor="amz-notes">
            <input id="amz-notes" maxLength={1000} value={form.notes} onChange={set('notes')} className={inputClass} />
          </Field>
          {recipes.isError && <ErrorBox error={recipes.error} fallback="Could not load recipes" />}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="px-3 py-2 text-xs font-bold text-slate-500">Cancel</button>
            <button type="submit" disabled={save.isPending} className="px-4 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-60">
              {save.isPending ? 'Saving…' : 'Save mapping'}
            </button>
          </div>
        </form>
      )}

      {map.isPending && <Spinner label="Loading mappings…" />}
      {map.isError && <ErrorBox error={map.error} fallback="Could not load the SKU mapping" />}
      {map.data && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
              <tr>
                <th className="px-3 py-2">Vendor SKU</th><th className="px-3 py-2">ASIN</th><th className="px-3 py-2">Product</th>
                <th className="px-3 py-2 text-right">Units / case</th><th className="px-3 py-2">Notes</th><th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {map.data.map((m) => (
                <tr key={m.vendor_sku}>
                  <td className="px-3 py-2 font-mono font-bold">{m.vendor_sku}</td>
                  <td className="px-3 py-2 font-mono">{m.asin || '—'}</td>
                  <td className="px-3 py-2">{productLabel(m)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{m.units_per_case ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-500">{m.notes || ''}</td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => startEdit(m)} className="p-1 text-slate-400 hover:text-slate-700" aria-label={`Edit mapping for ${m.vendor_sku}`}><Pencil size={14} /></button>
                  </td>
                </tr>
              ))}
              {map.data.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No SKUs mapped yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
