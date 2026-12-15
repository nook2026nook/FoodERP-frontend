import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileUp, X } from 'lucide-react';
import { amazonAPI, errorMessage } from '../../api/client';
import { ErrorBox, Spinner, VcBadge, day } from './amazonUi';

const MAX_BYTES = 2 * 1024 * 1024;

// One row per ARN, whatever the importer decided to do with it.
function previewRows(r) {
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
const doable = (r) => r.created.length + r.attached.length + r.updated.length;

export default function ImportDialog({ onClose, showToast }) {
  const qc = useQueryClient();
  const input = useRef(null);
  const [file, setFile] = useState(null); // { name, csv }
  const [readError, setReadError] = useState(null);
  const [preview, setPreview] = useState(null);
  const [done, setDone] = useState(null);

  const run = useMutation({
    mutationFn: ({ csv, dryRun }) => amazonAPI.importShipmentDetails(csv, dryRun).then((r) => r.data),
    onSuccess: (data, { dryRun }) => {
      if (dryRun) { setPreview(data); return; }
      setDone(data);
      setPreview(null);
      qc.invalidateQueries({ queryKey: ['amazon'] });
      showToast(`Vendor Central import: ${data.created.length} created, ${data.attached.length} attached, ${data.updated.length} updated`);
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
      setFile({ name: f.name, csv });
      run.mutate({ csv, dryRun: true });
    } catch {
      setFile(null);
      setReadError('Could not read the file.');
    }
  };

  const rows = preview ? previewRows(preview) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="Import from Vendor Central" className="relative bg-white w-full max-w-6xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">Import shipment details from Vendor Central</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close"><X size={20} /></button>
        </div>

        <p className="text-xs text-slate-600">
          In Vendor Central go to <b>Shipments → Download/export data</b>, then choose the file here. You will see what would change first; nothing is saved until you confirm.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <input ref={input} id="amz-import-file" type="file" accept=".csv,text/csv" onChange={pick} className="sr-only" />
          <button onClick={() => input.current?.click()} disabled={run.isPending} className="flex items-center gap-1 px-3 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg disabled:opacity-60">
            <FileUp size={14} /> {file ? 'Choose another file' : 'Choose CSV file'}
          </button>
          {file && <span className="text-xs text-slate-600 font-mono">{file.name}</span>}
        </div>

        {readError && <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{readError}</p>}
        {run.isPending && <Spinner label={preview || done ? 'Importing…' : 'Reading the file…'} />}
        {run.isError && <ErrorBox error={run.error} fallback="Could not import the file" />}

        {preview && (
          <>
            {preview.unknown_pos.length > 0 && (
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1">
                <p className="font-bold flex items-center gap-1"><AlertTriangle size={14} /> {preview.unknown_pos.length} purchase order(s) in this file are not in the ERP: import these POs first.</p>
                <p className="font-mono">{preview.unknown_pos.join(', ')}</p>
                <p>Importing purchase orders from a file comes later. Shipments are created only for the POs the ERP already has.</p>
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">Cartons, stock and shipment status are never changed by this import.</p>
              <div className="flex gap-2">
                <button onClick={onClose} className="px-3 py-2 text-xs font-bold text-slate-500">Cancel</button>
                <button onClick={() => run.mutate({ csv: file.csv, dryRun: false })} disabled={run.isPending || doable(preview) === 0}
                  className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-40">
                  Import {doable(preview)} shipment(s)
                </button>
              </div>
            </div>
          </>
        )}

        {done && (
          <div className="space-y-3">
            <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-2">
              <CheckCircle2 size={16} />
              Imported: {done.created.length} created, {done.attached.length} attached to a draft, {done.updated.length} updated
              {done.skipped.length ? `, ${done.skipped.length} skipped` : ''}.
            </p>
            {done.skipped.length > 0 && (
              <ul className="text-xs text-rose-700 list-disc pl-5">
                {done.skipped.map((x, n) => <li key={n}><span className="font-mono">{x.arn || 'no ARN'}</span>: {x.reason}</li>)}
              </ul>
            )}
            {done.unknown_pos.length > 0 && (
              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Not in the ERP yet (import these POs first): <span className="font-mono">{done.unknown_pos.join(', ')}</span>
              </p>
            )}
            <div className="flex justify-end"><button onClick={onClose} className="px-4 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg">Close</button></div>
          </div>
        )}
      </div>
    </div>
  );
}
