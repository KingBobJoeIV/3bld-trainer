/** A styled `<kbd>`. Use for every key reference in hints and help. */

import type { ReactNode } from 'react';

export interface KeycapProps {
  children: ReactNode;
  /** Slightly smaller, for inline use in body text. */
  small?: boolean;
  className?: string;
}

/** ```tsx <Keycap>Space</Keycap> ``` */
export function Keycap({ children, small = false, className }: KeycapProps) {
  return (
    <kbd className={['keycap', small ? 'keycap--sm' : '', className].filter(Boolean).join(' ')}>
      {children}
    </kbd>
  );
}

export default Keycap;
