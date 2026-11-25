/** Only engine-owned font families and embedded WOFF bytes; never arbitrary CSS.
 * @param {string} css @returns {boolean} */
export function isDiagramFontCss(css) {
  return (
    css.length <= 8 * 1024 * 1024 &&
    /^(?:\s*@font-face\{font-family:TikZKit[\w]+;font-style:(?:normal|italic|oblique);font-weight:(?:normal|bold|[1-9]00);src:url\('data:font\/woff2?;base64,[A-Za-z0-9+/]+=*'\) format\('woff2?'\)\}\s*)+$/.test(
      css,
    )
  );
}

/** Extract only validated offline font rules before a host strips SVG styles.
 * @param {string} html @returns {string} */
export function diagramFontCss(html) {
  const rules = new Set();
  for (const [, css] of html.matchAll(/<style\b[^>]*>([^<]*)<\/style>/g))
    if (isDiagramFontCss(css)) rules.add(css);
  return [...rules].join("\n");
}
