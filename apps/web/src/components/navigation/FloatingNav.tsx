import { motion, AnimatePresence } from 'framer-motion';
import { useLocation, useNavigate } from 'react-router-dom';
import { Home, Moon, Zap, Settings, Mic, Mail } from 'lucide-react';
import { useRiva } from '@/hooks/useRiva';
import { useHoldToTalk } from '@/hooks/useHoldToTalk';

/**
 * Flat 6-item pill nav - Home, Sleep, Riva, Focus, Mail, Settings, all the same size/style.
 * Replaces BottomNav.
 *
 * Riva was previously a raised circular "dock" showing RivaAvatar's face, which read as
 * a second mascot alongside DayPlannerAvatar's hero face on Home, and reflowed the bar's
 * shape between routes once hidden there. Riva is now a plain nav icon like the other
 * four: tap opens the command bar, hold starts listening (useHoldToTalk - same gesture
 * DayPlannerAvatar uses on Home), active color when listening/processing. DayPlannerAvatar
 * stays the one place Riva's expressive face lives; this bar is just a utility control,
 * on every route, with a bar shape that never changes.
 */
const navItems = [
  { path: '/app',      label: 'Home',    icon: Home     },
  { path: '/sleep',    label: 'Sleep',   icon: Moon     },
] as const;

const navItemsRight = [
  { path: '/focus',    label: 'Focus',    icon: Zap      },
  { path: '/mail',     label: 'Mail',     icon: Mail     },
  { path: '/settings', label: 'Settings', icon: Settings },
] as const;

const HIDDEN_NAV_ROUTES = ['/alarm/ringing'];

function NavButton({
  label,
  Icon,
  isActive,
  onClick,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  ariaLabel,
}: {
  label: string;
  Icon: typeof Home;
  isActive: boolean;
  onClick?: () => void;
  onPointerDown?: () => void;
  onPointerUp?: () => void;
  onPointerLeave?: () => void;
  onPointerCancel?: () => void;
  ariaLabel?: string;
}) {
  return (
    <motion.button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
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

  const isRivaActive = isListening || isProcessing || location.pathname === '/desktop';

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
            <NavButton key={path} label={label} Icon={Icon} isActive={location.pathname === path} onClick={() => navigate(path)} />
          ))}

          {/* Riva - same flat style as every other item, no raised circle, no face.
              Tap opens the command bar, hold starts listening (useHoldToTalk - same
              gesture as DayPlannerAvatar on Home), which stays the one expressive face. */}
          <NavButton
            label="Riva"
            Icon={Mic}
            isActive={isRivaActive}
            ariaLabel="Riva - tap to ask, hold to talk"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerLeave}
            onPointerCancel={onPointerCancel}
          />

          {navItemsRight.map(({ path, label, icon: Icon }) => (
            <NavButton key={path} label={label} Icon={Icon} isActive={location.pathname === path} onClick={() => navigate(path)} />
          ))}
        </div>
      </div>
    </motion.nav>
  );
}
