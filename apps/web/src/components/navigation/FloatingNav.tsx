import { motion, AnimatePresence } from 'framer-motion';
import { useLocation, useNavigate } from 'react-router-dom';
import { Home, Moon, Zap, Settings } from 'lucide-react';
import { RivaAvatar, type RivaAvatarState } from '@/components/riva/RivaAvatar';
import { useRiva } from '@/hooks/useRiva';
import { useHoldToTalk } from '@/hooks/useHoldToTalk';

/**
 * Floating pill nav, Riva centered and raised above the bar. Replaces BottomNav.
 *
 * Arrangement (judgment call, not from a supplied reference - see project notes):
 * Home (day planner, has its own Flow/Plan task-calendar toggle), Sleep & Journal
 * (one entry, the two pages link to each other), Riva, Focus, Settings.
 * Learn and Insights move out of this primary bar - a centered pill reads as a
 * pill only up to about four flanking items; they stay reachable from Settings.
 *
 * Riva's center button: tap opens the command bar, hold starts listening - the exact
 * gesture DayPlannerAvatar already uses on Home (shared via useHoldToTalk), so every page
 * has one consistent way to reach Riva instead of Home's hero vs. everywhere-else's
 * separate RivaMic button. The full assistant console at /desktop is still reachable -
 * from the command bar's own "Open full console" link, not from a tap here anymore.
 *
 * On /app the dock stays (same shape/position on every route - no reflow when switching
 * tabs) but swaps its content from RivaAvatar's face to an abstract waveform mark, since
 * DayPlannerAvatar already renders the one expressive face on Home. Same tap/hold gesture
 * either way.
 */
function RivaWaveMark() {
  const bars = [0.35, 1, 0.6, 0.85, 0.45];
  return (
    <div className="flex items-end justify-center" style={{ gap: 2.5, height: 16 }}>
      {bars.map((h, i) => (
        <motion.span
          key={i}
          className="block rounded-full"
          style={{ width: 2.5, height: `${h * 16}px`, background: '#eceaf5', transformOrigin: 'center' }}
          animate={{ scaleY: [0.5, 1, 0.5] }}
          transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut', delay: i * 0.12 }}
        />
      ))}
    </div>
  );
}
const navItems = [
  { path: '/app',      label: 'Home',    icon: Home     },
  { path: '/sleep',    label: 'Sleep',   icon: Moon     },
] as const;

const navItemsRight = [
  { path: '/focus',    label: 'Focus',    icon: Zap      },
  { path: '/settings', label: 'Settings', icon: Settings },
] as const;

const HIDDEN_NAV_ROUTES = ['/alarm/ringing'];

function NavButton({ path, label, Icon, isActive, onClick }: { path: string; label: string; Icon: typeof Home; isActive: boolean; onClick: () => void }) {
  return (
    <motion.button
      key={path}
      type="button"
      onClick={onClick}
      className="relative flex flex-col items-center justify-center flex-1 h-full min-w-0 gap-0.5"
      whileTap={{ scale: 0.82 }}
      transition={{ type: 'spring', stiffness: 500, damping: 30 }}
    >
      <AnimatePresence>
        {isActive && (
          <motion.div
            layoutId="floating-nav-pill"
            className="absolute rounded-full pointer-events-none"
            style={{
              width: '3.2rem',
              height: '3.2rem',
              top: '50%',
              left: '50%',
              marginTop: '-1.6rem',
              marginLeft: '-1.6rem',
              background: 'hsl(var(--primary) / 0.12)',
            }}
            initial={{ opacity: 0, scale: 0.4 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.4 }}
            transition={{ type: 'spring', stiffness: 350, damping: 25 }}
          />
        )}
      </AnimatePresence>
      <Icon
        className="relative transition-colors duration-300"
        style={{
          width: '1.2rem',
          height: '1.2rem',
          color: isActive ? 'hsl(var(--primary))' : 'hsl(var(--nav-inactive))',
          strokeWidth: isActive ? 2.5 : 2,
        }}
      />
      <span
        className="relative transition-colors duration-300 leading-none"
        style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: 'max(0.58rem, 9px)',
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: isActive ? 'hsl(var(--primary))' : 'hsl(var(--nav-inactive))',
          opacity: isActive ? 1 : 0.65,
          fontWeight: isActive ? 600 : 400,
        }}
      >
        {label}
      </span>
    </motion.button>
  );
}

export function FloatingNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isListening, isProcessing, startListening, stopListening, setIsCommandBarOpen } = useRiva();
  const { onPointerDown, onPointerUp, onPointerLeave, onPointerCancel } = useHoldToTalk({
    isListening,
    startListening,
    stopListening,
    openCommandBar: () => setIsCommandBarOpen(true),
  });

  if (HIDDEN_NAV_ROUTES.some((r) => location.pathname.startsWith(r))) return null;

  const isRivaActive = location.pathname === '/desktop';
  const showWaveMark = location.pathname === '/app';
  const rivaState: RivaAvatarState = isListening ? 'listening' : isProcessing ? 'thinking' : 'idle';

  return (
    <motion.nav
      initial={{ y: 110, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: 'spring', damping: 28, stiffness: 260, delay: 0.15 }}
      className="fixed bottom-0 left-0 right-0 z-50 pointer-events-none flex justify-center"
      style={{
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.6rem)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
    >
      <div className="relative pointer-events-auto w-full max-w-lg px-4">
        <div
          className="relative flex items-center justify-around w-full rounded-full border"
          style={{
            height: '4.3rem',
            background: 'hsl(var(--muted) / 0.65)',
            borderColor: 'hsl(var(--border) / 0.4)',
            backdropFilter: 'blur(14px)',
          }}
        >
          {navItems.map(({ path, label, icon: Icon }) => (
            <NavButton key={path} path={path} label={label} Icon={Icon} isActive={location.pathname === path} onClick={() => navigate(path)} />
          ))}

          {/* Center spacer - the raised Riva dock sits visually above this gap. Always
              present, same on every route, so the bar never reflows when switching tabs. */}
          <div className="flex-1 h-full" aria-hidden="true" />

          {navItemsRight.map(({ path, label, icon: Icon }) => (
            <NavButton key={path} path={path} label={label} Icon={Icon} isActive={location.pathname === path} onClick={() => navigate(path)} />
          ))}
        </div>

        {/* Riva dock - raised above the bar, centered, same position on every route. Tap
            opens the command bar, hold starts listening (useHoldToTalk - same gesture as
            DayPlannerAvatar on Home). On /app it shows an abstract waveform mark instead of
            RivaAvatar's face, since DayPlannerAvatar is already the one expressive face there. */}
        <motion.button
          type="button"
          aria-label="Riva - tap to ask, hold to talk"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerLeave}
          onPointerCancel={onPointerCancel}
          whileTap={{ scale: 0.9 }}
          className="absolute left-1/2 rounded-full flex items-center justify-center"
          style={{
            top: '-1.1rem',
            marginLeft: '-2.1rem',
            width: '4.2rem',
            height: '4.2rem',
            background: 'hsl(6 6% 4% / 0.92)',
            border: isRivaActive ? '2px solid hsl(var(--primary))' : '2px solid hsl(var(--border) / 0.5)',
            boxShadow: '0 8px 24px -8px hsl(6 6% 4% / 0.6)',
          }}
        >
          {showWaveMark ? <RivaWaveMark /> : <RivaAvatar state={rivaState} size={34} trackCursor={false} />}
        </motion.button>
      </div>
    </motion.nav>
  );
}
