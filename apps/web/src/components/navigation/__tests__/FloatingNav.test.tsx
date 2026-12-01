import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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

describe('FloatingNav', () => {
  it('renders Home, Sleep, Focus, Settings and the center Riva button', () => {
    render(
      <MemoryRouter initialEntries={['/app']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByText('Sleep')).toBeInTheDocument();
    expect(screen.getByText('Focus')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByTestId('riva-avatar-stub')).toBeInTheDocument();
  });

  it('navigates to /desktop when the center Riva button is tapped', () => {
    render(
      <MemoryRouter initialEntries={['/app']}>
        <FloatingNav />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText(/open the assistant console/i));
    expect(navigateMock).toHaveBeenCalledWith('/desktop');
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
