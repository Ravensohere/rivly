import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { usePolled } from '@/components/desktop/RemoteConsole';
import { FolderCheck, Plus, Trash2 } from 'lucide-react';

// Always-local, same as NotchWidgets.tsx: this settings screen only exists inside the Electron
// shell today, so there is no pairing/cloud mode to resolve.
const ctx: DesktopContext = { mode: 'local' };

interface ApprovedFolder {
  id: number;
  path: string;
}

/** Settings for voice "find files": search stays scoped to folders approved here, never the
 * whole filesystem. Ported from Nova's ApprovedFoldersEditor.tsx onto the desktopCall/SectionCard
 * pattern OfficePanel.tsx's cards use (backend: GET/POST/DELETE /settings/approved-folders, see
 * Nova's api.ts:130-134). */
export default function ApprovedFoldersSection() {
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const folders = usePolled(
    () => desktopCall<ApprovedFolder[]>(ctx, { method: 'GET', path: '/settings/approved-folders' }),
    15000,
    true,
  );

  const add = async () => {
    const path = input.trim();
    if (!path) return;
    setAdding(true);
    setError(null);
    try {
      await desktopCall(ctx, { method: 'POST', path: '/settings/approved-folders', body: { path } });
      setInput('');
      folders.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  };

  const remove = async (folder: ApprovedFolder) => {
    try {
      await desktopCall(ctx, { method: 'DELETE', path: `/settings/approved-folders/${folder.id}` });
      folders.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const items = folders.data ?? [];
  return (
    <SectionCard title="Find-files folders" icon={<FolderCheck className="w-4 h-4 text-primary" />}>
      <p className="text-xs text-muted-foreground">
        "Find files by voice" only searches folders you approve here, never the whole drive.
      </p>
      <div className="flex gap-2">
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void add()}
          placeholder="e.g. C:\Users\you\Documents"
          disabled={adding}
          className="rounded-full flex-1"
        />
        <Button size="icon" className="rounded-full shrink-0" disabled={adding || !input.trim()} onClick={() => void add()}>
          <Plus className="w-4 h-4" />
        </Button>
      </div>
      {(folders.error || error) && <p className="text-xs text-destructive">{error ?? folders.error}</p>}
      {items.length === 0 && !folders.error && (
        <p className="text-xs text-muted-foreground text-center">No approved folders yet.</p>
      )}
      <div className="flex flex-col gap-1.5 max-h-56 overflow-auto">
        {items.map((f) => (
          <div key={f.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-accent/40 text-sm">
            <span className="flex-1 truncate font-mono text-xs">{f.path}</span>
            <button
              type="button"
              onClick={() => void remove(f)}
              aria-label={`Remove ${f.path}`}
              className="text-muted-foreground hover:text-destructive shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

function SectionCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="w-full rounded-2xl border border-border bg-card/40 p-4 flex flex-col gap-3">
      <p className="font-bold flex items-center gap-2 text-sm">
        {icon}
        {title}
      </p>
      {children}
    </div>
  );
}
