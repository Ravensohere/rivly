import { useEffect, useMemo, useRef, useState } from 'react';
import { PageTransition } from '@/components/ui/PageTransition';
import { RivaAvatar, RivaAvatarState } from '@/components/riva/RivaAvatar';
import { AvatarCustomizer } from '@/components/riva/AvatarCustomizer';
import { AssistantPanel, type AssistantActivity } from '@/components/desktop/AssistantPanel';
import { ApprovalsPanel, Approval, TerminalsPanel, usePolled } from '@/components/desktop/RemoteConsole';
import { OfficePanel } from '@/components/desktop/OfficePanel';
import { WhatsAppPanel } from '@/components/desktop/WhatsAppPanel';
import { ScreenPanel } from '@/components/desktop/ScreenPanel';
import { FilesPanel } from '@/components/desktop/FilesPanel';
import { BrowserPanel } from '@/components/desktop/BrowserPanel';
import { FamilyPanel } from '@/components/desktop/FamilyPanel';
import { useAvatarSettings } from '@/lib/avatarSettings';
import { useSpeechInput } from '@/lib/useSpeechInput';
import { useRecorderTranscribe } from '@/lib/useRecorderTranscribe';
import { LOCAL_DESKTOP_URL, localDesktop } from '@/lib/localDesktop';
import { useRelayDevices, deviceLabel, PairedDevice } from '@/lib/relaySettings';
import { cloudRelay } from '@/lib/cloudRelay';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Send, Mic, Settings2 } from 'lucide-react';

interface DesktopCommand {
  id: string;
  command_text: string;
  status: 'pending' | 'claimed' | 'completed' | 'failed';
  result: { intent?: string; args?: unknown; result?: { error?: string; [k: string]: unknown } } | null;
  created_at: string;
}

type Tab = 'commands' | 'assistant' | 'office' | 'whatsapp' | 'screen' | 'files' | 'browser' | 'family' | 'terminals' | 'approvals';

const TABS: Tab[] = ['commands', 'assistant', 'office', 'whatsapp', 'screen', 'files', 'browser', 'family', 'terminals', 'approvals'];

// The notch's "Open in Rivly" link lands on /desktop?tab=assistant.
function initialTab(): Tab {
  try {
    const wanted = new URLSearchParams(window.location.search).get('tab');
    return TABS.find((t) => t === wanted) ?? 'commands';
  } catch {
    return 'commands';
  }
}

// Idle desktop polls every 5s; allow a missed poll or two before calling it offline.
const ONLINE_WITHIN_SECONDS = 20;

interface SystemStatus {
  shell_connected: boolean;
  system?: {
    battery: { percent: number; power_plugged: boolean } | null;
    cpu_percent: number;
    memory_percent: number;
    disk_percent: number;
    error?: string;
  };
  automation?: { paused: boolean; paused_at: number | null; reason: string | null };
}

// A08 (backend/health.py): one honest status per runtime/model/device dependency.
interface HealthCheck {
  check: string;
  status: 'ok' | 'missing' | 'not_configured' | 'error';
  detail: string;
  repair_action: string | null;
}

/**
 * Remote control for your desktop assistant: say or type a command (runs through the same engine
 * as a spoken command at the PC), watch and drive coding terminals, and approve risky actions.
 * Local mode talks straight to the desktop backend; cloud mode goes through the Cloudflare relay
 * (worker/src/routes/relay.ts) so it works from a phone anywhere. See ../../../../MERGE_LOG.md.
 */
