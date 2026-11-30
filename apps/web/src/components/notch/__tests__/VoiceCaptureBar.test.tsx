import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

/**
 * Same discipline as DesktopControlPage.test.tsx: `useRecorderTranscribe` owns real mic capture
 * (getUserMedia/AudioContext), which jsdom can't provide, so it's mocked at the module level and
 * this test drives its two callback args directly — exactly what the real hook does internally
 * (call `transcribe(wavBlob)`, then call `onTranscript(text)` only when non-empty) without
 * needing a MediaRecorder/AudioContext shim.
 */
let capturedOnTranscript: ((text: string) => void) | null = null;
let capturedTranscribe: ((blob: Blob) => Promise<{ text: string }>) | null = null;
const recorderStartMock = vi.fn();
const recorderStopMock = vi.fn();

vi.mock('@/lib/useRecorderTranscribe', () => ({
  useRecorderTranscribe: (onTranscript: (text: string) => void, transcribe: (blob: Blob) => Promise<{ text: string }>) => {
    capturedOnTranscript = onTranscript;
    capturedTranscribe = transcribe;
    return { recording: false, busy: false, start: recorderStartMock, stop: recorderStopMock };
  },
}));

const transcribeMock = vi.fn();
vi.mock('@/lib/localDesktop', () => ({
  localDesktop: {
    transcribe: (...args: unknown[]) => transcribeMock(...args),
  },
}));

import { VoiceCaptureBar } from '@/components/notch/VoiceCaptureBar';

/** Simulates "recording -> stop -> transcribe resolves" exactly like the real hook's own
 * stop(): call transcribe(blob), then only call onTranscript when the trimmed text is non-empty. */
async function finishRecording(blob = new Blob()) {
  const { text } = await capturedTranscribe!(blob);
  if (text.trim()) capturedOnTranscript!(text.trim());
}

describe('VoiceCaptureBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnTranscript = null;
    capturedTranscribe = null;
  });

  it("shows a clear message and no disabled dead-end when transcription is empty", async () => {
    transcribeMock.mockResolvedValueOnce({ text: '', mode: 'clean' });
    render(<VoiceCaptureBar visible onSend={vi.fn()} />);
    // simulate recording -> stop -> transcribe resolves empty
    await act(async () => {
      await finishRecording();
    });
    expect(await screen.findByText(/didn.t catch that/i)).toBeInTheDocument();
    expect(screen.queryByTestId('voice-transcript-input')).not.toBeInTheDocument();
  });

  it("replaces a pending unsent transcript when a new recording finishes", async () => {
    transcribeMock
      .mockResolvedValueOnce({ text: 'first draft', mode: 'clean' })
      .mockResolvedValueOnce({ text: 'second draft', mode: 'clean' });
    render(<VoiceCaptureBar visible onSend={vi.fn()} />);
    // first recording resolves "first draft", second resolves "second draft"
    await act(async () => {
      await finishRecording();
    });
    await act(async () => {
      await finishRecording();
    });
    // after both, the editable box shows only "second draft"
    expect(await screen.findByDisplayValue('second draft')).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/first draft/)).not.toBeInTheDocument();
  });

  it('keeps the transcript visible and shows an error when onSend rejects, instead of silently clearing it', async () => {
    transcribeMock.mockResolvedValueOnce({ text: 'deploy the app', mode: 'clean' });
    const onSend = vi.fn().mockRejectedValueOnce(new Error('desktop backend error: 500'));
    render(<VoiceCaptureBar visible onSend={onSend} />);
    await act(async () => {
      await finishRecording();
    });
    expect(await screen.findByDisplayValue('deploy the app')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));

    expect(await screen.findByText(/desktop backend error: 500/i)).toBeInTheDocument();
    // the confirmed text must still be there for the user to retry or copy — never silently wiped
    expect(screen.getByDisplayValue('deploy the app')).toBeInTheDocument();
    expect(onSend).toHaveBeenCalledWith('deploy the app');
  });

  it('shows an error instead of silently going idle when transcription itself throws', async () => {
    transcribeMock.mockRejectedValueOnce(new Error('backend unreachable'));
    render(<VoiceCaptureBar visible onSend={vi.fn()} />);
    // The real hook's stop() calls this component's `transcribe` wrapper and awaits it — it
    // must never throw out of that await, or the mic button silently returns to idle instead of
    // showing anything (finding 8: distinct from the already-handled empty-transcription case).
    await act(async () => {
      const result = await capturedTranscribe!(new Blob());
      expect(result.text).toBe('');
    });
    expect(await screen.findByText(/couldn.t transcribe.*backend unreachable/i)).toBeInTheDocument();
    expect(screen.queryByText(/didn.t catch that/i)).not.toBeInTheDocument();
  });

  it('reports sticky while holding an unsent transcript, and clears it on send/discard', async () => {
    transcribeMock.mockResolvedValueOnce({ text: 'remind me later', mode: 'clean' });
    const onStickyChange = vi.fn();
    render(<VoiceCaptureBar visible onSend={vi.fn()} onStickyChange={onStickyChange} />);
    expect(onStickyChange).toHaveBeenCalledWith(false);

    await act(async () => {
      await finishRecording();
    });
    expect(onStickyChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /discard/i }));
    expect(onStickyChange).toHaveBeenLastCalledWith(false);
  });

  it('toggles window.bridge.setFocusable on while the transcript is editable and off once done', async () => {
    transcribeMock.mockResolvedValueOnce({ text: 'add a task', mode: 'clean' });
    const setFocusable = vi.fn();
    (window as any).bridge = { setFocusable };
    render(<VoiceCaptureBar visible onSend={vi.fn()} />);

    await act(async () => {
      await finishRecording();
    });
    expect(setFocusable).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /discard/i }));
    expect(setFocusable).toHaveBeenLastCalledWith(false);

    delete (window as any).bridge;
  });
});
