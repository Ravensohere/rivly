import { useDesktopShell } from '@/hooks/useDesktopShell';
import ApprovedFoldersSection from '@/components/desktop-settings/ApprovedFoldersSection';
import DictionarySection from '@/components/desktop-settings/DictionarySection';
import WidgetAppearanceSection from '@/components/desktop-settings/WidgetAppearanceSection';

/**
 * Settings screen for the desktop pill, mounted at `/desktop/settings`. Notch avatar appearance
 * (eye color/shape) is deliberately not a section here - that's AvatarCustomizer.tsx's job now,
 * since NotchPage renders the real RivaAvatar rather than its own superseded avatar.
 */
export default function DesktopSettingsPage() {
  const isDesktop = useDesktopShell();

  if (!isDesktop) {
    return <p className="text-sm text-muted-foreground p-4">Desktop app only.</p>;
  }

  return (
    <div className="w-full max-w-xl mx-auto flex flex-col gap-4 p-4">
      <ApprovedFoldersSection />
      <DictionarySection />
      <WidgetAppearanceSection />
    </div>
  );
}
