import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaskItem } from '../TaskItem';
import { Task } from '@/types';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    dateKey: '2026-01-01',
    title: 'Write report',
    status: 'todo',
    tag: 'work',
    ...overrides,
  };
}

describe('TaskItem — priority indicator', () => {
  it('renders no priority dot when the task has no priority', () => {
    render(<TaskItem task={makeTask()} onToggle={vi.fn()} />);
    expect(screen.queryByTitle(/Priority/)).toBeNull();
  });

  it('renders a priority dot on the severity scale for priority 1 (destructive)', () => {
    render(<TaskItem task={makeTask({ priority: 1 })} onToggle={vi.fn()} />);
    const dot = screen.getByTitle('Priority 1');
    expect(dot).toHaveStyle({ backgroundColor: 'hsl(var(--destructive))' });
  });

  it('renders a priority dot on the severity scale for priority 2 (warning)', () => {
    render(<TaskItem task={makeTask({ priority: 2 })} onToggle={vi.fn()} />);
    const dot = screen.getByTitle('Priority 2');
    expect(dot).toHaveStyle({ backgroundColor: 'hsl(var(--warning))' });
  });

  it('renders a priority dot on the severity scale for priority 3 (muted-foreground)', () => {
    render(<TaskItem task={makeTask({ priority: 3 })} onToggle={vi.fn()} />);
    const dot = screen.getByTitle('Priority 3');
    expect(dot).toHaveStyle({ backgroundColor: 'hsl(var(--muted-foreground))' });
  });

  it('keeps the tag dot rendered alongside the priority dot (two distinct axes)', () => {
    const { container } = render(<TaskItem task={makeTask({ priority: 1, tag: 'health' })} onToggle={vi.fn()} />);
    expect(screen.getByTitle('Priority 1')).toBeTruthy();
    expect(container.querySelector('.bg-block-mint')).toBeTruthy();
  });
});
