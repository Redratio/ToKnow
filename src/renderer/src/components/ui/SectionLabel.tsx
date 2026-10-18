import type { ReactNode } from 'react';

export function SectionLabel({
  index,
  children
}: {
  index: number | string;
  children: ReactNode;
}) {
  const serial =
    typeof index === 'number' ? String(index).padStart(2, '0') : index;

  return (
    <div className="section-label">
      <span className="section-label-index">{serial}</span>
      <span className="section-label-text">{children}</span>
    </div>
  );
}
