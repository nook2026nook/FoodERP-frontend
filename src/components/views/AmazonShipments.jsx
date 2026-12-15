import { useMemo, useState } from 'react';
import { addDays, format } from 'date-fns';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ClipboardPaste, Copy, PackageCheck, Plus, Printer, Save, Trash2, Truck, Undo2, Wand2, XCircle } from 'lucide-react';
import { amazonAPI, errorMessage } from '../../api/client';
import { Card, Field, fmt, inputClass } from '../ui';
import { ErrorBox, EmptyState, Spinner, VcBadge, dateTime, day, vcTotals } from './amazonUi';
import AsnPanel from './AmazonAsn';

const STATUS_STYLES = {
  draft: 'bg-slate-100 text-slate-700',
  ready: 'bg-emerald-50 text-emerald-700',
  asn_submitted: 'bg-blue-50 text-blue-700',
  asn_accepted: 'bg-emerald-100 text-emerald-800',
  asn_rejected: 'bg-rose-50 text-rose-700',
  cancelled: 'bg-slate-100 text-slate-400'
};

const STATUS_LABELS = { asn_submitted: 'ASN sent', asn_accepted: 'ASN accepted', asn_rejected: 'ASN rejected' };

function ShipmentStatus({ status }) {
  return (
    <span className={`inline-block text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full whitespace-nowrap ${STATUS_STYLES[status] || 'bg-slate-100 text-slate-700'}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

const LABEL_STATUSES = ['ready', 'asn_submitted', 'asn_accepted', 'asn_rejected'];
const shortId = (id) => id.slice(0, 8).toUpperCase();
const num = (v) => (v === '' || v == null ? null : Number(v));
const str = (v) => (v == null ? '' : String(v));
const productLabel = (i) => (i.recipe_id ? `${i.recipe_name} ${i.format} · ${i.units_per_case ?? 12} per carton` : null);

// Stock taken by a carton line, same rule as the backend: 1 Amazon unit = 1 bag; a full carton of 12 bags
// = 1 ERP box (only for SKUs that pack 12); anything else is single bags. A box is never opened.
const BAGS_PER_BOX = 12;
const bagsPer = (item) => (item?.ordered_unit === 'Cases' ? (item.ordered_unit_size || 1) : 1);
const canBox = (item) => Number(item?.units_per_case ?? 12) === BAGS_PER_BOX;
function stockOf(item, l) {
  const q = Number(l.quantity);
  if (!item || !Number.isInteger(q) || q <= 0) return null;
  const bags = q * bagsPer(item);
  const whole = bags % BAGS_PER_BOX === 0;
  const unit = l.stock_unit || (canBox(item) && whole ? 'box' : 'bag');
  const ok = unit === 'bag' || (canBox(item) && whole);
  return { unit, bags, qty: unit === 'box' ? bags / BAGS_PER_BOX : bags, ok };
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const stockLabel = (st) => (st.unit === 'box'
  ? `${plural(st.qty, 'box', 'boxes')} (${st.bags} bags)`
  : plural(st.qty, 'single bag', 'single bags'));
const orderedLabel = (i) => `${i.ordered_qty ?? '—'} ${i.ordered_unit || ''}${i.ordered_unit_size ? ` (x${i.ordered_unit_size})` : ''}`;

// Local carton plan: keys only for React; carton numbers are the order on screen.
let keySeq = 0;
const newKey = () => `k${(keySeq += 1)}`;
const emptyLine = (extra = {}) => ({ key: newKey(), po_item_id: '', batch_id: '', quantity: '', manual_expiry: '', ...extra });
const emptyCarton = (items = [emptyLine()]) => ({ key: newKey(), weight_kg: '', length_cm: '', width_cm: '', height_cm: '', items });
const fromServer = (cartons) => cartons.map((c) => ({
  key: newKey(),
  weight_kg: str(c.weight_kg), length_cm: str(c.length_cm), width_cm: str(c.width_cm), height_cm: str(c.height_cm),
  items: c.items.map((l) => emptyLine({
    po_item_id: l.po_item_id, batch_id: l.batch_id, quantity: String(l.quantity),
    manual_expiry: l.expiry_source === 'manual' ? l.expiry_date : '',
    stock_unit: l.stock_unit || '',
    saved_lot: l.lot_number, saved_expiry: l.expiry_source !== 'manual' ? l.expiry_date : null
  }))
}));
const toPayload = (cartons) => cartons.map((c, n) => ({
  carton_number: n + 1,
  weight_kg: num(c.weight_kg), length_cm: num(c.length_cm), width_cm: num(c.width_cm), height_cm: num(c.height_cm),
  items: c.items.map((l) => ({
    po_item_id: l.po_item_id, batch_id: l.batch_id, quantity: Number(l.quantity),
    ...(l.stock_unit ? { stock_unit: l.stock_unit } : {}),
    ...(l.manual_expiry ? { expiry_date: l.manual_expiry } : {})
  }))
}));
// 'YYYY-MM-DD' + n days, read as a local date (no time-zone shift).
const plusDays = (d, n) => (d && n != null ? format(addDays(new Date(`${d}T00:00:00`), n), 'yyyy-MM-dd') : '');
// Same rules as the backend: spaces dropped, upper case.
const cleanCode = (v) => v.replace(/\s+/g, '').toUpperCase();
const TRACKING_RE = /^[A-Z0-9]{6,40}$/;
const AMZNCC_RE = /^AMZNCC[A-Z0-9]{1,44}$/;
const cartonContents = (c) => c.items.map((l) => `${l.vendor_sku || l.asin || 'item'} x${l.quantity}`).join(', ');
const lineComplete = (l) => l.po_item_id && l.batch_id && Number.isInteger(Number(l.quantity)) && Number(l.quantity) > 0;

export default function ShipmentsTab({ canEdit, isAdmin, showToast, openId, onOpen, onOpenSettings }) {
  const list = useQuery({ queryKey: ['amazon', 'shipments'], queryFn: () => amazonAPI.getShipments().then((r) => r.data) });

  if (openId) {
    return <ShipmentBuilder id={openId} canEdit={canEdit} isAdmin={isAdmin} showToast={showToast} onBack={() => onOpen(null)} onOpenSettings={onOpenSettings} />;
  }

  return (
    <Card title="Amazon Shipments">
      {list.isPending && <Spinner label="Loading shipments…" />}
      {list.isError && <ErrorBox error={list.error} fallback="Could not load shipments" />}
      {list.data?.length === 0 && <EmptyState title="No shipments yet" text="On the Purchase Orders tab, tick the POs going to one FC and use Create shipment." />}
      {list.data?.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
              <tr>
                <th className="px-3 py-2">Shipment</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">FC</th><th className="px-3 py-2">POs</th>
                <th className="px-3 py-2 text-right">Cartons</th><th className="px-3 py-2">Pickup</th><th className="px-3 py-2">ARN</th><th className="px-3 py-2">Vendor Central</th><th className="px-3 py-2">Carrier</th><th className="px-3 py-2">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.data.map((s) => (
                <tr key={s.id} onClick={() => onOpen(s.id)} className="cursor-pointer hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono font-bold">
                    <button onClick={(e) => { e.stopPropagation(); onOpen(s.id); }} className="hover:underline">{shortId(s.id)}</button>
                  </td>
                  <td className="px-3 py-2"><ShipmentStatus status={s.status} /></td>
                  <td className="px-3 py-2 font-mono">{s.ship_to_party_id}</td>
                  <td className="px-3 py-2 font-mono">{s.po_numbers.join(', ')}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {s.cartons}
                    {s.total_cartons_vc != null && <span className="block text-[10px] text-slate-400">Vendor Central: {s.total_cartons_vc}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {day(s.requested_pickup_date)}
                    {s.scheduled_pickup_date && <span className="block text-[10px] text-slate-400">Scheduled {day(s.scheduled_pickup_date)}</span>}
                  </td>
                  <td className="px-3 py-2 font-mono">{s.arn || '—'}</td>
                  <td className="px-3 py-2">
                    {s.vc_status ? <VcBadge status={s.vc_status} /> : '—'}
                    {s.vc_imported_at && <span className="block text-[10px] text-slate-400 whitespace-nowrap">Imported {day(s.vc_imported_at)}</span>}
                  </td>
                  <td className="px-3 py-2">{s.carrier || '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-500">{dateTime(s.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function ShipmentBuilder({ id, canEdit, isAdmin, showToast, onBack, onOpenSettings }) {
  const qc = useQueryClient();
  const ship = useQuery({ queryKey: ['amazon', 'shipment', id], queryFn: () => amazonAPI.getShipment(id).then((r) => r.data) });
  const draft = ship.data?.status === 'draft';
  const suggestions = useQuery({
    queryKey: ['amazon', 'shipment', id, 'suggestions'],
    queryFn: () => amazonAPI.getBatchSuggestions(id).then((r) => r.data),
    enabled: draft && canEdit
  });
  const [error, setError] = useState(null);
  const [printing, setPrinting] = useState(false);

  const applySaved = (data) => {
    qc.setQueryData(['amazon', 'shipment', id], data);
    qc.invalidateQueries({ queryKey: ['amazon', 'shipments'] });
  };
  const move = useMutation({
    mutationFn: (action) => amazonAPI.moveShipment(id, action).then((r) => r.data),
    onSuccess: (data, action) => {
      setError(null);
      applySaved(data);
      qc.invalidateQueries({ queryKey: ['amazon', 'shipment', id, 'suggestions'] });
      showToast({ ready: 'Shipment ready: stock deducted', draft: 'Back to draft: stock returned', cancel: 'Shipment cancelled' }[action]);
    },
    onError: (e) => { setError(e); showToast(errorMessage(e, 'Could not change the shipment status'), 'error'); }
  });

  if (ship.isPending) return <Card><Spinner label="Loading shipment…" /></Card>;
  if (ship.isError) return <Card><button onClick={onBack} className="text-xs font-bold text-slate-500 flex items-center gap-1"><ArrowLeft size={14} /> Shipments</button><ErrorBox error={ship.error} fallback="Could not load the shipment" /></Card>;

  const s = ship.data;
  const confirmMove = (action) => {
    const text = {
      ready: `Mark this shipment ready?\n\nStock is deducted now: ${s.totals.quantity} unit(s) from the batches in the cartons, recorded as an Amazon.ca shipment (recall will list it). Move it back to draft to return the stock.`,
      draft: 'Move this shipment back to draft?\n\nThe Amazon.ca stock shipment is removed and the stock returns to its batches (boxes opened for bags stay opened as loose bags).',
      cancel: `Cancel this shipment?${s.status === 'ready' ? ' Its stock returns to the batches.' : ''} A cancelled shipment cannot be reopened; its PO quantities become free for another shipment.`
    }[action];
    if (window.confirm(text)) move.mutate(action);
  };
  const needsPrefix = error && /GS1 company prefix/.test(errorMessage(error, ''));

  // The window opens inside the click (so pop-up blockers allow it); the labels need the Bearer token, so they are fetched, then written in.
  const printLabels = async () => {
    const w = window.open('', '_blank');
    if (!w) { showToast('Your browser blocked the pop-up. Allow pop-ups for this site, then print the carton labels again.', 'error'); return; }
    w.document.write('<p style="font-family:sans-serif">Loading carton labels…</p>');
    setPrinting(true);
    try {
      const { data } = await amazonAPI.getLabelsHtml(id);
      w.document.open();
      w.document.write(data);
      w.document.close();
      const print = () => { w.focus(); w.print(); };
      if (w.document.readyState === 'complete') print(); else w.addEventListener('load', print, { once: true });
    } catch (e) {
      w.close();
      showToast(errorMessage(e, 'Could not load the carton labels'), 'error');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button onClick={onBack} className="p-2 rounded-lg bg-white border text-slate-500 hover:text-slate-800" aria-label="Back to shipments"><ArrowLeft size={16} /></button>
          <div>
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">Shipment <span className="font-mono">{shortId(s.id)}</span> <ShipmentStatus status={s.status} /></h3>
            <p className="text-[11px] text-slate-500">FC <b className="font-mono">{s.ship_to_party_id}</b> · POs {s.pos.map((p) => p.po_number).join(', ')} · created {dateTime(s.created_at)}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {LABEL_STATUSES.includes(s.status) && (
            <button onClick={printLabels} disabled={printing} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-60"><Printer size={14} /> {printing ? 'Loading labels…' : 'Print carton labels'}</button>
          )}
          {canEdit && <>
            {/* Once an ASN went to Amazon the stock stays shipped: the backend refuses draft and cancel. */}
            {s.status === 'ready' && !s.asn_transaction_id && (
              <button onClick={() => confirmMove('draft')} disabled={move.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-white border rounded-lg disabled:opacity-60"><Undo2 size={14} /> Back to draft</button>
            )}
            {['draft', 'ready'].includes(s.status) && !s.asn_transaction_id && (
              <button onClick={() => confirmMove('cancel')} disabled={move.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold text-rose-700 bg-white border border-rose-200 rounded-lg disabled:opacity-60"><XCircle size={14} /> Cancel shipment</button>
            )}
          </>}
        </div>
      </div>

      {error && <ErrorBox error={error} fallback="Request failed" />}
      {needsPrefix && (
        <p className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
          Carton labels need your GS1 company prefix.
          {isAdmin ? <button onClick={onOpenSettings} className="font-bold underline">Open Amazon Settings →</button> : <span>Ask an administrator to set it in Amazon Settings.</span>}
        </p>
      )}

      {LABEL_STATUSES.includes(s.status) && (
        <AsnPanel shipment={s} canEdit={canEdit} isAdmin={isAdmin} showToast={showToast} onSaved={applySaved} onOpenSettings={onOpenSettings} />
      )}

      {LABEL_STATUSES.includes(s.status) && s.cartons.length > 0 && (
        <CartonCodes
          key={`codes-${s.status}-${s.cartons.map((c) => `${c.tracking_number}|${c.amazon_carton_id}`).join(',')}`}
          shipment={s} editable={canEdit} showToast={showToast} onSaved={applySaved}
        />
      )}

      {s.vc_imported_at && <VendorCentralPanel shipment={s} />}

      <HeaderForm key={`header-${s.id}-${s.status}`} shipment={s} editable={canEdit && ['draft', 'ready'].includes(s.status)} showToast={showToast} onSaved={applySaved} />

      {vcTotals(s) && (
        <p className="text-xs text-slate-600 bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
          Vendor Central: {vcTotals(s)}. Your carton plan below: {s.totals.cartons} carton{s.totals.cartons === 1 ? '' : 's'}.
          {s.total_cartons_vc != null && s.totals.cartons > 0 && s.totals.cartons !== s.total_cartons_vc && <b className="text-amber-800"> The carton counts differ.</b>}
        </p>
      )}

      <CartonPlan
        key={`cartons-${s.id}-${s.status}`}
        shipment={s}
        editable={canEdit && draft}
        suggestions={suggestions}
        showToast={showToast}
        onSaved={applySaved}
        onReady={() => confirmMove('ready')}
        moving={move.isPending}
      />
    </div>
  );
}

// What the last Vendor Central import said about this shipment (read-only; the importer never edits cartons or stock).
function VendorCentralPanel({ shipment: s }) {
  const items = [
    ['ARN', s.arn ? <span className="font-mono">{s.arn}</span> : '—'],
    ['Vendor Central status', s.vc_status ? <VcBadge status={s.vc_status} /> : '—'],
    ['Carrier', s.carrier ? `${s.carrier}${s.carrier_scac ? ` (${s.carrier_scac})` : ''}` : '—'],
    ['Scheduled pickup', day(s.scheduled_pickup_date)],
    ['Estimated delivery', day(s.estimated_delivery_date)],
    ['ASN', s.vc_asn || '—'],
    ['Vendor Central totals', vcTotals(s) || '—']
  ];
  return (
    <Card title="Vendor Central">
      <p className="text-[11px] text-slate-500">Imported from Vendor Central on {dateTime(s.vc_imported_at)}.</p>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        {items.map(([label, value]) => (
          <div key={label} className="bg-slate-50 rounded-lg px-3 py-2">
            <dt className="text-[10px] font-bold uppercase text-slate-500">{label}</dt>
            <dd className="font-semibold text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function HeaderForm({ shipment: s, editable, showToast, onSaved }) {
  const initial = {
    requested_pickup_date: s.requested_pickup_date || '', mode: s.mode, carrier: str(s.carrier), arn: str(s.arn),
    total_weight_kg: str(s.total_weight_kg), total_volume: str(s.total_volume), ship_from: str(s.ship_from), notes: str(s.notes),
    invoice_number: str(s.invoice_number), estimated_weight_lbs: str(s.estimated_weight_lbs),
    estimated_delivery_date: s.estimated_delivery_date || '', carrier_scac: s.carrier_scac || 'UPSN'
  };
  const [form, setForm] = useState(initial);
  const [error, setError] = useState(null);
  const dirty = Object.keys(initial).some((k) => initial[k] !== form[k]);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const days = s.fc_transit_days;
  // The estimate follows the pickup date while it is empty or still pickup + transit days; a typed date stays.
  const setPickup = (e) => {
    const pickup = e.target.value;
    setForm((f) => {
      const follows = days != null && (!f.estimated_delivery_date || f.estimated_delivery_date === plusDays(f.requested_pickup_date, days));
      return { ...f, requested_pickup_date: pickup, ...(follows ? { estimated_delivery_date: plusDays(pickup, days) } : {}) };
    });
  };
  const scacError = /^[A-Za-z]{2,4}$/.test(form.carrier_scac.trim()) ? null : '2 to 4 letters (UPS: UPSN)';
  const save = useMutation({
    mutationFn: () => amazonAPI.updateShipment(s.id, {
      estimated_delivery_date: form.estimated_delivery_date || null, carrier_scac: form.carrier_scac.trim().toUpperCase(),
      requested_pickup_date: form.requested_pickup_date || null, mode: form.mode,
      carrier: form.carrier.trim() || null, arn: form.arn.trim() || null,
      total_weight_kg: num(form.total_weight_kg), total_volume: num(form.total_volume),
      ship_from: form.ship_from.trim() || null, notes: form.notes.trim() || null,
      invoice_number: form.invoice_number.trim() || null, estimated_weight_lbs: num(form.estimated_weight_lbs)
    }).then((r) => r.data),
    onSuccess: (data) => { setError(null); onSaved(data); showToast('Shipment details saved'); },
    onError: (e) => { setError(e); showToast(errorMessage(e, 'Could not save the shipment details'), 'error'); }
  });

  return (
    <Card title="Shipment details" actions={editable && (
      <button onClick={() => save.mutate()} disabled={!dirty || Boolean(scacError) || save.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-40">
        <Save size={14} /> {save.isPending ? 'Saving…' : 'Save details'}
      </button>
    )}>
      <fieldset disabled={!editable} className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Field label="Requested pickup" htmlFor="as-pickup"><input id="as-pickup" type="date" value={form.requested_pickup_date} onChange={setPickup} className={inputClass} /></Field>
        <Field label="Estimated delivery" htmlFor="as-delivery">
          <input id="as-delivery" type="date" min={form.requested_pickup_date || undefined} value={form.estimated_delivery_date} onChange={set('estimated_delivery_date')} aria-describedby="as-delivery-help" className={inputClass} />
          <span id="as-delivery-help" className="block text-[10px] mt-0.5 text-slate-500">
            {days != null ? `FC ${s.ship_to_party_id}: ${days} day${days === 1 ? '' : 's'} after pickup` : `No transit days for FC ${s.ship_to_party_id} (Amazon Settings)`}
          </span>
        </Field>
        <Field label="Carrier SCAC" htmlFor="as-scac">
          <input id="as-scac" maxLength={4} value={form.carrier_scac} onChange={set('carrier_scac')} aria-invalid={!!scacError} aria-describedby="as-scac-help"
            className={`${inputClass} font-mono uppercase ${scacError ? '!border-rose-400' : ''}`} />
          <span id="as-scac-help" className={`block text-[10px] mt-0.5 ${scacError ? 'font-bold text-rose-700' : 'text-slate-500'}`}>{scacError || 'Carrier code sent in the ASN (UPS: UPSN)'}</span>
        </Field>
        <Field label="Mode" htmlFor="as-mode">
          <select id="as-mode" value={form.mode} onChange={set('mode')} className={inputClass}>
            <option value="SP">Small parcel (SP)</option><option value="LTL">Less than truckload (LTL)</option>
          </select>
        </Field>
        <Field label="Carrier" htmlFor="as-carrier"><input id="as-carrier" maxLength={100} value={form.carrier} onChange={set('carrier')} placeholder="e.g. UPS" className={inputClass} /></Field>
        <Field label="ARN" htmlFor="as-arn"><input id="as-arn" maxLength={50} value={form.arn} onChange={set('arn')} placeholder="From Vendor Central" className={`${inputClass} font-mono`} /></Field>
        <Field label="Total weight (kg)" htmlFor="as-weight"><input id="as-weight" type="number" min={0} step="0.001" value={form.total_weight_kg} onChange={set('total_weight_kg')} placeholder={s.totals.weight_kg ? `Cartons: ${fmt(s.totals.weight_kg, 1)}` : ''} className={inputClass} /></Field>
        <Field label="Total volume (m³)" htmlFor="as-volume"><input id="as-volume" type="number" min={0} step="0.0001" value={form.total_volume} onChange={set('total_volume')} className={inputClass} /></Field>
        <Field label="Ship from" htmlFor="as-from" className="col-span-2"><input id="as-from" maxLength={1000} value={form.ship_from} onChange={set('ship_from')} className={inputClass} /></Field>
        <Field label="Invoice # (QuickBooks)" htmlFor="as-invoice">
          <input id="as-invoice" maxLength={100} value={form.invoice_number} onChange={set('invoice_number')} placeholder="e.g. 1529" aria-describedby="as-invoice-help" className={`${inputClass} font-mono`} />
          <span id="as-invoice-help" className="block text-[10px] mt-0.5 text-slate-500">Shown in Amazon as Shipment reference ID/BOL</span>
        </Field>
        <Field label="Estimated weight (lbs)" htmlFor="as-est-weight">
          <input id="as-est-weight" type="number" min={0} step="0.01" value={form.estimated_weight_lbs} onChange={set('estimated_weight_lbs')} aria-describedby="as-est-help" className={inputClass} />
          <span id="as-est-help" className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
            {editable && s.net_weight_lbs_estimate > 0 && (
              <button type="button" onClick={() => setForm((f) => ({ ...f, estimated_weight_lbs: String(s.net_weight_lbs_estimate) }))} className="font-bold text-slate-700 underline">
                Use estimate ({fmt(s.net_weight_lbs_estimate, 2)} lbs)
              </button>
            )}
            <span>product weight only — add carton weight</span>
          </span>
        </Field>
        <Field label="Notes" htmlFor="as-notes" className="col-span-2 sm:col-span-4"><input id="as-notes" maxLength={2000} value={form.notes} onChange={set('notes')} className={inputClass} /></Field>
      </fieldset>
      {error && <ErrorBox error={error} fallback="Could not save the shipment details" />}
    </Card>
  );
}

function CartonPlan({ shipment: s, editable, suggestions, showToast, onSaved, onReady, moving }) {
  const [cartons, setCartons] = useState(() => (s.cartons.length || !editable ? fromServer(s.cartons) : [emptyCarton()]));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(null);
  const [packNotes, setPackNotes] = useState([]);
  const items = useMemo(() => new Map(s.items.map((i) => [i.id, i])), [s.items]);
  const sugByItem = useMemo(() => new Map((suggestions.data || []).map((x) => [x.po_item_id, x])), [suggestions.data]);

  const update = (fn) => { setCartons((cs) => fn(cs)); setDirty(true); };
  const setCarton = (ci, field, value) => update((cs) => cs.map((c, n) => (n === ci ? { ...c, [field]: value } : c)));
  const setLine = (ci, li, patch) => update((cs) => cs.map((c, n) => (n !== ci ? c : {
    ...c, items: c.items.map((l, m) => (m === li ? { ...l, ...patch } : l))
  })));

  const plannedHere = (itemId) => cartons.flatMap((c) => c.items).filter((l) => l.po_item_id === itemId).reduce((a, l) => a + (Number(l.quantity) || 0), 0);
  const remaining = (i) => i.limit - i.in_other_shipments - plannedHere(i.id);
  const batchFor = (l) => sugByItem.get(l.po_item_id)?.batches.find((b) => b.batch_id === l.batch_id);
  const lotOf = (l) => batchFor(l)?.batch_number || l.saved_lot || null;
  const expiryOf = (l) => l.manual_expiry || batchFor(l)?.expiry_date || l.saved_expiry || null;

  const allLines = cartons.flatMap((c) => c.items);
  const incomplete = allLines.some((l) => !lineComplete(l));
  const stocks = allLines.map((l) => stockOf(items.get(l.po_item_id), l)).filter(Boolean);
  const badUnit = stocks.some((st) => !st.ok);
  const takes = stocks.reduce((a, st) => ({ ...a, [st.unit]: a[st.unit] + st.qty }), { box: 0, bag: 0 });
  // After auto-pack: what is still not packed per PO item, in bags (single bags ran short; no box is opened).
  const shortages = packNotes.length ? s.items.filter((i) => i.recipe_id && remaining(i) > 0)
    .map((i) => ({ item: i, bags: remaining(i) * bagsPer(i) })) : [];
  // Box: whole boxes of 12 bags, rounded from the quantity typed; single bags keep the quantity.
  const chooseUnit = (ci, li, l, unit) => {
    const item = items.get(l.po_item_id);
    const patch = { stock_unit: unit };
    if (unit === 'box' && item) {
      const boxes = Math.max(1, Math.round(((Number(l.quantity) || 0) * bagsPer(item)) / BAGS_PER_BOX));
      patch.quantity = String((boxes * BAGS_PER_BOX) / bagsPer(item));
    }
    setLine(ci, li, patch);
  };
  const missingExpiry = allLines.some((l) => lineComplete(l) && !expiryOf(l));

  const save = useMutation({
    mutationFn: () => amazonAPI.saveCartons(s.id, toPayload(cartons)).then((r) => r.data),
    onSuccess: (data) => {
      setError(null);
      setCartons(data.cartons.length ? fromServer(data.cartons) : [emptyCarton()]);
      setDirty(false);
      onSaved(data);
      showToast('Cartons saved');
    },
    onError: (e) => { setError(e); showToast(errorMessage(e, 'Could not save the cartons'), 'error'); }
  });

  const autoPack = useMutation({
    mutationFn: () => amazonAPI.autoPack(s.id).then((r) => r.data),
    onSuccess: (data) => {
      setError(null);
      setCartons(fromServer(data.cartons));
      setDirty(false);
      setPackNotes(data.auto_pack?.notes || []);
      onSaved(data);
      showToast(`Packed ${data.cartons.length} carton(s)${data.auto_pack?.notes?.length ? ': see the notes' : ''}`);
    },
    onError: (e) => { setError(e); showToast(errorMessage(e, 'Could not auto pack'), 'error'); }
  });
  const confirmPack = () => {
    if (!s.cartons.length && !dirty) { autoPack.mutate(); return; }
    if (window.confirm('Auto pack replaces the current carton plan (including unsaved changes) with full cartons per SKU from the oldest batches. Continue?')) autoPack.mutate();
  };

  return (
    <>
      <Card title="Items to ship">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
              <tr>
                <th className="px-3 py-2">PO / item</th><th className="px-3 py-2">SKU</th><th className="px-3 py-2">Product</th>
                <th className="px-3 py-2 text-right">Ordered</th><th className="px-3 py-2 text-right">Limit</th>
                <th className="px-3 py-2 text-right">Other shipments</th><th className="px-3 py-2 text-right">Planned here</th><th className="px-3 py-2 text-right">Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {s.items.map((i) => {
                const left = remaining(i);
                return (
                  <tr key={i.id} className={i.recipe_id ? '' : 'bg-amber-50/50'}>
                    <td className="px-3 py-2 font-mono">{i.po_number} #{i.item_seq}</td>
                    <td className="px-3 py-2 font-mono">{i.vendor_sku || i.asin || '—'}</td>
                    <td className="px-3 py-2">{productLabel(i) || <span className="font-bold text-rose-700 inline-flex items-center gap-1"><AlertTriangle size={12} /> Not mapped</span>}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{orderedLabel(i)}</td>
                    <td className="px-3 py-2 text-right tabular-nums" title={i.accepted_qty != null ? 'Accepted by Amazon' : 'Ordered'}>{i.limit}{i.accepted_qty != null ? ' (acc.)' : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-500">{i.in_other_shipments || '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{plannedHere(i.id)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums font-bold ${left < 0 ? 'text-rose-700 bg-rose-50' : left === 0 ? 'text-emerald-700' : ''}`}>{left}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-slate-500">Quantities are in the PO's unit (cases or eaches). Unmapped items can't be packed until their SKU is mapped.</p>
      </Card>

      <Card title={`Cartons (${cartons.length})`} actions={editable && (
        <div className="flex flex-wrap gap-2">
          <button onClick={confirmPack} disabled={autoPack.isPending} title="One SKU per carton, oldest batch first: full cartons of 12 from boxes, the partial carton from single bags (no box is opened)"
            className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-white border rounded-lg disabled:opacity-60"><Wand2 size={14} /> {autoPack.isPending ? 'Packing…' : 'Auto pack (12 per box)'}</button>
          <button onClick={() => update((cs) => [...cs, emptyCarton()])} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-white border rounded-lg"><Plus size={14} /> Add carton</button>
        </div>
      )}>
        {suggestions.isError && <ErrorBox error={suggestions.error} fallback="Could not load batch suggestions" />}
        {packNotes.length > 0 && (
          <div role="status" className="text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 space-y-1">
            <p className="font-bold flex items-center gap-1"><AlertTriangle size={14} /> Auto pack: check these</p>
            {shortages.length > 0 && (
              <ul className="space-y-0.5">
                {shortages.map(({ item: i, bags }) => (
                  <li key={i.id} className="font-bold">
                    PO {i.po_number} #{i.item_seq} · {i.vendor_sku || i.asin}: {plural(bags, 'bag', 'bags')} missing (not packed). Boxes are never opened for Amazon:
                    open a box in Ready to Ship, or pack it by hand from another batch.
                  </li>
                ))}
              </ul>
            )}
            <ul className="list-disc pl-5 space-y-0.5">{packNotes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        )}
        {missingExpiry && (
          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex flex-wrap items-center gap-2">
            <AlertTriangle size={14} /> Some lines have no expiry date: their batch has no best before date. Set it on the batch in Production (Baking), or type the expiry on the line. The shipment can't be marked ready without it.
          </div>
        )}
        {cartons.length === 0 && <p className="text-xs text-slate-500">No cartons.</p>}

        {cartons.map((c, ci) => (
          <div key={c.key} className="border rounded-xl p-3 space-y-2">
            <div className="flex flex-wrap items-end gap-2">
              <span className="text-xs font-black text-slate-700 mr-2 self-center">Carton {ci + 1}</span>
              {/* Unsaved edits can renumber cartons, so the saved SSCC shows only while the plan matches the server. */}
              {!dirty && s.cartons[ci]?.sscc && <span className="text-xs font-mono text-slate-600 self-center mr-2" title="SSCC (carton label number)">(00) {s.cartons[ci].sscc}</span>}
              {!dirty && s.cartons[ci]?.amazon_carton_id && <span className="text-xs font-mono text-slate-600 self-center mr-2" title="Amazon carton ID">{s.cartons[ci].amazon_carton_id}</span>}
              {!dirty && s.cartons[ci]?.tracking_number && <span className="text-xs font-mono text-slate-600 self-center mr-2 inline-flex items-center gap-1" title="Tracking number"><Truck size={12} /> {s.cartons[ci].tracking_number}</span>}
              {[['weight_kg', 'Weight kg', '0.001'], ['length_cm', 'L cm', '0.1'], ['width_cm', 'W cm', '0.1'], ['height_cm', 'H cm', '0.1']].map(([f, label, step]) => (
                <label key={f} className="text-[10px] font-bold uppercase text-slate-500">
                  {label}
                  <input type="number" min={0} step={step} value={c[f]} disabled={!editable} onChange={(e) => setCarton(ci, f, e.target.value)} className={`${inputClass} !w-24 mt-0.5`} />
                </label>
              ))}
              {editable && (
                <div className="ml-auto flex gap-1">
                  <button onClick={() => update((cs) => [...cs.slice(0, ci + 1), { ...c, key: newKey(), items: c.items.map((l) => ({ ...l, key: newKey() })) }, ...cs.slice(ci + 1)])} className="p-1.5 text-slate-400 hover:text-slate-700" aria-label={`Duplicate carton ${ci + 1}`} title="Duplicate"><Copy size={14} /></button>
                  <button onClick={() => update((cs) => cs.filter((_, n) => n !== ci))} className="p-1.5 text-slate-400 hover:text-rose-700" aria-label={`Remove carton ${ci + 1}`} title="Remove"><Trash2 size={14} /></button>
                </div>
              )}
            </div>

            <table className="w-full text-left text-xs">
              <thead className="text-slate-500 font-bold uppercase border-b">
                <tr><th className="py-1 pr-2">PO item</th><th className="py-1 pr-2">Product</th><th className="py-1 pr-2">Batch</th><th className="py-1 pr-2 w-20">Qty</th><th className="py-1 pr-2">From stock</th><th className="py-1 pr-2">Lot</th><th className="py-1 pr-2">Expiry (BBD)</th><th className="py-1 pr-2">Manual expiry</th><th /></tr>
              </thead>
              <tbody className="divide-y">
                {c.items.map((l, li) => {
                  const item = items.get(l.po_item_id);
                  const batches = sugByItem.get(l.po_item_id)?.batches || [];
                  const expiry = expiryOf(l);
                  const st = stockOf(item, l);
                  return (
                    <tr key={l.key}>
                      <td className="py-1.5 pr-2">
                        {editable ? (
                          <select aria-label="PO item" value={l.po_item_id} onChange={(e) => setLine(ci, li, { po_item_id: e.target.value, batch_id: '', stock_unit: '' })} className={`${inputClass} !w-56`}>
                            <option value="">Choose…</option>
                            {s.items.map((i) => (
                              <option key={i.id} value={i.id} disabled={!i.recipe_id}>{i.po_number} #{i.item_seq} · {i.vendor_sku || i.asin}{i.recipe_id ? '' : ' (not mapped)'}</option>
                            ))}
                          </select>
                        ) : <span className="font-mono">{item ? `${item.po_number} #${item.item_seq} · ${item.vendor_sku || item.asin}` : '—'}</span>}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{item?.recipe_id ? `${item.recipe_name} ${item.format}` : '—'}</td>
                      <td className="py-1.5 pr-2">
                        {editable ? (
                          <select aria-label="Batch" value={l.batch_id} disabled={!l.po_item_id} onChange={(e) => setLine(ci, li, { batch_id: e.target.value })} className={`${inputClass} !w-72 font-mono`}>
                            <option value="">{suggestions.isPending ? 'Loading batches…' : batches.length ? 'Choose batch…' : 'No released stock'}</option>
                            {l.batch_id && !batches.some((b) => b.batch_id === l.batch_id) && <option value={l.batch_id}>{l.saved_lot || 'Saved batch'} (no stock listed)</option>}
                            {batches.map((b) => (
                              <option key={b.batch_id} value={b.batch_id}>
                                Batch {b.batch_number} · BBD {b.expiry_date || 'not set'} · {plural(b.boxes_on_hand, 'box', 'boxes')} / {plural(b.bags_on_hand, 'bag', 'bags')}
                              </option>
                            ))}
                          </select>
                        ) : <span className="font-mono">{lotOf(l) || '—'}</span>}
                      </td>
                      <td className="py-1.5 pr-2">
                        {editable
                          ? <input aria-label="Quantity" type="number" min={1} step={1} value={l.quantity} onChange={(e) => setLine(ci, li, { quantity: e.target.value })} className={`${inputClass} !w-20`} />
                          : <span className="tabular-nums">{l.quantity} {item?.ordered_unit || ''}</span>}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        {editable && item ? (
                          <select aria-label="Take from stock as" value={l.stock_unit || st?.unit || 'bag'} onChange={(e) => chooseUnit(ci, li, l, e.target.value)} className={`${inputClass} !w-32`}>
                            <option value="box" disabled={!canBox(item)}>Box{canBox(item) ? '' : ` (packs ${item.units_per_case})`}</option>
                            <option value="bag">Single bags</option>
                          </select>
                        ) : null}
                        {st && (
                          <span className={`block text-[10px] font-bold ${st.ok ? 'text-slate-600' : 'text-rose-700'}`}>
                            {st.ok ? stockLabel(st) : `${st.bags} bags is not whole boxes of 12`}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-2 font-mono font-bold">{lotOf(l) || '—'}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        {expiry
                          ? <>{day(expiry)} <span className="text-[10px] text-slate-500">{l.manual_expiry ? 'manual' : 'best before'}</span></>
                          : lineComplete(l) ? <span className="font-bold text-amber-700 inline-flex items-center gap-1"><AlertTriangle size={12} /> Missing</span> : '—'}
                      </td>
                      <td className="py-1.5 pr-2">
                        {editable
                          ? <input aria-label="Manual expiry date" type="date" value={l.manual_expiry} onChange={(e) => setLine(ci, li, { manual_expiry: e.target.value })} className={`${inputClass} !w-36`} />
                          : <span>{l.manual_expiry ? day(l.manual_expiry) : '—'}</span>}
                      </td>
                      <td className="py-1.5 text-right">
                        {editable && (
                          <button onClick={() => update((cs) => cs.map((x, n) => (n === ci ? { ...x, items: x.items.filter((_, m) => m !== li) } : x)))} className="p-1 text-slate-400 hover:text-rose-700" aria-label="Remove line"><Trash2 size={13} /></button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {editable && (
              <button onClick={() => update((cs) => cs.map((x, n) => (n === ci ? { ...x, items: [...x.items, emptyLine()] } : x)))} className="text-[11px] font-bold text-slate-600 flex items-center gap-1"><Plus size={12} /> Add line</button>
            )}
          </div>
        ))}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
          <p className="text-xs text-slate-600">
            {cartons.length} carton(s) · {allLines.reduce((a, l) => a + (Number(l.quantity) || 0), 0)} unit(s) · {fmt(cartons.reduce((a, c) => a + (Number(c.weight_kg) || 0), 0), 1)} kg
            {dirty && <span className="ml-2 font-bold text-amber-700">Unsaved changes</span>}
            <span className="block font-bold text-slate-800">
              Takes from stock: {plural(takes.box, 'box', 'boxes')} and {plural(takes.bag, 'single bag', 'single bags')}
              {s.status === 'draft' ? ' when marked ready' : ''}
            </span>
          </p>
          {editable && (
            <div className="flex flex-wrap items-center gap-2">
              {incomplete && <span className="text-[11px] text-slate-500">Every line needs a PO item, a batch and a whole quantity.</span>}
              {badUnit && <span className="text-[11px] font-bold text-rose-700">A box line must be whole boxes of 12 bags: change the quantity or use single bags.</span>}
              <button onClick={() => save.mutate()} disabled={!dirty || incomplete || badUnit || save.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-40">
                <Save size={14} /> {save.isPending ? 'Saving…' : 'Save cartons'}
              </button>
              <button onClick={onReady} disabled={dirty || moving || !s.cartons.length} title={dirty ? 'Save the cartons first' : ''} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-40">
                <PackageCheck size={14} /> Mark ready
              </button>
            </div>
          )}
        </div>
        {error && <ErrorBox error={error} fallback="Could not save the cartons" />}
        {s.status === 'ready' && <p className="text-[11px] text-slate-500">Ready: stock is deducted and the cartons are locked. {s.asn_transaction_id ? 'An ASN was already sent, so the contents can no longer change.' : 'Move it back to draft to change them.'}</p>}
      </Card>
    </>
  );
}

/** Tracking number (and, with AMZNCC, Amazon's carton ID) per carton, ready and later; saved in bulk. */
function CartonCodes({ shipment: s, editable, showToast, onSaved }) {
  const amzncc = s.carton_id_type === 'AMZNCC';
  const initial = s.cartons.map((c) => ({ tracking: c.tracking_number || '', amazon: c.amazon_carton_id || '' }));
  const [rows, setRows] = useState(initial);
  const [pasting, setPasting] = useState(null); // 'tracking' | 'amazon'
  const [pasteText, setPasteText] = useState('');
  const [error, setError] = useState(null);
  const total = s.cartons.length;
  const fields = amzncc ? ['tracking', 'amazon'] : ['tracking'];

  const errorOf = (field, n) => {
    const v = cleanCode(rows[n][field]);
    if (!v) return null;
    if (field === 'tracking' && !TRACKING_RE.test(v)) return '6-40 letters and digits';
    if (field === 'amazon' && !AMZNCC_RE.test(v)) return 'Starts with AMZNCC';
    return rows.some((r, i) => i < n && cleanCode(r[field]) === v) ? 'Already on another carton' : null;
  };
  const invalid = rows.some((_, n) => fields.some((f) => errorOf(f, n)));
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const setCell = (n, field, value) => setRows((rs) => rs.map((r, i) => (i === n ? { ...r, [field]: value } : r)));

  const fill = () => {
    const lines = pasteText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    setRows((rs) => rs.map((r, i) => (i < lines.length ? { ...r, [pasting]: lines[i] } : r)));
    if (lines.length !== total) showToast(`${lines.length} line(s) for ${total} carton(s): filled in order, check the rest`, 'error');
    setPasting(null);
    setPasteText('');
  };

  const save = useMutation({
    mutationFn: () => amazonAPI.saveTracking(s.id, s.cartons.map((c, n) => ({
      carton_number: c.carton_number,
      tracking_number: cleanCode(rows[n].tracking) || null,
      ...(amzncc ? { amazon_carton_id: cleanCode(rows[n].amazon) || null } : {})
    }))).then((r) => r.data),
    onSuccess: (data) => { setError(null); onSaved(data); showToast('Carton codes saved'); },
    onError: (e) => { setError(e); showToast(errorMessage(e, 'Could not save the carton codes'), 'error'); }
  });

  const label = { tracking: 'Tracking number', amazon: 'Amazon carton ID (AMZNCC…)' };
  return (
    <Card title={amzncc ? 'Tracking numbers and Amazon carton IDs' : 'Tracking numbers'} actions={editable && (
      <button onClick={() => save.mutate()} disabled={!dirty || invalid || save.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-40">
        <Save size={14} /> {save.isPending ? 'Saving…' : 'Save'}
      </button>
    )}>
      <p className="text-[11px] text-slate-500">
        One UPS tracking number per carton, from the shipping label PDF, so a lost box can be traced to its flavor.
        {amzncc && ' The Amazon carton ID is the code under the barcode on Amazon\'s carton label.'}
        {s.status !== 'ready' && ' The ASN was already sent: changes here reach Amazon only if the ASN is sent again.'}
      </p>
      {editable && (
        <div className="flex flex-wrap gap-2">
          {fields.map((f) => (
            <button key={f} onClick={() => { setPasting(pasting === f ? null : f); setPasteText(''); }} className="flex items-center gap-1 px-3 py-1.5 text-[11px] font-bold bg-white border rounded-lg">
              <ClipboardPaste size={13} /> Paste {f === 'tracking' ? 'tracking numbers' : 'Amazon carton IDs'}
            </button>
          ))}
        </div>
      )}
      {pasting && (
        <div className="border rounded-lg p-3 bg-slate-50 space-y-2">
          <label htmlFor="as-paste" className="block text-xs font-bold text-slate-700">One {pasting === 'tracking' ? 'tracking number' : 'Amazon carton ID'} per line, in carton order (1 to {total})</label>
          <textarea id="as-paste" rows={Math.min(total, 8)} value={pasteText} onChange={(e) => setPasteText(e.target.value)} className={`${inputClass} font-mono`} />
          <div className="flex gap-2">
            <button onClick={fill} disabled={!pasteText.trim()} className="px-3 py-1.5 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-40">Fill cartons in order</button>
            <button onClick={() => setPasting(null)} className="px-3 py-1.5 text-xs font-bold text-slate-500">Cancel</button>
          </div>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
            <tr><th className="px-3 py-2">Carton</th>{fields.map((f) => <th key={f} className="px-3 py-2">{label[f]}</th>)}</tr>
          </thead>
          <tbody className="divide-y">
            {s.cartons.map((c, n) => (
              <tr key={c.id}>
                <td className="px-3 py-2"><span className="font-bold">Carton {c.carton_number} of {total}</span> <span className="text-slate-500">— {cartonContents(c)}</span></td>
                {fields.map((f) => {
                  const err = errorOf(f, n);
                  return (
                    <td key={f} className="px-3 py-1.5">
                      <input aria-label={`${label[f]}, carton ${c.carton_number}`} value={rows[n][f]} disabled={!editable} maxLength={60}
                        onChange={(e) => setCell(n, f, e.target.value)} aria-invalid={!!err}
                        className={`${inputClass} !w-64 font-mono uppercase ${err ? '!border-rose-400' : ''}`} />
                      {err && <span className="block text-[10px] font-bold text-rose-700 mt-0.5">{err}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <ErrorBox error={error} fallback="Could not save the carton codes" />}
    </Card>
  );
}
