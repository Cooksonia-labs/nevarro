import { motion, type HTMLMotionProps } from 'framer-motion';
import { duration, easing, reducedMotion } from '../../motion';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';

export interface FadeInProps extends Omit<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'exit'> {
  /** Delay before the fade starts, in seconds. */
  delay?: number;
}

const variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1 },
};

export function FadeIn({ delay = 0, children, transition, ...rest }: FadeInProps) {
  const reduce = usePrefersReducedMotion();
  const t = reduce
    ? { ...reducedMotion, delay: 0 }
    : { duration: duration.base / 1000, ease: easing.decelerate, delay, ...transition };
  return (
    <motion.div variants={variants} initial="hidden" animate="show" transition={t} {...rest}>
      {children}
    </motion.div>
  );
}
