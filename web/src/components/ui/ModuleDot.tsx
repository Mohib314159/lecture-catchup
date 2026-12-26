import { hue } from './hue';

export function ModuleDot({ color, size = 8, className = '' }: { color: string; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 lc-mod rounded-full ${className}`}
      style={{ width: size, height: size, backgroundColor: hue(color) }}
    />
  );
}
