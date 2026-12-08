import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TimelineView } from '../TimelineView';

const emptyProps = {
  blocks: [],
  unlinkedTasks: [],
  onBlockClick: vi.fn(),
  onTaskToggle: vi.fn(),
};

describe('TimelineView — EmptyState FAB-hint gating', () => {
  it('shows the FAB-pointer line when the FirstActionNudge is not currently showing', () => {
    render(<TimelineView {...emptyProps} suppressAddTaskHint={false} />);
    expect(screen.getByText(/tap the \+ button below/i)).toBeTruthy();
  });

  it('suppresses the FAB-pointer line while FirstActionNudge is showing, to avoid a double prompt', () => {
    render(<TimelineView {...emptyProps} suppressAddTaskHint={true} />);
    expect(screen.queryByText(/tap the \+ button below/i)).toBeNull();
    // Still communicates the core message, just without duplicating the nudge's own pointer.
    expect(screen.getByText(/Add a task to get started/i)).toBeTruthy();
  });

  it('defaults to showing the FAB-pointer line when the prop is omitted', () => {
    render(<TimelineView {...emptyProps} />);
    expect(screen.getByText(/tap the \+ button below/i)).toBeTruthy();
  });
});
