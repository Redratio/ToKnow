export function Rule({ label }: { label?: string }) {
  if (!label) return <hr className="rule" />;

  return (
    <div className="rule" role="separator" aria-label={label}>
      <span className="rule-label">{label}</span>
    </div>
  );
}
