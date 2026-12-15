import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileUp, X } from 'lucide-react';
import { amazonAPI, errorMessage } from '../../api/client';
import { ErrorBox, Spinner, VcBadge, day } from './amazonUi';

const MAX_BYTES = 2 * 1024 * 1024;

// Two Vendor Central exports, told apart by their header row.
const TYPES = {
  po: {
    label: 'Purchase order items export',
    where: 'Orders → Purchase orders → export dropdown → Export PO items to CSV',
    run: (csv, dryRun) => amazonAPI.importPoItems(csv, dryRun)
  },
  shipments: {
    label: 'Shipment details export',
    where: 'Shipments → Download/export data',
    run: (csv, dryRun) => amazonAPI.importShipmentDetails(csv, dryRun)
  }
};

function detectType(csv) {
  const first = csv.replace(/^﻿/, '').split(/\r?\n/, 1)[0].toLowerCase();
  const cols = first.split(',').map((c) => c.replace(/"/g, '').trim());
  if (cols.includes('model number') && cols.includes('requested quantity')) return 'po';
  if (cols.includes('arn') && cols.includes('total cartons')) return 'shipments';
  return null;
}

// ---- shipment details export ----

// One row per ARN, whatever the importer decided to do with it.
function shipmentRows(r) {
  return [
    ...r.created.map((x) => ({ ...x, action: 'create', text: 'Create a draft shipment' })),
    ...r.attached.map((x) => ({ ...x, action: 'attach', text: 'Attach the ARN to the matching draft' })),
    ...r.updated.map((x) => ({ ...x, action: 'update', text: x.changed.length ? `Update: ${x.changed.join(', ')}` : 'Already up to date' })),
    ...r.skipped.map((x) => ({ ...x, action: 'skip', text: x.reason }))
  ];
}
const ACTION_STYLES = {
  create: 'bg-emerald-50 text-emerald-700', attach: 'bg-blue-50 text-blue-700',
  update: 'bg-amber-50 text-amber-700', skip: 'bg-rose-50 text-rose-700'
};
const ACTION_LABELS = { create: 'Create', attach: 'Attach', update: 'Update', skip: 'Skip' };
const shipmentsDoable = (r) => r.created.length + r.attached.length + r.updated.length;

function ShipmentsPreview({ preview }) {
  const rows = shipmentRows(preview);
  return (
    <>
      {preview.unknown_pos.length > 0 && (
        <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1">
          <p className="font-bold flex items-center gap-1"><AlertTriangle size={14} /> {preview.unknown_pos.length} purchase order(s) in this file are not in the ERP: import the PO items file first.</p>
          <p className="font-mono">{preview.unknown_pos.join(', ')}</p>
          <p>Shipments are created only for the POs the ERP already has.</p>
        </div>
      )}
      {rows.length === 0 && <p className="text-xs text-slate-500">The file has no shipments.</p>}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-bold uppercase border-y">
              <tr>
                <th className="px-3 py-2">ARN</th><th className="px-3 py-2">FC</th><th className="px-3 py-2">POs</th><th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Pickup</th><th className="px-3 py-2">Carrier</th><th className="px-3 py-2 text-right">Cartons</th><th className="px-3 py-2 text-right">Weight</th>
                <th className="px-3 py-2">What will happen</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, n) => (
                <tr key={`${r.arn || 'none'}-${n}`}>
                  <td className="px-3 py-2 font-mono font-bold">{r.arn || '—'}</td>
                  <td className="px-3 py-2 font-mono">{r.info?.fc || '—'}</td>
                  <td className="px-3 py-2 font-mono">{(r.po_numbers || []).join(', ') || '—'}</td>
                  <td className="px-3 py-2">{r.info?.vc_status ? <VcBadge status={r.info.vc_status} /> : '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{day(r.info?.scheduled_pickup_date || r.info?.requested_pickup_date)}</td>
                  <td className="px-3 py-2">{r.info?.carrier || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.info?.total_cartons ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{r.info?.weight_lbs != null ? `${r.info.weight_lbs} lbs` : '—'}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-full mr-1 ${ACTION_STYLES[r.action]}`}>{ACTION_LABELS[r.action]}</span>
                    <span className={r.action === 'skip' ? 'text-rose-700' : 'text-slate-600'}>{r.text}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ---- PO items export ----

const qty = (n) => (n == null ? '—' : n);
const poDoable = (r) => r.created.length + r.updated.length;

function UnmappedBox({ skus, isAdmin, onOpenMapping, onClose }) {
  if (!skus.length) return null;
  return (
    <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1">
      <p className="font-bold flex items-center gap-1"><AlertTriangle size={14} /> {skus.length} SKU(s) are not mapped to a product yet (they are kept for review, never guessed):</p>
      <p className="font-mono">{skus.map((u) => u.vendor_sku).join(', ')}</p>
      {isAdmin
        ? <button onClick={() => { onClose(); onOpenMapping(); }} className="font-bold underline">Open SKU mapping →</button>
        : <p>Ask an administrator to map them.</p>}
    </div>
  );
}

function PoPreview({ preview, isAdmin, onOpenMapping, onClose }) {
  return (
    <>
      <p className="text-xs text-slate-600">
        {preview.totals.pos} purchase order(s), {preview.totals.lines} line(s)
        {preview.totals.cancelled_lines > 0 && <>, {preview.totals.cancelled_lines} cancelled</>}.
        {' '}{preview.created.length} new, {preview.updated.length} already in the ERP.
      </p>
      <UnmappedBox skus={preview.unmapped_skus} isAdmin={isAdmin} onOpenMapping={onOpenMapping} onClose={onClose} />
      {preview.warnings.length > 0 && (
        <ul className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 list-disc pl-6">
          {preview.warnings.map((w, n) => <li key={n}>{w}</li>)}
        </ul>
      )}
      {preview.skipped.length > 0 && (
        <ul className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 list-disc pl-6">
          {preview.skipped.map((x) => <li key={x.po}><span className="font-mono font-bold">{x.po}</span>: {x.reason} (this PO is skipped)</li>)}
        </ul>
      )}
      <div className="space-y-3">
        {preview.details.map((d) => (
          <div key={d.po} className="border rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-slate-50 px-3 py-2 text-xs">
              <span className="font-mono font-bold text-slate-800">{d.po}</span>
              <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${d.action === 'create' ? ACTION_STYLES.create : ACTION_STYLES.update}`}>
                {d.action === 'create' ? 'New PO' : d.changed.length ? `Update: ${d.changed.join(', ')}` : 'Already up to date'}
              </span>
              {d.vc_status && <VcBadge status={d.vc_status} />}
              <span className="text-slate-600">FC <b className="font-mono">{d.fc || '—'}</b></span>
              <span className="text-slate-600">Window {d.window_start ? `${day(d.window_start)} – ${day(d.window_end)}` : '—'}</span>
              <span className="text-slate-600">Cancel deadline {day(d.cancel_deadline)}</span>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500 font-bold uppercase border-b">
                <tr>
                  <th className="px-3 py-1.5">SKU</th><th className="px-3 py-1.5">Product</th><th className="px-3 py-1.5 text-right">Requested</th>
                  <th className="px-3 py-1.5 text-right">Accepted</th><th className="px-3 py-1.5 text-right">Remaining</th><th className="px-3 py-1.5">Availability</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {d.lines.map((l) => (
                  <tr key={l.vendor_sku} className={l.cancelled ? 'text-slate-400 bg-slate-50/60' : !l.mapped ? 'bg-amber-50/70' : ''}>
                    <td className="px-3 py-1.5 font-mono">
                      {l.vendor_sku}
                      {!l.mapped && <span className="ml-1 text-[10px] font-bold text-amber-800">not mapped</span>}
                    </td>
                    <td className="px-3 py-1.5 max-w-xs truncate" title={l.product_name || ''}>{l.product_name || '—'}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{qty(l.requested)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{qty(l.accepted)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{qty(l.remaining)}</td>
                    <td className="px-3 py-1.5">{l.availability || '—'}{l.cancelled && <span className="ml-1 text-[10px] font-bold uppercase">cancelled</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </>
  );
}

// ---- dialog ----

export default function ImportDialog({ onClose, showToast, isAdmin = false, onOpenMapping = () => {} }) {
  const qc = useQueryClient();
  const input = useRef(null);
  const [file, setFile] = useState(null); // { name, csv, type }
  const [readError, setReadError] = useState(null);
  const [preview, setPreview] = useState(null);
  const [done, setDone] = useState(null);

  const run = useMutation({
    mutationFn: ({ type, csv, dryRun }) => TYPES[type].run(csv, dryRun).then((r) => r.data),
    onSuccess: (data, { type, dryRun }) => {
      if (dryRun) { setPreview(data); return; }
      setDone(data);
      setPreview(null);
      qc.invalidateQueries({ queryKey: ['amazon'] });
      showToast(type === 'po'
        ? `Vendor Central import: ${data.created.length} PO(s) created, ${data.updated.length} updated`
        : `Vendor Central import: ${data.created.length} created, ${data.attached.length} attached, ${data.updated.length} updated`);
    },
    onError: (e) => showToast(errorMessage(e, 'Could not import the file'), 'error')
  });

  const pick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    setPreview(null); setDone(null); setReadError(null); run.reset();
    if (!f) { setFile(null); return; }
    if (f.size > MAX_BYTES) { setFile(null); setReadError('The file is over 2 MB. Export a shorter date range from Vendor Central.'); return; }
    try {
      const csv = await f.text();
      const type = detectType(csv);
      if (!type) {
        setFile({ name: f.name, csv, type: null });
        setReadError('This does not look like a Vendor Central export. Expected the PO items export (columns “Model number”, “Requested quantity”) or the shipment details export (columns “ARN”, “Total cartons”).');
        return;
      }
      setFile({ name: f.name, csv, type });
      run.mutate({ type, csv, dryRun: true });
    } catch {
      setFile(null);
      setReadError('Could not read the file.');
    }
  };

  const type = file?.type;
  const doable = preview ? (type === 'po' ? poDoable(preview) : shipmentsDoable(preview)) : 0;
  const unit = type === 'po' ? 'purchase order' : 'shipment';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="Import from Vendor Central" className="relative bg-white w-full max-w-6xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">Import from Vendor Central</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close"><X size={20} /></button>
        </div>

        <div className="text-xs text-slate-600 space-y-1">
          <p>Choose a CSV exported from Vendor Central; the type is detected from its columns. You see what would change first; nothing is saved until you confirm.</p>
          <ul className="list-disc pl-5 text-slate-500">
            <li><b>{TYPES.po.label}</b> (purchase orders and their items): {TYPES.po.where}. Import this first.</li>
            <li><b>{TYPES.shipments.label}</b> (ARN, carrier, pickup): {TYPES.shipments.where}.</li>
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input ref={input} id="amz-import-file" type="file" accept=".csv,text/csv" onChange={pick} className="sr-only" />
          <button onClick={() => input.current?.click()} disabled={run.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-60">
            <FileUp size={14} /> {file ? 'Choose another file' : 'Choose CSV file'}
          </button>
          {file && <span className="text-xs text-slate-600 font-mono">{file.name}</span>}
          {type && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">Detected: {TYPES[type].label}</span>}
        </div>

        {readError && <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{readError}</p>}
        {run.isPending && <Spinner label={preview || done ? 'Importing…' : 'Reading the file…'} />}
        {run.isError && <ErrorBox error={run.error} fallback="Could not import the file" />}

        {preview && (
          <>
            {type === 'po'
              ? <PoPreview preview={preview} isAdmin={isAdmin} onOpenMapping={onOpenMapping} onClose={onClose} />
              : <ShipmentsPreview preview={preview} />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">
                {type === 'po' ? 'Nothing is deleted: items missing from the file stay, and cartons and shipments are not touched.' : 'Cartons, stock and shipment status are never changed by this import.'}
              </p>
              <div className="flex gap-2">
                <button onClick={onClose} className="px-3 py-2 text-xs font-bold text-slate-500">Cancel</button>
                <button onClick={() => run.mutate({ type, csv: file.csv, dryRun: false })} disabled={run.isPending || doable === 0}
                  className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-40">
                  Import {doable} {unit}(s)
                </button>
              </div>
            </div>
          </>
        )}

        {done && (
          <div className="space-y-3">
            <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-2">
              <CheckCircle2 size={16} />
              {type === 'po'
                ? <>Imported: {done.created.length} purchase order(s) created, {done.updated.length} updated{done.skipped.length ? `, ${done.skipped.length} skipped` : ''} ({done.totals.lines} line(s)).</>
                : <>Imported: {done.created.length} created, {done.attached.length} attached to a draft, {done.updated.length} updated{done.skipped.length ? `, ${done.skipped.length} skipped` : ''}.</>}
            </p>
            {done.skipped.length > 0 && (
              <ul className="text-xs text-rose-700 list-disc pl-5">
                {done.skipped.map((x, n) => <li key={n}><span className="font-mono">{x.po || x.arn || 'no ARN'}</span>: {x.reason}</li>)}
              </ul>
            )}
            {type === 'po' && <UnmappedBox skus={done.unmapped_skus} isAdmin={isAdmin} onOpenMapping={onOpenMapping} onClose={onClose} />}
            {type === 'shipments' && done.unknown_pos.length > 0 && (
              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Not in the ERP yet (import the PO items file first): <span className="font-mono">{done.unknown_pos.join(', ')}</span>
              </p>
            )}
            <div className="flex justify-end"><button onClick={onClose} className="px-4 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg">Close</button></div>
          </div>
        )}
      </div>
    </div>
  );
}
