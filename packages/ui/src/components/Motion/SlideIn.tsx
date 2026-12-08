import { motion, type HTMLMotionProps } from 'framer-motion';
import { duration, easing, reducedMotion } from '../../motion';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';

export type SlideDirection = 'up' | 'down' | 'left' | 'right';

export interface SlideInProps extends Omit<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'exit'> {
  /** Direction the content slides in from. Defaults to `up`. */
  from?: SlideDirection;
  /** Distance in pixels. Defaults to 16. */
  distance?: number;
  /** Delay before the slide starts, in seconds. */
  delay?: number;
}

function offset(from: SlideDirection, distance: number) {
  switch (from) {
    case 'up':
      return { x: 0, y: distance };
    case 'down':
      return { x: 0, y: -distance };
    case 'left':
      return { x: distance, y: 0 };
    case 'right':
      return { x: -distance, y: 0 };
  }
}

export function SlideIn({
  from = 'up',
  distance = 16,
  delay = 0,
  children,
  transition,
  ...rest
}: SlideInProps) {
  const reduce = usePrefersReducedMotion();
  const o = offset(from, distance);

  // Reduced motion: opacity-only, no translation.
  const variants = reduce
    ? { hidden: { opacity: 0 }, show: { opacity: 1 } }
    : { hidden: { opacity: 0, ...o }, show: { opacity: 1, x: 0, y: 0 } };

  const t = reduce
    ? { ...reducedMotion, delay: 0 }
    : { duration: duration.base / 1000, ease: easing.decelerate, delay, ...transition };

  return (
    <motion.div variants={variants} initial="hidden" animate="show" transition={t} {...rest}>
      {children}
    </motion.div>
  );
}
