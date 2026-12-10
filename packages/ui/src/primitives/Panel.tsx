import type { ReactNode, Ref } from "react";

import styles from "./panel.module.css";

export interface PanelProps {
  ref?: Ref<HTMLElement>;
  id?: string;
  /** The region's accessible name. */
  label: string;
  header?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string | undefined;
}

/** A labelled surface with an optional header and footer (frame 1, the 360 px panel). */
export function Panel({ ref, id, label, header, footer, children, className }: PanelProps) {
  return (
    <aside ref={ref} id={id} tabIndex={id ? -1 : undefined} aria-label={label} className={className ? `${styles.panel} ${className}` : styles.panel}>
      {header !== undefined && <header className={styles.header}>{header}</header>}
      <div className={styles.body} role="group" aria-label={label} tabIndex={0}>{children}</div>
      {footer !== undefined && <footer className={styles.footer}>{footer}</footer>}
    </aside>
  );
}
