import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, RotateCcw, Send, XCircle } from 'lucide-react';
import { amazonAPI, errorMessage } from '../../api/client';
import { Card } from '../ui';
import { ErrorBox, Spinner, dateTime } from './amazonUi';
import AsnSheetCard from './AmazonAsnSheet';

const AUTO_CHECK_MS = 60 * 1000;
const btn = 'flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-lg disabled:opacity-40';

/** ASN (shipment notice to Amazon) for ready shipments and later: preview, send, status, fix and resend. */
export default function AsnPanel({ shipment: s, canEdit, isAdmin, showToast, onSaved, onOpenSettings }) {
  const amazon = useQuery({ queryKey: ['amazon', 'status'], queryFn: () => amazonAPI.getStatus().then((r) => r.data) });
  const [showJson, setShowJson] = useState(false);
  const [error, setError] = useState(null);
  const ready = s.status === 'ready';
  // Keyed on updated_at: header, carton or status changes give a fresh preview.
  const preview = useQuery({
    queryKey: ['amazon', 'shipment', s.id, 'asn-preview', s.updated_at],
    queryFn: () => amazonAPI.getAsnPreview(s.id).then((r) => r.data),
    // File mode has no API ASN: the spreadsheet card below replaces the preview and the send button.
    enabled: ready && amazon.data?.connection_mode === 'api'
  });

  const after = (data) => { setError(null); onSaved(data); };
  const fail = (fallback) => (e) => { setError(e); showToast(errorMessage(e, fallback), 'error'); };

  const submit = useMutation({
    mutationFn: () => amazonAPI.submitAsn(s.id).then((r) => r.data),
    onSuccess: (data) => { after(data); showToast(`ASN sent to Amazon (${data.asn_result.type})`); },
    onError: (e) => { fail('Could not send the ASN')(e); preview.refetch(); }
  });
  const check = useMutation({
    mutationFn: () => amazonAPI.checkAsn(s.id).then((r) => r.data),
    onSuccess: (data, { auto } = {}) => {
      after(data);
      const st = data.asn_result.transactionStatus;
      if (st === 'Success') showToast('Amazon accepted the ASN');
      else if (st === 'Failure') showToast('Amazon rejected the ASN: see the errors', 'error');
      else if (!auto) showToast('Amazon is still processing the ASN');
    },
    // A failed automatic check shows in the panel only, not as a toast every minute.
    onError: (e, { auto } = {}) => (auto ? setError(e) : fail('Could not check the ASN status')(e))
  });
  const reopen = useMutation({
    mutationFn: () => amazonAPI.moveShipment(s.id, 'reopen').then((r) => r.data),
    onSuccess: (data) => { after(data); showToast('Reopened: fix the details, then send the ASN again (as a replacement)'); },
    onError: fail('Could not reopen the shipment')
  });

  // While Amazon is processing: check every minute; stops once the status leaves asn_submitted.
  const checkRef = useRef(check);
  checkRef.current = check;
  useEffect(() => {
    if (s.status !== 'asn_submitted' || !canEdit) return undefined;
    const timer = setInterval(() => {
      if (!checkRef.current.isPending) checkRef.current.mutate({ auto: true });
    }, AUTO_CHECK_MS);
    return () => clearInterval(timer);
  }, [s.status, canEdit]);

  const problems = preview.data?.problems || [];
  const confirmSend = () => {
    const replace = Boolean(s.asn_transaction_id);
    if (window.confirm(`This sends the shipment notice to Amazon.${replace ? '\n\nIt replaces the ASN Amazon rejected.' : ''}\n\nAfter that the stock stays shipped: the shipment can no longer go back to draft or be cancelled.`)) {
      submit.mutate();
    }
  };

  if (ready && amazon.data?.connection_mode === 'file') {
    return <AsnSheetCard shipment={s} canEdit={canEdit} showToast={showToast} onSaved={onSaved} />;
  }

  return (
    <Card title="ASN (shipment notice to Amazon)">
      {ready && (
        <div className="space-y-3">
          {s.asn_transaction_id && (
            <p className="text-xs text-slate-600">Amazon rejected the last ASN. Fix the details, then send it again: it goes as a replacement of transaction <span className="font-mono">{s.asn_transaction_id}</span>.</p>
          )}
          {preview.isPending && <Spinner label="Checking the ASN…" />}
          {preview.isError && <ErrorBox error={preview.error} fallback="Could not build the ASN preview" />}
          {preview.data && (problems.length ? (
            <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 space-y-1">
              <p className="text-xs font-bold text-rose-800">Fix these before sending:</p>
              <ul className="space-y-1">
                {problems.map((p) => (
                  <li key={p} className="text-xs text-rose-700 flex items-start gap-1.5"><XCircle size={13} className="mt-0.5 shrink-0" /> {p}</li>
                ))}
              </ul>
              {isAdmin && problems.some((p) => /Amazon settings/.test(p)) && (
                <button onClick={onOpenSettings} className="text-xs font-bold underline text-rose-800">Open Amazon Settings →</button>
              )}
            </div>
          ) : (
            <p className="text-xs font-bold text-emerald-700 flex items-center gap-1"><CheckCircle2 size={14} /> The ASN is complete and can be sent.</p>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => { setShowJson((v) => !v); preview.refetch(); }} className={`${btn} bg-white border`}>
              <RefreshCw size={14} /> {showJson ? 'Hide ASN preview' : 'Preview ASN'}
            </button>
            {canEdit && (amazon.data?.configured === false
              ? <span className="text-xs font-bold text-slate-500">Amazon is not connected yet</span>
              : (
                <button onClick={confirmSend} disabled={!amazon.data || !preview.data || problems.length > 0 || submit.isPending}
                  title={problems.length ? 'Fix the problems first' : ''} className={`${btn} bg-emerald-600 hover:bg-emerald-700 text-white`}>
                  <Send size={14} /> {submit.isPending ? 'Sending…' : 'Send ASN to Amazon'}
                </button>
              ))}
          </div>
          {showJson && preview.data && (
            <details open className="border rounded-lg">
              <summary className="cursor-pointer px-3 py-2 text-xs font-bold text-slate-600">JSON that would be sent (shipmentConfirmations)</summary>
              <pre className="text-[11px] leading-snug bg-slate-900 text-slate-100 p-3 overflow-auto max-h-96 rounded-b-lg">{JSON.stringify(preview.data.body, null, 2)}</pre>
            </details>
          )}
        </div>
      )}

      {s.status === 'asn_submitted' && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
          <div className="text-xs text-blue-900 space-y-0.5">
            <p className="font-bold flex items-center gap-1"><Clock size={14} /> Waiting for Amazon</p>
            <p>Transaction <span className="font-mono">{s.asn_transaction_id}</span> · sent {dateTime(s.asn_submitted_at)}</p>
            {canEdit && <p className="text-blue-700">Checked automatically every minute while this screen is open.</p>}
          </div>
          {canEdit && (
            <button onClick={() => check.mutate()} disabled={check.isPending} className={`${btn} bg-white border border-blue-200 text-blue-800`}>
              <RefreshCw size={14} className={check.isPending ? 'animate-spin' : ''} /> {check.isPending ? 'Checking…' : 'Check status'}
            </button>
          )}
        </div>
      )}

      {s.status === 'asn_accepted' && (
        <p className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-1">
          <CheckCircle2 size={14} /> Accepted by Amazon <span className="font-normal font-mono ml-1">{s.asn_transaction_id}</span>
          {s.asn_submitted_at && <span className="font-normal ml-1">· sent {dateTime(s.asn_submitted_at)}</span>}
        </p>
      )}

      {s.status === 'asn_rejected' && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 space-y-2">
          <p className="text-xs font-bold text-rose-800 flex items-center gap-1"><AlertTriangle size={14} /> Amazon rejected the ASN</p>
          <p className="text-xs text-rose-700 whitespace-pre-line font-mono">{s.asn_status_message || 'No error message from Amazon.'}</p>
          {canEdit && (
            <button onClick={() => reopen.mutate()} disabled={reopen.isPending} className={`${btn} bg-white border border-rose-200 text-rose-800`}>
              <RotateCcw size={14} /> {reopen.isPending ? 'Reopening…' : 'Fix and resend'}
            </button>
          )}
          <p className="text-[11px] text-rose-700">The stock stays shipped. You can fix the shipment details, then send the ASN again as a replacement.</p>
        </div>
      )}

      {error && <ErrorBox error={error} fallback="Request failed" />}
    </Card>
  );
}
