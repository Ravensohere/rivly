import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { SectionCard } from '@/components/desktop-settings/SectionCard';
import {
  FileText,
  FilePlus,
  FileSearch,
  FolderSearch,
  Image as ImageIcon,
  ScanText,
  Table,
  BarChart3,
  Presentation,
  Trash2,
  History,
  Scissors,
} from 'lucide-react';

/** Files, documents & artifacts control surface (master doc L01-L12, M01-M14) — same
 * card/busy/error convention as OfficePanel/WhatsAppPanel. File access is scoped to folders
 * approved in Settings (ApprovedFoldersSection) - every card here hits that same boundary on
 * the desktop side, so an unapproved path just comes back as a clear 400, not a crash. */
export function FilesPanel({ ctx }: { ctx: DesktopContext }) {
  return (
    <div className="w-full flex flex-col gap-4">
      <p className="text-xs text-muted-foreground px-1">
        Works only inside folders you've approved in Settings → Approved folders. Generated files are written next to
        where you point them, and originals are never overwritten in place without a backup.
      </p>
      <SearchCard ctx={ctx} />
      <ReadDocumentCard ctx={ctx} />
      <FolderSummaryCard ctx={ctx} />
      <CreateTextFileCard ctx={ctx} />
      <GeneratePdfCard ctx={ctx} />
      <PdfQaCard ctx={ctx} />
      <PdfOpsCard ctx={ctx} />
      <GenerateDocxCard ctx={ctx} />
      <GenerateTableCard ctx={ctx} />
      <ChartCard ctx={ctx} />
      <GeneratePptxCard ctx={ctx} />
      <ImageToolsCard ctx={ctx} />
      <OcrCard ctx={ctx} />
      <BackupsCard ctx={ctx} />
      <DeleteFilesCard ctx={ctx} />
    </div>
  );
}

function ResultBlock({ result, error }: { result: unknown; error: string | null }) {
  if (error) return <p className="text-xs text-destructive whitespace-pre-wrap">{error}</p>;
  if (result === null || result === undefined) return null;
  return (
    <pre className="text-xs bg-accent/30 rounded-xl p-2 overflow-auto max-h-48 whitespace-pre-wrap break-all">
      {typeof result === 'string' ? result : JSON.stringify(result, null, 2)}
    </pre>
  );
}