export default function DesktopControlPage() {
  const [commandText, setCommandText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [avatarSettings, updateAvatarSettings] = useAvatarSettings();
  const relay = useRelayDevices();
  const pairing = relay.active;
  // Local (same machine, lowest latency) wins when configured; otherwise cloud when paired.
  const mode: 'local' | 'cloud' | 'unpaired' = LOCAL_DESKTOP_URL ? 'local' : pairing ? 'cloud' : 'unpaired';
  const ctx: DesktopContext | null = useMemo(
    () => (mode === 'local' ? { mode: 'local' } : mode === 'cloud' && pairing ? { mode: 'cloud', pairing } : null),
    [mode, pairing],
  );
  const active = ctx !== null;

  const commandsPoll = usePolled<DesktopCommand[]>(
    async () => {
      const rows = mode === 'local' ? await localDesktop.listHistory() : await cloudRelay.listCommands(pairing!);
      return rows as unknown as DesktopCommand[];
    },
    2500,
    active,
  );
  const commands = commandsPoll.data ?? [];

  const presence = usePolled<boolean>(
    async () => {
      if (mode === 'local') {
        await desktopCall<SystemStatus>({ mode: 'local' }, { method: 'GET', path: '/system/status' });
        return true;
      }
      const { secondsSinceSeen } = await cloudRelay.presence(pairing!);
      return secondsSinceSeen !== null && secondsSinceSeen <= ONLINE_WITHIN_SECONDS;
    },
    8000,
    active,
  );
  // Until the first check completes, assume reachable so the UI isn't greyed out on load.
  const online = presence.error ? false : (presence.data ?? true);

  // Polled on every tab (not just terminals) — it now also carries I10 battery/CPU/mem/disk
  // and I12's automation pause state, both shown in the status strip below.
  const shellStatus = usePolled<SystemStatus>(
    () => desktopCall<SystemStatus>(ctx!, { method: 'GET', path: '/system/status' }),
    15000,
    active && online,
  );

  // A08/A12: capability readiness, not CPU/battery telemetry — checked much less often since
  // tesseract/LibreOffice/Ollama/etc. don't flip state between one poll and the next.
  const [healthOpen, setHealthOpen] = useState(false);
  const health = usePolled<{ checks: HealthCheck[] }>(
    () => desktopCall<{ checks: HealthCheck[] }>(ctx!, { method: 'GET', path: '/system/health' }),
    120000,
    active && online,
  );
  const healthChecks = health.data?.checks ?? [];
  const healthIssues = healthChecks.filter((c) => c.status !== 'ok');

  const [stopBusy, setStopBusy] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const paused = shellStatus.data?.automation?.paused ?? false;

  async function toggleEmergencyStop() {
    if (!ctx) return;
    setStopBusy(true);
    setStopError(null);
    try {
      await desktopCall(ctx, { method: 'POST', path: paused ? '/system/resume' : '/system/emergency-stop' });
      shellStatus.refresh();
    } catch (e) {
      setStopError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopBusy(false);
    }
  }

  const approvals = usePolled<Approval[]>(
    () => desktopCall<Approval[]>(ctx!, { method: 'GET', path: '/approvals/pending' }),
    tab === 'approvals' ? 3000 : 10000,
    active && online,
  );
  const pendingApprovals = approvals.data?.length ?? 0;

  const speech = useSpeechInput((finalText) => {
    setCommandText((prev) => (prev ? `${prev} ${finalText}` : finalText));
  });
  const recorder = useRecorderTranscribe(
    (text) => setCommandText((prev) => (prev ? `${prev} ${text}` : text)),
    (wavBlob) => localDesktop.transcribe(wavBlob),
  );
  // Recorder fallback needs the desktop backend's STT, which the cloud Worker doesn't have, so it
  // only applies in local mode — and only when the browser lacks the Web Speech API.
  const showRecorderFallback = !speech.supported && !!LOCAL_DESKTOP_URL;
  const baseAvatarState = useAvatarStateFromCommands(commands, sending);
  const [assistantActivity, setAssistantActivity] = useState<AssistantActivity>('idle');
  const avatarState: RivaAvatarState =
    tab === 'assistant' && assistantActivity !== 'idle'
      ? assistantActivity
      : speech.listening || recorder.recording
        ? 'listening'
        : recorder.busy
          ? 'thinking'
          : baseAvatarState;

  // Settings load asynchronously, so only fall back to Commands after the page was active (an unpair),
  // not on the first render — that would discard a ?tab= deep link.
  const wasActive = useRef(false);
  useEffect(() => {
    if (active) wasActive.current = true;
    else if (wasActive.current) setTab('commands');
  }, [active]);

  async function send() {
    const text = commandText.trim();
    if (!text || sending || !active) return;
    setSending(true);
    setError(null);
    try {
      if (mode === 'local') {
        await localDesktop.sendCommand(text);
      } else if (pairing) {
        await cloudRelay.sendCommand(pairing, text);
      }
      setCommandText('');
      commandsPoll.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <PageTransition className="flex flex-col items-center gap-5 px-4 sm:px-6 py-8 max-w-lg mx-auto">
      <div className="flex flex-col items-center gap-3 relative w-full">
        <button
          type="button"
          onClick={() => setCustomizing((v) => !v)}
          className="absolute right-0 top-0 p-2 rounded-full text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          title="Customize avatar"
        >
          <Settings2 className="w-4 h-4" />
        </button>
        <RivaAvatar
          state={avatarState}
          size={120}
          pillColor={avatarSettings.pillColor}
          eyeColor={avatarSettings.eyeColor}
          motionIntensity={avatarSettings.motionIntensity}
          trackCursor={avatarSettings.trackCursor}
        />
        <h1 className="text-xl font-medium">Send to desktop</h1>
        {/* text-muted-foreground measures ~4.4:1 on this page's flat bg-background, below the 4.5:1
            AA floor for 14px text; hsl(230,10%,42%) measures ~5.3:1 (verified sRGB->linear->luminance
            by hand) — same fix already applied to this shared token on calendar-callback/alarm-ringing/auth-callback */}
        <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] text-center">
          Tell it what to do — it runs on your computer, wherever you are.
        </p>
      </div>

      {customizing && <AvatarCustomizer settings={avatarSettings} onChange={updateAvatarSettings} />}

      {!active ? (
        <PairingForm onPaired={relay.add} />
      ) : (
        <>
          <div className="w-full flex items-center justify-between text-xs text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] px-1">
            <span className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${online ? 'bg-green-500' : 'bg-destructive'}`} />
              {online
                ? mode === 'cloud'
                  ? 'Desktop online — controlling it from anywhere'
                  : 'Desktop online (same machine)'
                : mode === 'cloud'
                  ? // cloudRelay.sendCommand queues a row on the Worker regardless of desktop presence
                    // (cloudRelay.ts) — it genuinely does wait.
                    'Desktop offline — commands will wait until it reconnects'
                  : // localDesktop.ts is a bare fetch straight to the desktop backend with no queue —
                    // sending now will just throw, not wait. Don't promise behavior that doesn't exist.
                    'Desktop offline — start the assistant on your PC to send commands'}
            </span>
          </div>

          {mode === 'cloud' && (
            <DevicesSection
              devices={relay.devices}
              activeDeviceId={pairing?.deviceId ?? null}
              onSelect={relay.setActive}
              onRemove={relay.remove}
              onPaired={relay.add}
            />
          )}

          {/* I10 battery/CPU/mem + I12 emergency stop — a deterministic button, not something
              routed through the chat/LLM path, so it works even if the assistant itself is
              misbehaving. Enforced desktop-side in automation_state.py, not just this UI. */}
          {online && (
            <div className="w-full flex items-center justify-between gap-2 text-xs px-1">
              <span className="flex items-center gap-2 text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]">
                {shellStatus.data?.system?.battery && (
                  <span>
                    Battery {shellStatus.data.system.battery.percent}%
                    {shellStatus.data.system.battery.power_plugged ? ' (charging)' : ''}
                  </span>
                )}
                {shellStatus.data?.system && !shellStatus.data.system.error && (
                  <span>
                    CPU {Math.round(shellStatus.data.system.cpu_percent)}% · Mem{' '}
                    {Math.round(shellStatus.data.system.memory_percent)}%
                  </span>
                )}
                {paused && <span className="text-destructive font-medium">Automation paused</span>}
              </span>
              <Button
                size="sm"
                variant={paused ? 'default' : 'outline'}
                className={`rounded-full h-7 px-3 ${paused ? '' : 'text-destructive border-destructive hover:bg-destructive/10'}`}
                disabled={stopBusy}
                onClick={toggleEmergencyStop}
              >
                {paused ? 'Resume' : 'Emergency stop'}
              </Button>
            </div>
          )}
          {stopError && (
            <p role="alert" className="text-xs text-destructive w-full px-1">
              {stopError}
            </p>
          )}

          {/* A08/A12: real per-tool readiness (tesseract, LibreOffice, Ollama, uiohook, ...)
              instead of a guessed "connected" — see backend/health.py. */}
          {online && healthChecks.length > 0 && (
            <div className="w-full px-1 text-xs">
              <button
                type="button"
                className="flex items-center gap-2 text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] hover:text-foreground"
                onClick={() => setHealthOpen((v) => !v)}
              >
                <span
                  className={`w-2 h-2 rounded-full ${healthIssues.length === 0 ? 'bg-green-500' : 'bg-amber-500'}`}
                />
                {healthIssues.length === 0
                  ? 'All capabilities ready'
                  : `${healthIssues.length} ${healthIssues.length === 1 ? 'capability needs' : 'capabilities need'} attention`}
                <span className="underline">{healthOpen ? 'hide' : 'details'}</span>
              </button>
              {healthOpen && (
                <ul className="mt-1 space-y-1">
                  {healthChecks.map((c) => (
                    <li key={c.check} className="flex flex-col gap-0.5 border-l-2 border-border pl-2">
                      <span className="flex items-center gap-2">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${c.status === 'ok' ? 'bg-green-500' : c.status === 'not_configured' ? 'bg-muted-foreground' : 'bg-amber-500'}`}
                        />
                        <span className="font-medium">{c.check.replace(/_/g, ' ')}</span>
                      </span>
                      <span className="text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]">{c.detail}</span>
                      {c.repair_action && (
                        <span className="text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]">
                          Fix: {c.repair_action}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="w-full flex rounded-full border border-border p-1 text-sm" role="tablist" aria-label="Desktop control sections">
            {(
              [
                ['commands', 'Commands'],
                ['assistant', 'Assistant'],
                ['office', 'Office'],
                ['whatsapp', 'WhatsApp'],
                ['screen', 'Screen'],
                ['files', 'Files'],
                ['browser', 'Browser'],
                ['family', 'Family'],
                ['terminals', 'Terminals'],
                ['approvals', pendingApprovals > 0 ? `Approvals (${pendingApprovals})` : 'Approvals'],
              ] as [Tab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`flex-1 py-1.5 rounded-full transition-colors ${
                  tab === id
                    ? 'bg-primary text-primary-foreground'
                    : id === 'approvals' && pendingApprovals > 0
                      ? 'text-primary font-medium'
                      : 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'commands' && (
            <>
              <div className="w-full flex gap-2">
                <Input
                  value={speech.listening && speech.interimText ? speech.interimText : commandText}
                  onChange={(e) => setCommandText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && send()}
                  placeholder="e.g. open the budget spreadsheet"
                  disabled={sending}
                  className="rounded-full font-mono"
                />
                {speech.supported && (
                  <Button
                    onClick={() => (speech.listening ? speech.stop() : speech.start())}
                    disabled={sending}
                    size="icon"
                    variant={speech.listening ? 'default' : 'outline'}
                    className={`rounded-full shrink-0 ${speech.listening ? 'bg-primary hover:bg-primary/90 text-primary-foreground' : ''}`}
                    title={speech.listening ? 'Stop listening' : 'Speak a command'}
                  >
                    <Mic className="w-4 h-4" />
                  </Button>
                )}
                {showRecorderFallback && (
                  <Button
                    onClick={() => (recorder.recording ? recorder.stop() : recorder.start())}
                    disabled={sending || recorder.busy}
                    size="icon"
                    variant={recorder.recording ? 'default' : 'outline'}
                    className={`rounded-full shrink-0 ${recorder.recording ? 'bg-primary hover:bg-primary/90 text-primary-foreground' : ''}`}
                    title={recorder.recording ? 'Stop and transcribe' : recorder.busy ? 'Transcribing…' : 'Record a command'}
                  >
                    <Mic className="w-4 h-4" />
                  </Button>
                )}
                <Button onClick={send} disabled={sending || !commandText.trim()} size="icon" className="rounded-full shrink-0">
                  <Send className="w-4 h-4" />
                </Button>
              </div>
              {error && <p className="text-sm text-destructive w-full">{error}</p>}

              <div className="w-full flex flex-col gap-2">
                {commandsPoll.error && <p className="text-xs text-destructive">{commandsPoll.error}</p>}
                {commands.length === 0 ? (
                  <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] text-center">No commands sent yet.</p>
                ) : (
                  commands.map((c) => <CommandRow key={c.id} command={c} />)
                )}
              </div>
            </>
          )}

          {tab === 'assistant' && ctx && <AssistantPanel ctx={ctx} online={online} onActivity={setAssistantActivity} />}

          {tab === 'office' && ctx && <OfficePanel ctx={ctx} />}

          {tab === 'whatsapp' && ctx && <WhatsAppPanel ctx={ctx} />}

          {tab === 'screen' && ctx && <ScreenPanel ctx={ctx} />}

          {tab === 'files' && ctx && <FilesPanel ctx={ctx} />}

          {tab === 'browser' && ctx && <BrowserPanel ctx={ctx} />}

          {/* Worker/D1-backed (family.ts), not desktop-relay-backed — works even if the PC is offline. */}
          {tab === 'family' && <FamilyPanel />}

          {tab === 'terminals' && ctx && (
            <TerminalsPanel ctx={ctx} shellConnected={shellStatus.data?.shell_connected ?? null} />
          )}

          {tab === 'approvals' && ctx && (
            <ApprovalsPanel
              ctx={ctx}
              approvals={approvals.data}
              error={approvals.error}
              onDecided={approvals.refresh}
            />
          )}
        </>
      )}
    </PageTransition>
  );
}

/**
 * The paired desktops (laptop + PC + ...), which one commands go to, and how to drop one. With a
 * single desktop this is deliberately one plain row with an Unpair link — the same affordance this
 * page had before multi-device support; the radios only appear once there is a real choice to make.
 */
function DevicesSection({
  devices,
  activeDeviceId,
  onSelect,
  onRemove,
  onPaired,
}: {
  devices: PairedDevice[];
  activeDeviceId: string | null;
  onSelect: (deviceId: string) => void;
  onRemove: (deviceId: string) => void;
  onPaired: (device: PairedDevice) => void;
}) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addingAnother, setAddingAnother] = useState(false);
  const multiple = devices.length > 1;

  async function remove(deviceId: string) {
    setRemoving(deviceId);
    setError(null);
    try {
      await api.pairing.revoke(deviceId);
    } catch (e) {
      // Revoking needs a signed-in Rivly session, but /desktop works on the relay secret alone —
      // so this can genuinely fail. Still forget the secret locally, and say what didn't happen.
      setError(
        `Removed from this browser, but the desktop may still be authorized: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setRemoving(null);
      onRemove(deviceId);
    }
  }

  return (
    <div className="w-full px-1 text-xs flex flex-col gap-1">
      {multiple && <p className="text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]">Paired desktops</p>}
      <ul className="flex flex-col">
        {devices.map((d) => (
          <li key={d.deviceId} className="flex items-center gap-2 py-0.5">
            {multiple && (
              <input
                type="radio"
                name="active-desktop"
                checked={d.deviceId === activeDeviceId}
                onChange={() => onSelect(d.deviceId)}
                aria-label={`Control ${deviceLabel(d)}`}
              />
            )}
            <span className="flex-1 truncate font-mono text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]">
              {deviceLabel(d)}
            </span>
            <button
              type="button"
              className="underline text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] hover:text-foreground disabled:opacity-60"
              disabled={removing === d.deviceId}
              onClick={() => remove(d.deviceId)}
            >
              {removing === d.deviceId ? 'Removing…' : multiple ? `Remove ${deviceLabel(d)}` : 'Unpair'}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {addingAnother ? (
        <PairingForm
          onPaired={(d) => {
            onPaired(d);
            setAddingAnother(false);
          }}
        />
      ) : (
        <button
          type="button"
          className="self-start underline text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] hover:text-foreground"
          onClick={() => setAddingAnother(true)}
        >
          Pair another desktop
        </button>
      )}
    </div>
  );
}

/**
 * Manual pairing fallback. The easy path is scanning the QR / opening the link from the desktop's
 * /desktop-relay/pair-page, which carries these values in the URL fragment (never sent to any
 * server) and is consumed by useRelayDevices.
 */
function PairingForm({ onPaired }: { onPaired: (s: PairedDevice) => void }) {
  const [workerUrl, setWorkerUrl] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [secret, setSecret] = useState('');

  function submit() {
    if (!workerUrl.trim() || !deviceId.trim() || !secret.trim()) return;
    onPaired({ workerUrl: workerUrl.trim().replace(/\/$/, ''), deviceId: deviceId.trim(), secret: secret.trim() });
  }

  return (
    <div className="w-full rounded-2xl border border-border bg-card/60 p-4 flex flex-col gap-3">
      <div>
        <p className="text-sm font-medium">Pair with your desktop</p>
        {/* bg-card/60 blended over bg-background measures ~4.45:1, just under the 4.5:1 AA floor
            (verified by hand: alpha-composite the two flat tokens, then sRGB->linear->luminance) */}
        <p className="text-xs text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] mt-1">
          On your PC open <code className="px-1 rounded bg-accent">/desktop-relay/pair-page</code> on the assistant
          backend and scan the QR code with your phone. Or paste the three values it shows here.
        </p>
      </div>
      <Input placeholder="Worker URL (https://...)" value={workerUrl} onChange={(e) => setWorkerUrl(e.target.value)} className="rounded-full" />
      <Input placeholder="Device ID" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className="rounded-full" />
      <Input placeholder="Secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} className="rounded-full" />
      <Button onClick={submit} disabled={!workerUrl.trim() || !deviceId.trim() || !secret.trim()} className="rounded-full">
        Pair
      </Button>
    </div>
  );
}

const STATUS_STYLE: Record<DesktopCommand['status'], { dot: string; text: string; bg: string; label: string }> = {
  // text-muted-foreground on this row's bg-card/40 measures ~4.3:1 (below AA); same hand-verified fix as the page's other sites.
  pending: { dot: 'bg-muted-foreground', text: 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]', bg: 'bg-muted', label: 'Pending' },
  claimed: { dot: 'bg-warning', text: 'text-warning', bg: 'bg-warning/10', label: 'Running' },
  completed: { dot: 'bg-success', text: 'text-success', bg: 'bg-success/10', label: 'Done' },
  failed: { dot: 'bg-destructive', text: 'text-destructive', bg: 'bg-destructive/10', label: 'Failed' },
};

function CommandRow({ command }: { command: DesktopCommand }) {
  const style = STATUS_STYLE[command.status];
  const outcome = command.result?.result;
  const summary = summarize(outcome);
  return (
    <div className="rounded-2xl border border-border bg-card/40 p-3 text-sm flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
        <span className="flex-1 truncate font-mono">{command.command_text}</span>
        {/* Status chip (Raycast/Warp genre convention) — same STATUS_STYLE semantic color, just a
            discrete badge shape instead of bare colored text. bg-current/10 doesn't emit any CSS in
            Tailwind v3 (no color-mix() for currentColor until v4), so each status gets its own
            real tinted background (style.bg) instead. */}
        <span className={`text-[10px] uppercase tracking-wide font-medium px-1.5 py-0.5 rounded-full ${style.bg} ${style.text}`}>
          {style.label}
        </span>
      </div>
      {outcome?.error ? (
        <p className="text-xs text-destructive pl-4 break-words">{String(outcome.error)}</p>
      ) : (
        summary && <p className="text-xs text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] pl-4 break-words">{summary}</p>
      )}
    </div>
  );
}

/** One-line human summary of a command result, so stored output is readable without opening it. */
function summarize(o: Record<string, unknown> | undefined) {
  if (!o || typeof o !== 'object') return null;
  for (const key of ['message', 'spoken', 'summary', 'text', 'output']) {
    if (typeof o[key] === 'string' && o[key]) return String(o[key]).slice(0, 300);
  }
  return null;
}

/** Drives the avatar from the newest command's real lifecycle. Success (heart eyes) shows for a few seconds
 * after a command finishes while this page is open, then settles back to idle. */
function useAvatarStateFromCommands(commands: DesktopCommand[], sending: boolean): RivaAvatarState {
  const latest = commands[0];
  const seen = useRef<{ id: string | null; status: string | null; first: boolean }>({ id: null, status: null, first: true });
  const [celebrate, setCelebrate] = useState(false);

  useEffect(() => {
    const prev = seen.current;
    const id = latest ? String(latest.id) : null;
    const status = latest?.status ?? null;
    const changed = id !== prev.id || status !== prev.status;
    if (!latest && prev.first) return;
    seen.current = { id, status, first: false };
    if (!changed || prev.first || status !== 'completed') return;
    setCelebrate(true);
    const t = setTimeout(() => setCelebrate(false), 3000);
    return () => clearTimeout(t);
  }, [latest?.id, latest?.status]);

  if (sending) return 'listening';
  if (!latest) return 'idle';
  if (latest.status === 'pending' || latest.status === 'claimed') return 'thinking';
  if (latest.status === 'failed') return 'error';
  if (latest.status === 'completed' && celebrate) return 'success';
  return 'idle';
}
