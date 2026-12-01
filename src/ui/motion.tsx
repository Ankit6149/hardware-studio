'use client';

import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

export const HS_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

/**
 * One-time in-view reveal for composed sections. Default state is visible
 * (SSR/no-JS safe via initial=false fallback in consumers that need it);
 * reduced motion collapses to opacity only.
 */
export const Reveal: React.FC<{
  children: React.ReactNode;
  className?: string;
  delay?: number;
  y?: number;
}> = ({ children, className, delay = 0, y = 12 }) => {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: reduce ? 0 : y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-64px' }}
      transition={{ duration: 0.5, delay, ease: HS_EASE }}
    >
      {children}
    </motion.div>
  );
};

/** Fast continuity for studio view switches (Operate: never make users wait). */
export const ViewTransition: React.FC<{
  viewKey: string;
  children: React.ReactNode;
  className?: string;
}> = ({ viewKey, children, className }) => {
  const reduce = useReducedMotion();
  return (
    <motion.div
      key={viewKey}
      className={className}
      initial={{ opacity: 0, y: reduce ? 0 : 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: HS_EASE }}
    >
      {children}
    </motion.div>
  );
};
