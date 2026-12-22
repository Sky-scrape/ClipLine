import { motion } from "motion/react";

/**
 * The dimming band behind a modal. It hugs the sheet instead of covering the whole window, which
 * is mostly a transparent rack canvas. `className` carries the tone (and any size override).
 */
export function ModalScrim({ className = "" }: { className?: string }) {
  return (
    <motion.div
      aria-hidden="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className={`pointer-events-none absolute inset-y-0 left-1/2 w-[490px] max-w-full -translate-x-1/2 rounded-b-[18px] backdrop-blur-[2px] ${className}`}
    />
  );
}
