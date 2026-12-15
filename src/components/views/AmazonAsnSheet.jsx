import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ClipboardCopy, Download, FileSpreadsheet, XCircle } from 'lucide-react';
import { amazonAPI, errorMessage } from '../../api/client';
import { Card } from '../ui';
import { ErrorBox, Spinner, day } from './amazonUi';

const btn = 'flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-lg disabled:opacity-40';

// The file as base64 (in slices: one String.fromCharCode call cannot take a whole file).
async function toBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function Step({ n, title, children }) {
  return (
    <li className="flex gap-3">
      <span className="shrink-0 w-6 h-6 rounded-full bg-slate-800 text-white text-xs font-bold flex items-center justify-center mt-0.5">{n}</span>
      <div className="flex-1 min-w-0 space-y-2">
        <p className="text-xs font-bold text-slate-800">{title}</p>
        {children}
      </div>
    </li>
  );
}

/**
 * File mode: fill Amazon's own ASN spreadsheet. Before: carton count + tracking IDs to enter in Vendor Central.
 * Then: choose the downloaded template (checked, nothing saved), see the result, download the filled file.
 */
export default function AsnSheetCard({ shipment: s, canEdit, showToast, onSaved }) {
  const [file, setFile] = useState(null); // { name, base64 }
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  // Keyed on updated_at: a changed tracking number or carton gives a fresh list.
  const prep = useQuery({
    queryKey: ['amazon', 'shipment', s.id, 'asn-sheet-prep', s.updated_at],
    queryFn: () => amazonAPI.getAsnSheetPrep(s.id).then((r) => r.data)
  });

  const check = useMutation({
    mutationFn: (f) => amazonAPI.checkAsnSheet(s.id, f.base64).then((r) => r.data),
    onSuccess: (data) => { setReport(data); setError(null); },
    onError: (e) => { setReport(null); setError(e); }
  });
  const download = useMutation({
    mutationFn: () => amazonAPI.downloadAsnSheet(s.id, file.base64).then((r) => r.data),
    onSuccess: async (blob) => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `ASN ${report.asn_number} filled.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
      setDone(true); setError(null);
      showToast('Filled ASN file downloaded');
      amazonAPI.getShipment(s.id).then((r) => onSaved(r.data)).catch(() => {}); // the AMZNCC codes are now on the cartons
    },
    onError: (e) => { setError(e); showToast(errorMessage(e, 'Could not fill the ASN file'), 'error'); }
  });

  const choose = async (e) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    setDone(false); setReport(null); setError(null);
    try {
      const f = { name: picked.name, base64: await toBase64(picked) };
      setFile(f);
      check.mutate(f);
    } catch (err) { setError(err); }
  };
  const copy = () => navigator.clipboard?.writeText(prep.data.tracking_text).then(
    () => showToast('Tracking IDs copied'), () => showToast('Could not copy: select the text and copy it', 'error')
  );

  const p = prep.data;
  return (
    <Card title="ASN spreadsheet (file method)">
      <ol className="space-y-5">
        <Step n={1} title="Before you download in Vendor Central">
          {prep.isPending && <Spinner label="Loading…" />}
          {prep.isError && <ErrorBox error={prep.error} fallback="Could not load the carton list" />}
          {p && (
            <>
              <p className="text-xs text-slate-600">
                In Vendor Central: Shipments → ARN → Submit ASN → non-Websheet → Use spreadsheet → Continue to step 2. Set the carton count to{' '}
                <b>{p.carton_count}</b>{p.mode === 'SP' && <>, paste these IDs into “Please enter SP IDs”</>}, then click <b>Download spreadsheet</b>.
              </p>
              {p.tracking_ids.length > 0 && (
                <div className="space-y-1">
                  <textarea readOnly rows={Math.min(p.tracking_ids.length, 6)} value={p.tracking_text} aria-label="Tracking IDs, one per line"
                    className="w-full font-mono text-xs border rounded-lg px-2 py-1.5 bg-slate-50" />
                  <button onClick={copy} className={`${btn} bg-white border`}><ClipboardCopy size={14} /> Copy tracking IDs</button>
                </div>
              )}
              {p.missing.length > 0 && (
                <ul className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1">
                  {p.missing.map((m) => <li key={m} className="text-xs text-amber-800 flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {m}</li>)}
                </ul>
              )}
            </>
          )}
        </Step>

        <Step n={2} title="Choose the spreadsheet you downloaded">
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <input type="file" accept=".xlsx" onChange={choose} className="sr-only" id="asn-sheet-file" aria-label="ASN spreadsheet (.xlsx)" />
              <label htmlFor="asn-sheet-file" className={`${btn} bg-slate-800 text-white cursor-pointer`}><FileSpreadsheet size={14} /> {file ? 'Choose another file' : 'Choose .xlsx file'}</label>
              {file && <span className="text-xs font-mono text-slate-600">{file.name}</span>}
              {check.isPending && <Spinner label="Checking…" />}
            </div>
          ) : <p className="text-xs text-slate-500">Only an administrator or shipping clerk can fill the file.</p>}
          <p className="text-[11px] text-slate-500">The file is checked against this shipment; nothing is saved yet.</p>
        </Step>

        <Step n={3} title="Result">
          {error && <ErrorBox error={error} fallback="Could not read the file" />}
          {!report && !error && <p className="text-xs text-slate-400">Choose the file in step 2.</p>}
          {report && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600">Amazon ASN number in the file: <b className="font-mono">{report.asn_number}</b> · {report.boxes} box(es), {report.lines} line(s)</p>
              {report.errors.length > 0 && (
                <ul className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 space-y-1">
                  {report.errors.map((m) => <li key={m} className="text-xs text-rose-700 flex items-start gap-1.5"><XCircle size={13} className="mt-0.5 shrink-0" /> {m}</li>)}
                </ul>
              )}
              {report.warnings.length > 0 && (
                <ul className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1">
                  {report.warnings.map((m) => <li key={m} className="text-xs text-amber-800 flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {m}</li>)}
                </ul>
              )}
              {report.ok && <p className="text-xs font-bold text-emerald-700 flex items-center gap-1"><CheckCircle2 size={14} /> The file matches the shipment and can be filled.</p>}
              {report.cartons.length > 0 && (
                <div className="overflow-x-auto border rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                      <tr><th className="px-3 py-2 text-left">Box</th><th className="px-3 py-2 text-left">AMZNCC code</th><th className="px-3 py-2 text-left">PO / SKU</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-left">Lot</th><th className="px-3 py-2 text-left">Expiry</th></tr>
                    </thead>
                    <tbody className="divide-y">
                      {report.cartons.map((c) => (c.items.length ? c.items : [null]).map((i, n) => (
                        <tr key={`${c.box}-${n}`}>
                          <td className="px-3 py-2 font-bold">{n === 0 ? c.box : ''}</td>
                          <td className="px-3 py-2 font-mono">{n === 0 ? c.amzncc : ''}</td>
                          <td className="px-3 py-2 font-mono">{i ? `${i.po} / ${i.sku}` : <span className="text-slate-400">empty</span>}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{i ? i.qty : ''}</td>
                          <td className="px-3 py-2 font-mono">{i?.lot || ''}</td>
                          <td className="px-3 py-2">{i?.expiry ? day(i.expiry) : ''}</td>
                        </tr>
                      )))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </Step>

        <Step n={4} title="Download the filled file">
          <button onClick={() => download.mutate()} disabled={!canEdit || !report?.ok || download.isPending}
            title={report?.ok ? '' : 'Fix the problems in step 3 first'} className={`${btn} bg-emerald-600 hover:bg-emerald-700 text-white`}>
            <Download size={14} /> {download.isPending ? 'Preparing…' : 'Download filled ASN file'}
          </button>
          {done && (
            <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              In Vendor Central, upload this file under “Choose file to upload” and click “Upload and continue to step 3”. Check that the status says DONE.
            </p>
          )}
          <p className="text-[11px] text-slate-500">Downloading saves the Amazon box codes (AMZNCC) on the cartons and the ASN number on the shipment.</p>
        </Step>
      </ol>
    </Card>
  );
}
