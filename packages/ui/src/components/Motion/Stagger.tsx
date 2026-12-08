import { Children } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { duration, easing, reducedMotion } from '../../motion';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';

const STAGGER_CAP = 6;

export interface StaggerProps extends Omit<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'exit'> {
  /** Delay between successive child reveals, in seconds. Defaults to 0.04s. */
  step?: number;
}

export function Stagger({ step = 0.04, children, ...rest }: StaggerProps) {
  const reduce = usePrefersReducedMotion();
  const count = Children.count(children);
  const staggerChildren = reduce || count > STAGGER_CAP ? 0 : step;

  return (
    <motion.div
      initial="hidden"
      animate="show"
      variants={{ show: { transition: { staggerChildren } } }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

export interface StaggerItemProps extends Omit<HTMLMotionProps<'div'>, 'initial' | 'animate'> {
  /** Pixel offset for the slide. Defaults to 8 (smaller than SlideIn since stagger lists move together). */
  distance?: number;
}

export function StaggerItem({ distance = 8, children, transition, ...rest }: StaggerItemProps) {
  const reduce = usePrefersReducedMotion();

  const variants = reduce
    ? { hidden: { opacity: 0 }, show: { opacity: 1 } }
    : { hidden: { opacity: 0, y: distance }, show: { opacity: 1, y: 0 } };

  const t = reduce
    ? reducedMotion
    : { duration: duration.fast / 1000, ease: easing.decelerate, ...transition };

  return (
    <motion.div variants={variants} transition={t} {...rest}>
      {children}
    </motion.div>
  );
}
