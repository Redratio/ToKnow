export function Skeleton({
  width = '100%',
  height = 16,
  lines = 1
}: {
  width?: number | string;
  height?: number | string;
  lines?: number;
}) {
  const count = Math.max(1, Math.floor(lines));

  return (
    <span className="skeleton-group" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className="skeleton"
          style={{ width, height }}
        />
      ))}
    </span>
  );
}
