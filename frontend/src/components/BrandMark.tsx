interface BrandMarkProps {
  /** Rendered edge length in px. */
  size?: number;
  className?: string;
}

/**
 * GlyteTech-ERP brand mark.
 */
export default function BrandMark({ size = 28, className }: BrandMarkProps) {
  return (
    <img
      src="https://ik.imagekit.io/ecuuhbi4w/favicon.png?updatedAt=1745346751624"
      alt="GlyteTech-ERP"
      width={size}
      height={size}
      className={className}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        borderRadius: size >= 40 ? 10 : 6,
        flexShrink: 0,
        display: 'block',
      }}
    />
  );
}
