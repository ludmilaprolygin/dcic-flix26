// Isotipo de DCIC-Flix en vector: la "D" azul con el play rojo, redibujada a
// partir de favicon_io/favicon.png (mismas proporciones y colores) para que
// se vea nítida a cualquier tamaño.
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="355 247 1402 1501"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="var(--brand-blue)"
        d="M389 267H900A837 730.5 0 0 1 900 1728H375V811H736V1328H900A372 327 0 0 0 900 674H736Z"
      />
      <polygon
        points="870,844 870,1146 1110,995"
        fill="var(--brand-red)"
        stroke="var(--brand-red)"
        strokeWidth="84"
        strokeLinejoin="round"
      />
    </svg>
  );
}
