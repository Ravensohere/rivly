/** Shared card wrapper for the desktop-control surface's settings sections. Extracted from the
 * identical copy duplicated in OfficePanel.tsx and each desktop-settings/*Section.tsx file (Tasks
 * 1-4) — this is now the single definition; nothing else should declare its own SectionCard. */
export function SectionCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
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