function useAction<T>() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<T | null>(null);
  const run = async (fn: () => Promise<T>) => {
    setBusy(true);
    setError(null);
    try {
      setResult(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, result, run };
}

function SearchCard({ ctx }: { ctx: DesktopContext }) {
  const [q, setQ] = useState('');
  const { busy, error, result, run } = useAction<Array<{ path: string; match: string; snippet: string | null }>>();

  return (
    <SectionCard title="Find files" icon={<FileSearch className="w-4 h-4 text-primary" />}>
      <div className="flex gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void run(() => desktopCall(ctx, { method: 'GET', path: '/files/search', query: { q } }))}
          placeholder="Search filenames and small text files by content"
          disabled={busy}
          className="rounded-full flex-1"
        />
        <Button className="rounded-full shrink-0" disabled={busy || !q.trim()} onClick={() => void run(() => desktopCall(ctx, { method: 'GET', path: '/files/search', query: { q } }))}>
          Search
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {result && result.length === 0 && <p className="text-xs text-muted-foreground text-center">No matches.</p>}
      {result && result.length > 0 && (
        <div className="flex flex-col gap-1.5 max-h-48 overflow-auto">
          {result.map((r) => (
            <div key={r.path} className="rounded-xl px-2 py-1.5 bg-accent/30 text-xs">
              <p className="truncate font-mono">{r.path}</p>
              {r.snippet && <p className="text-muted-foreground truncate">…{r.snippet}…</p>}
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

function ReadDocumentCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const { busy, error, result, run } = useAction<{ text: string; truncated: boolean }>();

  return (
    <SectionCard title="Read & explain a document" icon={<FileText className="w-4 h-4 text-primary" />}>
      <div className="flex gap-2">
        <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full path to a .txt/.md/.pdf/.docx" disabled={busy} className="rounded-full flex-1" />
        <Button className="rounded-full shrink-0" disabled={busy || !path.trim()} onClick={() => void run(() => desktopCall(ctx, { method: 'GET', path: '/files/read', query: { path } }))}>
          Read
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {result && (
        <>
          <pre className="text-xs bg-accent/30 rounded-xl p-2 overflow-auto max-h-56 whitespace-pre-wrap">{result.text}</pre>
          {result.truncated && <p className="text-xs text-muted-foreground">Truncated — the document is longer than this preview.</p>}
        </>
      )}
    </SectionCard>
  );
}

function FolderSummaryCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const { busy, error, result, run } = useAction<{
    files_scanned: number;
    subfolders_scanned: number;
    total_bytes: number;
    by_extension: Record<string, number>;
    largest_files: { path: string; bytes: number }[];
    truncated: boolean;
  }>();

  return (
    <SectionCard title="Summarize a folder" icon={<FolderSearch className="w-4 h-4 text-primary" />}>
      <div className="flex gap-2">
        <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full path to a folder" disabled={busy} className="rounded-full flex-1" />
        <Button className="rounded-full shrink-0" disabled={busy || !path.trim()} onClick={() => void run(() => desktopCall(ctx, { method: 'GET', path: '/files/summarize-folder', query: { path } }))}>
          Summarize
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {result && (
        <div className="text-xs flex flex-col gap-1">
          <p>
            {result.files_scanned} files in {result.subfolders_scanned} subfolders, {(result.total_bytes / 1024).toFixed(1)} KB total
            {result.truncated ? ' (scan stopped early — folder is large)' : ''}
          </p>
          <p className="text-muted-foreground">{Object.entries(result.by_extension).map(([ext, n]) => `${ext} ×${n}`).join(', ')}</p>
        </div>
      )}
    </SectionCard>
  );
}

function CreateTextFileCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const [content, setContent] = useState('');
  const { busy, error, result, run } = useAction<{ output_path: string; reopened_ok: boolean }>();

  return (
    <SectionCard title="Create a text or Markdown file" icon={<FilePlus className="w-4 h-4 text-primary" />}>
      <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full output path, e.g. C:\...\notes.md" disabled={busy} className="rounded-full" />
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="File content"
        disabled={busy}
        className="w-full min-h-20 rounded-xl border border-border bg-background px-3 py-2 text-sm"
      />
      <Button
        className="rounded-full self-end"
        disabled={busy || !path.trim()}
        onClick={() => void run(() => desktopCall(ctx, { method: 'POST', path: '/files/create-text', body: { path, content } }))}
      >
        Create
      </Button>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function GeneratePdfCard({ ctx }: { ctx: DesktopContext }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const [template, setTemplate] = useState('plain');
  const { busy, error, result, run } = useAction<{ output_path: string; pages: number; reopened_ok: boolean }>();

  const generate = (route: string) =>
    run(() =>
      desktopCall(ctx, {
        method: 'POST',
        path: route,
        body: { title, sections: [{ heading: null, body }], output_path: outputPath, template },
      }),
    );

  return (
    <SectionCard title="Generate a PDF or report" icon={<FileText className="w-4 h-4 text-primary" />}>
      <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" disabled={busy} className="rounded-full" />
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Body text (use a blank line between paragraphs)"
        disabled={busy}
        className="w-full min-h-24 rounded-xl border border-border bg-background px-3 py-2 text-sm"
      />
      <div className="flex gap-2">
        <Input value={outputPath} onChange={(e) => setOutputPath(e.target.value)} placeholder="Output path, e.g. C:\...\report.pdf" disabled={busy} className="rounded-full flex-1" />
        <select value={template} onChange={(e) => setTemplate(e.target.value)} disabled={busy} className="rounded-full border border-border bg-background px-3 text-sm">
          <option value="plain">Plain</option>
          <option value="research_brief">Research brief</option>
          <option value="business_report">Business report</option>
        </select>
      </div>
      <div className="flex gap-2 self-end">
        <Button variant="outline" className="rounded-full" disabled={busy || !title.trim() || !outputPath.trim()} onClick={() => void generate('/files/pdf/report')}>
          Generate report
        </Button>
        <Button className="rounded-full" disabled={busy || !title.trim() || !outputPath.trim()} onClick={() => void generate('/files/pdf/generate')}>
          Generate PDF
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function PdfQaCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const [question, setQuestion] = useState('');
  const { busy, error, result, run } = useAction<unknown>();

  return (
    <SectionCard title="Summarize or ask a PDF" icon={<FileText className="w-4 h-4 text-primary" />}>
      <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full path to a PDF" disabled={busy} className="rounded-full" />
      <div className="flex gap-2">
        <Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Question (leave blank to summarize)" disabled={busy} className="rounded-full flex-1" />
        <Button
          className="rounded-full shrink-0"
          disabled={busy || !path.trim()}
          onClick={() =>
            void run(() =>
              question.trim()
                ? desktopCall(ctx, { method: 'POST', path: '/files/pdf/ask', body: { path, question } })
                : desktopCall(ctx, { method: 'GET', path: '/files/pdf/summarize', query: { path } }),
            )
          }
        >
          {question.trim() ? 'Ask' : 'Summarize'}
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function PdfOpsCard({ ctx }: { ctx: DesktopContext }) {
  const [paths, setPaths] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const [degrees, setDegrees] = useState('90');
  const { busy, error, result, run } = useAction<unknown>();
  const pathList = paths.split(',').map((p) => p.trim()).filter(Boolean);

  return (
    <SectionCard title="Merge, split or rotate a PDF" icon={<Scissors className="w-4 h-4 text-primary" />}>
      <Input value={paths} onChange={(e) => setPaths(e.target.value)} placeholder="One PDF path, or comma-separated paths to merge" disabled={busy} className="rounded-full" />
      <div className="flex gap-2">
        <Input value={outputPath} onChange={(e) => setOutputPath(e.target.value)} placeholder="Output path (optional for split/rotate)" disabled={busy} className="rounded-full flex-1" />
        <select value={degrees} onChange={(e) => setDegrees(e.target.value)} disabled={busy} className="rounded-full border border-border bg-background px-3 text-sm">
          <option value="90">90°</option>
          <option value="180">180°</option>
          <option value="270">270°</option>
        </select>
      </div>
      <div className="flex gap-2 flex-wrap self-end">
        <Button
          variant="outline"
          className="rounded-full"
          disabled={busy || pathList.length < 2}
          onClick={() => void run(() => desktopCall(ctx, { method: 'POST', path: '/files/pdf/merge', body: { paths: pathList, output_path: outputPath || null } }))}
        >
          Merge
        </Button>
        <Button
          variant="outline"
          className="rounded-full"
          disabled={busy || pathList.length !== 1}
          onClick={() => void run(() => desktopCall(ctx, { method: 'POST', path: '/files/pdf/split', body: { path: pathList[0], output_dir: null } }))}
        >
          Split into pages
        </Button>
        <Button
          className="rounded-full"
          disabled={busy || pathList.length !== 1}
          onClick={() =>
            void run(() =>
              desktopCall(ctx, {
                method: 'POST',
                path: '/files/pdf/rotate',
                body: { path: pathList[0], degrees: Number(degrees), output_path: outputPath || null },
              }),
            )
          }
        >
          Rotate
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function GenerateDocxCard({ ctx }: { ctx: DesktopContext }) {
  const [title, setTitle] = useState('');
  const [paragraphs, setParagraphs] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const { busy, error, result, run } = useAction<unknown>();

  return (
    <SectionCard title="Generate a Word document" icon={<FileText className="w-4 h-4 text-primary" />}>
      <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" disabled={busy} className="rounded-full" />
      <textarea
        value={paragraphs}
        onChange={(e) => setParagraphs(e.target.value)}
        placeholder="One paragraph per line"
        disabled={busy}
        className="w-full min-h-20 rounded-xl border border-border bg-background px-3 py-2 text-sm"
      />
      <div className="flex gap-2">
        <Input value={outputPath} onChange={(e) => setOutputPath(e.target.value)} placeholder="Output path, e.g. C:\...\doc.docx" disabled={busy} className="rounded-full flex-1" />
        <Button
          className="rounded-full shrink-0"
          disabled={busy || !outputPath.trim()}
          onClick={() =>
            void run(() =>
              desktopCall(ctx, {
                method: 'POST',
                path: '/files/docx/create',
                body: { title, paragraphs: paragraphs.split('\n').filter((p) => p.trim()), output_path: outputPath },
              }),
            )
          }
        >
          Generate
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function GenerateTableCard({ ctx }: { ctx: DesktopContext }) {
  const [headers, setHeaders] = useState('');
  const [rowsText, setRowsText] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const { busy, error, result, run } = useAction<unknown>();
  const isXlsx = outputPath.trim().toLowerCase().endsWith('.xlsx');

  const submit = () => {
    const headerList = headers.split(',').map((h) => h.trim()).filter(Boolean);
    const rows = rowsText
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => l.split(',').map((c) => c.trim()));
    void run(() =>
      desktopCall(ctx, {
        method: 'POST',
        path: isXlsx ? '/files/xlsx/create' : '/files/csv/create',
        body: { headers: headerList, rows, output_path: outputPath },
      }),
    );
  };

  return (
    <SectionCard title="Create a spreadsheet (XLSX/CSV)" icon={<Table className="w-4 h-4 text-primary" />}>
      <Input value={headers} onChange={(e) => setHeaders(e.target.value)} placeholder="Column headers, comma-separated" disabled={busy} className="rounded-full" />
      <textarea
        value={rowsText}
        onChange={(e) => setRowsText(e.target.value)}
        placeholder={'One row per line, comma-separated\ne.g. Alice,90\nBob,75'}
        disabled={busy}
        className="w-full min-h-20 rounded-xl border border-border bg-background px-3 py-2 text-sm font-mono"
      />
      <div className="flex gap-2">
        <Input value={outputPath} onChange={(e) => setOutputPath(e.target.value)} placeholder="Output path, ending in .xlsx or .csv" disabled={busy} className="rounded-full flex-1" />
        <Button className="rounded-full shrink-0" disabled={busy || !outputPath.trim() || !headers.trim()} onClick={submit}>
          Create
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function ChartCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const [labelCol, setLabelCol] = useState('0');
  const [valueCol, setValueCol] = useState('1');
  const [outputPath, setOutputPath] = useState('');
  const [kind, setKind] = useState('bar');
  const { busy, error, result, run } = useAction<unknown>();

  return (
    <SectionCard title="Chart from a table" icon={<BarChart3 className="w-4 h-4 text-primary" />}>
      <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full path to a .csv or .xlsx" disabled={busy} className="rounded-full" />
      <div className="flex gap-2">
        <Input value={labelCol} onChange={(e) => setLabelCol(e.target.value.replace(/\D/g, ''))} placeholder="Label column #" disabled={busy} className="rounded-full w-32" />
        <Input value={valueCol} onChange={(e) => setValueCol(e.target.value.replace(/\D/g, ''))} placeholder="Value column #" disabled={busy} className="rounded-full w-32" />
        <select value={kind} onChange={(e) => setKind(e.target.value)} disabled={busy} className="rounded-full border border-border bg-background px-3 text-sm">
          <option value="bar">Bar</option>
          <option value="line">Line</option>
        </select>
      </div>
      <div className="flex gap-2">
        <Input value={outputPath} onChange={(e) => setOutputPath(e.target.value)} placeholder="Output path, e.g. C:\...\chart.png" disabled={busy} className="rounded-full flex-1" />
        <Button
          className="rounded-full shrink-0"
          disabled={busy || !path.trim() || !outputPath.trim()}
          onClick={() =>
            void run(() =>
              desktopCall(ctx, {
                method: 'POST',
                path: '/files/chart',
                body: { path, label_col: Number(labelCol), value_col: Number(valueCol), output_path: outputPath, kind },
              }),
            )
          }
        >
          Chart it
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function GeneratePptxCard({ ctx }: { ctx: DesktopContext }) {
  const [title, setTitle] = useState('');
  const [bullets, setBullets] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const { busy, error, result, run } = useAction<unknown>();

  return (
    <SectionCard title="Generate a presentation" icon={<Presentation className="w-4 h-4 text-primary" />}>
      <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" disabled={busy} className="rounded-full" />
      <textarea
        value={bullets}
        onChange={(e) => setBullets(e.target.value)}
        placeholder="One bullet per line (becomes a single content slide)"
        disabled={busy}
        className="w-full min-h-20 rounded-xl border border-border bg-background px-3 py-2 text-sm"
      />
      <div className="flex gap-2">
        <Input value={outputPath} onChange={(e) => setOutputPath(e.target.value)} placeholder="Output path, e.g. C:\...\deck.pptx" disabled={busy} className="rounded-full flex-1" />
        <Button
          className="rounded-full shrink-0"
          disabled={busy || !title.trim() || !outputPath.trim()}
          onClick={() =>
            void run(() =>
              desktopCall(ctx, {
                method: 'POST',
                path: '/files/pptx/create',
                body: {
                  title,
                  slides: [{ heading: title, bullets: bullets.split('\n').filter((b) => b.trim()) }],
                  output_path: outputPath,
                },
              }),
            )
          }
        >
          Generate
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function ImageToolsCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [toFormat, setToFormat] = useState('png');
  const { busy, error, result, run } = useAction<unknown>();

  return (
    <SectionCard title="Resize, crop or convert an image" icon={<ImageIcon className="w-4 h-4 text-primary" />}>
      <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full path to an image" disabled={busy} className="rounded-full" />
      <div className="flex gap-2 flex-wrap">
        <Input value={width} onChange={(e) => setWidth(e.target.value.replace(/\D/g, ''))} placeholder="Width px" disabled={busy} className="rounded-full w-28" />
        <Input value={height} onChange={(e) => setHeight(e.target.value.replace(/\D/g, ''))} placeholder="Height px" disabled={busy} className="rounded-full w-28" />
        <select value={toFormat} onChange={(e) => setToFormat(e.target.value)} disabled={busy} className="rounded-full border border-border bg-background px-3 text-sm">
          <option value="png">PNG</option>
          <option value="jpg">JPG</option>
          <option value="webp">WebP</option>
        </select>
      </div>
      <div className="flex gap-2 flex-wrap self-end">
        <Button
          variant="outline"
          className="rounded-full"
          disabled={busy || !path.trim() || !width || !height}
          onClick={() => void run(() => desktopCall(ctx, { method: 'POST', path: '/files/image/resize', body: { path, width: Number(width), height: Number(height) } }))}
        >
          Resize
        </Button>
        <Button
          className="rounded-full"
          disabled={busy || !path.trim()}
          onClick={() => void run(() => desktopCall(ctx, { method: 'POST', path: '/files/image/convert', body: { path, to_format: toFormat } }))}
        >
          Convert to {toFormat.toUpperCase()}
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function OcrCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const { busy, error, result, run } = useAction<{ text: string; low_confidence_fields: unknown[] }>();

  return (
    <SectionCard title="OCR a scanned image" icon={<ScanText className="w-4 h-4 text-primary" />}>
      <div className="flex gap-2">
        <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full path to a scanned image" disabled={busy} className="rounded-full flex-1" />
        <Button className="rounded-full shrink-0" disabled={busy || !path.trim()} onClick={() => void run(() => desktopCall(ctx, { method: 'POST', path: '/files/ocr', body: { path } }, 60000))}>
          Read text
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {result && (
        <>
          <pre className="text-xs bg-accent/30 rounded-xl p-2 overflow-auto max-h-32 whitespace-pre-wrap">{result.text || '(no text detected)'}</pre>
          {result.low_confidence_fields?.length > 0 && (
            <p className="text-xs text-muted-foreground">{result.low_confidence_fields.length} low-confidence word(s) — double-check those.</p>
          )}
        </>
      )}
    </SectionCard>
  );
}

function BackupsCard({ ctx }: { ctx: DesktopContext }) {
  const [path, setPath] = useState('');
  const { busy, error, result, run } = useAction<{ backup_path: string; size: number; modified: number }[]>();
  const [restoreTo, setRestoreTo] = useState('');
  const restore = useAction<unknown>();

  return (
    <SectionCard title="Backups & recovery" icon={<History className="w-4 h-4 text-primary" />}>
      <p className="text-xs text-muted-foreground">Every edit made from this panel snapshots the original first, into a .rivly_backups folder beside it.</p>
      <div className="flex gap-2">
        <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Full path to the original file" disabled={busy} className="rounded-full flex-1" />
        <Button className="rounded-full shrink-0" disabled={busy || !path.trim()} onClick={() => void run(() => desktopCall(ctx, { method: 'GET', path: '/files/backups', query: { path } }))}>
          List backups
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {result && result.length === 0 && <p className="text-xs text-muted-foreground text-center">No backups yet for this file.</p>}
      {result && result.length > 0 && (
        <div className="flex flex-col gap-1.5 max-h-40 overflow-auto">
          {result.map((b) => (
            <button
              key={b.backup_path}
              type="button"
              onClick={() => setRestoreTo(b.backup_path)}
              className={`text-left rounded-xl px-2 py-1.5 text-xs font-mono truncate ${restoreTo === b.backup_path ? 'bg-primary/15 border border-primary/40' : 'bg-accent/30'}`}
            >
              {b.backup_path.split(/[\\/]/).pop()} · {(b.size / 1024).toFixed(1)} KB
            </button>
          ))}
        </div>
      )}
      {restoreTo && (
        <Button
          variant="outline"
          className="rounded-full self-end"
          disabled={restore.busy}
          onClick={() => void restore.run(() => desktopCall(ctx, { method: 'POST', path: '/files/backups/restore', body: { backup_path: restoreTo, restore_to: path } }))}
        >
          Restore selected backup over the original
        </Button>
      )}
      <ResultBlock result={restore.result} error={restore.error} />
    </SectionCard>
  );
}

function DeleteFilesCard({ ctx }: { ctx: DesktopContext }) {
  const [paths, setPaths] = useState('');
  const { busy, error, result, run } = useAction<{ deleted: { path: string; recoverable: boolean }[]; failed: unknown[] }>();
  const pathList = paths.split(',').map((p) => p.trim()).filter(Boolean);

  return (
    <SectionCard title="Delete files" icon={<Trash2 className="w-4 h-4 text-primary" />}>
      <p className="text-xs text-muted-foreground">Sends to the Recycle Bin when possible, so a mistaken delete is recoverable.</p>
      <div className="flex gap-2">
        <Input value={paths} onChange={(e) => setPaths(e.target.value)} placeholder="One or more full paths, comma-separated" disabled={busy} className="rounded-full flex-1" />
        <Button
          variant="outline"
          className="rounded-full shrink-0 text-destructive"
          disabled={busy || pathList.length === 0}
          onClick={() => void run(() => desktopCall(ctx, { method: 'POST', path: '/files/delete', body: { paths: pathList } }))}
        >
          Delete
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}
