/**
 * The owner's hand-lettered "Travel buddy", recoloured to the palette (the same artwork as the
 * app's tab headers). Both versions are in the page; the stylesheet shows the one for the theme.
 */
export function BrandScript({ height = 34 }: { height?: number }) {
  return (
    <span className="brand-script" role="img" aria-label="Travel Buddy" style={{ height }}>
      <img className="for-light" src="/brand/script-light.png" alt="" height={height} />
      <img className="for-dark" src="/brand/script-dark.png" alt="" height={height} />
    </span>
  );
}
