import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Upload, Users, X } from 'lucide-react';
import { parseRosterCsv } from '../utils/csv';
import {
  BulkImportRegistrationsResult,
  RegistrationRecord,
  bulkImportRegistrations,
} from '../utils/registrationService';

interface RosterImportModalProps {
  existingRecords: RegistrationRecord[];
  projectGroups: string[];
  onImported: (result: BulkImportRegistrationsResult) => void;
  onClose: () => void;
}

export const RosterImportModal: React.FC<RosterImportModalProps> = ({
  existingRecords,
  projectGroups,
  onImported,
  onClose,
}) => {
  const [rawText, setRawText] = useState('');
  const [defaultProject, setDefaultProject] = useState<string>(
    projectGroups[0] ?? 'Other / Walk-in'
  );
  const [autoAddProjects, setAutoAddProjects] = useState(true);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const preview = useMemo(
    () => parseRosterCsv(rawText, defaultProject),
    [rawText, defaultProject]
  );

  const distinctProjects = useMemo(() => {
    const set = new Set<string>();
    for (const r of preview.rows) set.add(r.projectName);
    return Array.from(set);
  }, [preview.rows]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const text = await file.text();
      setRawText(text);
    } catch (err) {
      console.warn('[rosterImport] Failed to read CSV file:', err);
      setErrorMsg('Could not read the selected file.');
    }
    e.target.value = '';
  };

  const handleImport = async () => {
    if (preview.rows.length === 0 || importing) return;
    setErrorMsg(null);
    setImporting(true);
    setProgress({ done: 0, total: preview.rows.length });
    try {
      const result = await bulkImportRegistrations(preview.rows, {
        existingRecords,
        existingProjects: projectGroups,
        autoAddProjects,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      onImported(result);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roster-import-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-amber-300" />
            <div>
              <h2
                id="roster-import-modal-title"
                className="font-display text-base font-bold text-white"
              >
                Pre-Load Attendees &amp; Projects
              </h2>
              <p className="text-[11px] text-slate-400">
                Upload a CSV or paste Name + Project lines — fits within 15 tables (use Pack into 15 Tables afterward to merge &lt;10 teams)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            aria-label="Close roster import modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold text-amber-200 inline-flex items-center gap-2 cursor-pointer transition">
              <Upload className="w-3.5 h-3.5" />
              <span>Upload CSV File</span>
              <input
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                disabled={importing}
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            <div className="flex items-center gap-2">
              <label htmlFor="roster-default-project" className="text-[11px] text-slate-400">
                Fallback Project:
              </label>
              <select
                id="roster-default-project"
                disabled={importing}
                value={defaultProject}
                onChange={(e) => setDefaultProject(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
              >
                {projectGroups.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="roster-paste-area" className="block text-xs font-bold text-slate-300">
              Paste CSV or lines (<code className="text-amber-300">Name, Project</code>)
            </label>
            <textarea
              id="roster-paste-area"
              rows={8}
              disabled={importing}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={
                'Name, Project\nJuan Dela Cruz, Project Alpha\nMaria Santos, Project Beta\nJose Rizal, Project Alpha'
              }
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 font-mono focus:outline-none focus:border-amber-400"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={importing}
              checked={autoAddProjects}
              onChange={(e) => setAutoAddProjects(e.target.checked)}
              className="rounded border-slate-600 bg-slate-950 text-amber-400 focus:ring-amber-400"
            />
            <span>Automatically add new project names from this list into Project Groups</span>
          </label>

          {preview.rows.length > 0 && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>
                  Ready to import <strong>{preview.rows.length}</strong> attendee
                  {preview.rows.length === 1 ? '' : 's'} across{' '}
                  <strong>{distinctProjects.length}</strong> project
                  {distinctProjects.length === 1 ? '' : 's'}
                  {preview.skippedRows > 0 ? ` (${preview.skippedRows} invalid/duplicate lines skipped)` : ''}.
                </span>
              </div>
            </div>
          )}

          {progress && importing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-amber-200 font-semibold">
                <span>Assigning seats &amp; generating QR passes...</span>
                <span>
                  {progress.done} / {progress.total}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-400 transition-all duration-150"
                  style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/90 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={preview.rows.length === 0 || importing}
            onClick={() => void handleImport()}
            className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Users className="w-3.5 h-3.5" />
            <span>
              {importing
                ? 'Importing...'
                : `Import ${preview.rows.length || ''} Attendee${preview.rows.length === 1 ? '' : 's'}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
