import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FloatingNav } from '@/components/navigation/FloatingNav';

const navigateMock = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

vi.mock('@/components/riva/RivaAvatar', () => ({
  RivaAvatar: () => <div data-testid="riva-avatar-stub" />,
}));

const rivaState = {
  isListening: false,
  isProcessing: false,
  startListening: vi.fn(),
  stopListening: vi.fn(),
  setIsCommandBarOpen: vi.fn(),
};

vi.mock('@/hooks/useRiva', () => ({
  useRiva: () => rivaState,
}));

beforeEach(() => {
  navigateMock.mockClear();
  rivaState.isListening = false;
  rivaState.isProcessing = false;
  rivaState.startListening = vi.fn();
  rivaState.stopListening = vi.fn();
  rivaState.setIsCommandBarOpen = vi.fn();
});

describe('FloatingNav', () => {
  it('renders Home, Sleep, Focus, Settings and the center Riva button', () => {
    render(
      <MemoryRouter initialEntries={['/focus']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByText('Sleep')).toBeInTheDocument();
    expect(screen.getByText('Focus')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByTestId('riva-avatar-stub')).toBeInTheDocument();
  });

  it('on /app shows the dock without RivaAvatar\'s face, since DayPlannerAvatar covers that there', () => {
    render(
      <MemoryRouter initialEntries={['/app']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.queryByTestId('riva-avatar-stub')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/tap to ask, hold to talk/i)).toBeInTheDocument();
  });

  it('opens the command bar on a quick tap of the Riva pill (under 500ms), does not navigate', () => {
    render(
      <MemoryRouter initialEntries={['/focus']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    const riva = screen.getByLabelText(/tap to ask, hold to talk/i);
    fireEvent.pointerDown(riva);
    fireEvent.pointerUp(riva);
    expect(rivaState.setIsCommandBarOpen).toHaveBeenCalledWith(true);
    expect(rivaState.startListening).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalledWith('/desktop');
  });

  it('starts listening on a hold of the Riva pill past 500ms, not on a quick tap', () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter initialEntries={['/focus']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    const riva = screen.getByLabelText(/tap to ask, hold to talk/i);
    fireEvent.pointerDown(riva);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.pointerUp(riva);
    expect(rivaState.startListening).toHaveBeenCalledTimes(1);
    expect(rivaState.setIsCommandBarOpen).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('opens the command bar on a quick tap of the /app dock too (gesture unchanged there)', () => {
    render(
      <MemoryRouter initialEntries={['/app']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    const riva = screen.getByLabelText(/tap to ask, hold to talk/i);
    fireEvent.pointerDown(riva);
    fireEvent.pointerUp(riva);
    expect(rivaState.setIsCommandBarOpen).toHaveBeenCalledWith(true);
  });

  it('navigates to each flanking item\'s route when tapped', () => {
    render(
      <MemoryRouter initialEntries={['/app']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('Sleep'));
    expect(navigateMock).toHaveBeenCalledWith('/sleep');
    fireEvent.click(screen.getByText('Focus'));
    expect(navigateMock).toHaveBeenCalledWith('/focus');
    fireEvent.click(screen.getByText('Settings'));
    expect(navigateMock).toHaveBeenCalledWith('/settings');
  });

  it('returns null on hidden routes (e.g. alarm ringing)', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/alarm/ringing']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
