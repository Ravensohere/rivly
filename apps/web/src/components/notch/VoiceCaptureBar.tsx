import { useCallback, useState } from 'react';
import { useRecorderTranscribe } from '@/lib/useRecorderTranscribe';
import { localDesktop } from '@/lib/localDesktop';
import { Button } from '@/components/ui/button';
import { Mic, Send, X } from 'lucide-react';

/**
 * Click (or spacebar, while the mic button has focus) to record, transcribe via the desktop's
 * `/voice/transcribe`, then review/edit the result before sending. Mic capture itself
 * (getUserMedia/AudioContext) is owned by `useRecorderTranscribe` (already used by
 * DesktopControlPage) rather than reimplemented here with a raw MediaRecorder.
 *
 * Hard product requirement: transcription alone never sends anything. A fresh recording
 * replaces (not appends to) any pending unsent edited text, and only the explicit confirm
 * button calls `onSend`.
 */
export function VoiceCaptureBar({ onSend }: { onSend: (text: string) => void | Promise<void> }) {
  const [transcript, setTranscript] = useState('');
  const [editing, setEditing] = useState(false);
  const [emptyNotice, setEmptyNotice] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Wraps localDesktop.transcribe so the empty-result case (nothing recognizable in the
  // recording) can show feedback here. The hook itself only calls onTranscript when non-empty.
  const transcribe = useCallback(async (wavBlob: Blob) => {
    const result = await localDesktop.transcribe(wavBlob);
    setEmptyNotice(!result.text.trim());
    return result;
  }, []);

  const onTranscript = useCallback((text: string) => {
    setTranscript(text); // replace, never append, so an old unsent draft can't linger
    setEditing(true);
    setEmptyNotice(false);
    setSendError(null);
  }, []);

  const recorder = useRecorderTranscribe(onTranscript, transcribe);

  function toggleRecord() {
    if (recorder.recording) {
      recorder.stop();
    } else {
      setEmptyNotice(false);
      recorder.start();
    }
  }

  function handleMicKeyDown(e: React.KeyboardEvent) {
    if (e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      toggleRecord();
    }
  }

  async function confirmSend() {
    const text = transcript.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSend(text);
      // Only clear the transcript and close editing on confirmed success — on failure the
      // user's reviewed text must stay put, matching DesktopControlPage.tsx's send().
      setTranscript('');
      setEditing(false);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  function discard() {
    setTranscript('');
    setEditing(false);
    setEmptyNotice(false);
    setSendError(null);
  }

  return (
    <div className="flex flex-col gap-2" data-testid="voice-capture-bar">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="icon"
          variant={recorder.recording ? 'default' : 'outline'}
          onClick={toggleRecord}
          onKeyDown={handleMicKeyDown}
          disabled={recorder.busy || sending}
          className={`rounded-full shrink-0 ${recorder.recording ? 'bg-primary hover:bg-primary/90 text-primary-foreground' : ''}`}
          title={recorder.recording ? 'Stop recording' : recorder.busy ? 'Transcribing...' : 'Record a voice command'}
        >
          <Mic className="w-4 h-4" />
        </Button>
        {recorder.busy && <span className="text-xs text-muted-foreground">Transcribing...</span>}
      </div>

      {emptyNotice && (
        <p className="text-xs text-destructive">Didn't catch that. Try recording again.</p>
      )}

      {editing && (
        <div className="flex flex-col gap-2">
          <textarea
            data-testid="voice-transcript-input"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            disabled={sending}
            rows={2}
            className="w-full rounded-md border border-border bg-background p-2 text-sm resize-none"
          />
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={confirmSend} disabled={sending || !transcript.trim()}>
              <Send className="w-3.5 h-3.5" />
              Send
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={discard} disabled={sending}>
              <X className="w-3.5 h-3.5" />
              Discard
            </Button>
          </div>
          {sendError && <p className="text-xs text-destructive">{sendError}</p>}
        </div>
      )}
    </div>
  );
}
