import { isDiagramFontCss } from "./diagram-fonts.mjs";
import { parseFragment, serialize } from "parse5";

/** @typedef {import('parse5').DefaultTreeAdapterMap['node']} Node */
/** @typedef {import('parse5').DefaultTreeAdapterMap['element']} Element */
/** @param {Node} node @returns {Generator<Node>} */
export function* htmlNodes(node) {
  yield node;
  if ("childNodes" in node)
    for (const child of node.childNodes) yield* htmlNodes(child);
}
/** @param {Node} node @returns {string} */
export function nodeText(node) {
  let text = "";
  for (const child of htmlNodes(node))
    if ("value" in child) text += child.value;
  return text;
}
/** @param {Element} node @param {string} name @returns {string} */
export function attr(node, name) {
  return (
    node.attrs.find(
      /** @param {{name:string}} a @returns {boolean} */ (a) => a.name === name,
    )?.value ?? ""
  );
}
const tags = new Set(
  "svg g defs symbol pattern filter feGaussianBlur feOffset feColorMatrix feBlend feComposite feFlood feMerge feMergeNode path text tspan use circle ellipse rect line polyline polygon clipPath mask marker linearGradient radialGradient stop title desc style".split(
    " ",
  ),
);
const geometry = new Set(
  "id class d x y dx dy x1 y1 x2 y2 cx cy r rx ry width height viewBox preserveAspectRatio points transform pathLength font-size font-family font-weight font-style text-anchor alignment-baseline dominant-baseline stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity fill-rule fill-opacity opacity clip-rule offset gradientUnits gradientTransform markerUnits markerWidth markerHeight refX refY orient stop-opacity fx fy fr spreadMethod patternUnits patternContentUnits patternTransform filterUnits primitiveUnits filterRes stdDeviation in in2 result mode type values operator k1 k2 k3 k4 flood-color flood-opacity color-interpolation-filters".split(
    " ",
  ),
);
const paints = new Set(
  "fill stroke clip-path mask marker-start marker-mid marker-end stop-color filter".split(
    " ",
  ),
);
const paint =
  /^(?:none|inherit|currentColor|transparent|[a-z]+|#[a-f\d]{3,8}|url\(#[\w:.-]+\)|rgba?\([\d.,%\s]+\))$/i;

/** Obsidian removes SVG use elements. Expand local instances in the shared output
 * so both hosts draw identical glyphs without weakening the host sanitizer.
 * @param {Element} svg @returns {void} */
function expandUses(svg) {
  const definitions = new Map();
  for (const node of htmlNodes(svg))
    if ("attrs" in node && attr(node, "id"))
      definitions.set(attr(node, "id"), node);
  let count = 0,
    bytes = 0;
  const encoder = new TextEncoder();
  /** Bound serialized bytes before allocation, allowing for XML escaping.
   * @param {string} value @returns {number} */
  function escapedSize(value) {
    let size = encoder.encode(value).byteLength;
    const escaped = /[&<>"\u00a0]/g;
    while (escaped.exec(value)) size += 5;
    return size;
  }
  /** Charge the source attributes even when expansion removes them. They cover
   * copied symbol sizes and instance transforms; extra wrapper overhead is bounded.
   * @param {Node} node @returns {void} */
  function charge(node) {
    if ("value" in node) bytes += escapedSize(node.value);
    if ("attrs" in node) {
      bytes += 2 * node.tagName.length + 80;
      for (const attribute of node.attrs)
        bytes +=
          attribute.name.length +
          (attribute.prefix?.length ?? 0) +
          escapedSize(attribute.value) +
          8;
    }
    if (bytes > 8 * 1024 * 1024)
      throw new Error("Diagram output exceeds 8 MB.");
  }
  charge(svg);
  /** @param {Node} source @param {Element} parent @param {Set<string>} stack @param {boolean} instance @returns {Node} */
  function copy(source, parent, stack, instance) {
    charge(source);
    if (++count > 50000) throw new Error("Diagram has too many SVG elements.");
    if (!("attrs" in source)) return { ...source, parentNode: parent };
    const node = {
      ...source,
      attrs: source.attrs.map(
        /** @param {Element['attrs'][number]} a @returns {Element['attrs'][number]} */ (
          a,
        ) => ({ ...a }),
      ),
      childNodes: [],
      parentNode: parent,
    };
    if (instance)
      node.attrs = node.attrs.filter(
        /** @param {Element['attrs'][number]} a @returns {boolean} */ (a) =>
          a.name !== "id",
      );
    if (source.tagName === "use") {
      node.tagName = node.nodeName = "g";
      const id = attr(source, "href").slice(1),
        target = definitions.get(id);
      node.attrs = node.attrs.filter(
        /** @param {Element['attrs'][number]} a @returns {boolean} */ (a) =>
          !["href", "x", "y", "width", "height"].includes(a.name),
      );
      if (!target) return node;
      if (stack.has(id) || stack.size >= 32)
        throw new Error("Circular SVG reference.");
      const x = attr(source, "x") || "0",
        y = attr(source, "y") || "0";
      if (
        ![x, y].every(
          /** @param {string} value @returns {boolean} */ (value) =>
            /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value),
        )
      )
        throw new Error("Unsupported SVG instance coordinates.");
      node.attrs = node.attrs.filter(
        /** @param {Element['attrs'][number]} a @returns {boolean} */ (a) =>
          a.name !== "transform",
      );
      node.attrs.push({
        name: "transform",
        value: `${attr(source, "transform")} translate(${x} ${y})`.trim(),
      });
      const child = copy(target, node, new Set([...stack, id]), true);
      if ("tagName" in child && child.tagName === "symbol") {
        child.tagName = child.nodeName = "svg";
        for (const name of ["width", "height"])
          if (attr(source, name))
            child.attrs.push({ name, value: attr(source, name) });
      }
      node.childNodes.push(child);
      return node;
    }
    node.childNodes = source.childNodes.map(
      /** @param {Node} child @returns {Node} */ (child) =>
        copy(child, node, stack, instance),
    );
    return node;
  }
  svg.childNodes = svg.childNodes.map(
    /** @param {Node} child @returns {Node} */ (child) =>
      copy(child, svg, new Set(), false),
  );
}

/** Remove interactive Typst export extras and normalize both engines to inert SVG.
 * IDs are numbered rather than trusting upstream IDs as CSS/URL fragments.
 * @param {string} source @param {string} prefix @returns {string} */
export function diagramSvg(source, prefix) {
  if (new TextEncoder().encode(source).byteLength > 8 * 1024 * 1024)
    throw new Error("Diagram output exceeds 8 MB.");
  const tree = parseFragment(source);
  const svg = tree.childNodes.find(
    /** @param {Node} n @returns {boolean} */ (n) => n.nodeName === "svg",
  );
  if (!svg || !("attrs" in svg))
    throw new Error("The diagram compiler returned no SVG.");
  const ids = new Map();
  for (const node of htmlNodes(svg))
    if ("attrs" in node && attr(node, "id"))
      ids.set(attr(node, "id"), `${prefix}-${ids.size}`);
  /** @param {Element} node @returns {void} */
  function clean(node) {
    node.childNodes = node.childNodes.filter(
      /** @param {Node} child @returns {boolean} */ (child) => {
        if (child.nodeName === "#text")
          return ["text", "tspan", "title", "desc", "style"].includes(
            node.nodeName,
          );
        if (
          !("attrs" in child) ||
          child.namespaceURI !== "http://www.w3.org/2000/svg" ||
          !tags.has(child.tagName)
        )
          return false;
        if (child.tagName === "style" && !isDiagramFontCss(nodeText(child)))
          return false;
        clean(child);
        return true;
      },
    );
    node.attrs = node.attrs.filter(
      /** @param {Element['attrs'][number]} a @returns {boolean} */ (a) => {
        if (a.name === "id") {
          a.value = ids.get(a.value);
          return true;
        }
        if (
          a.name === "href" &&
          ["use", "linearGradient", "radialGradient", "pattern"].includes(
            node.tagName,
          )
        ) {
          if (!a.value.startsWith("#") || !ids.has(a.value.slice(1)))
            return false;
          a.value = "#" + ids.get(a.value.slice(1));
          return true;
        }
        if (paints.has(a.name)) {
          a.value = a.value.replace(
            /url\(#([^)]*)\)/g,
            /** @param {string} _match @param {string} id @returns {string} */ (
              _match,
              id,
            ) => `url(#${ids.get(id) ?? "missing"})`,
          );
          return paint.test(a.value);
        }
        return geometry.has(a.name);
      },
    );
  }
  for (const node of htmlNodes(svg)) {
    if (node.nodeName === "image" || node.nodeName === "feImage")
      throw new Error("Embedded images are not supported in diagrams.");
    if ("tagName" in node && node.tagName === "a") {
      node.tagName = "g";
      node.nodeName = "g";
    }
  }
  clean(svg);
  expandUses(svg);
  // Typst's interactive stylesheet sets this globally; keep it local to the SVG.
  if (attr(svg, "class").includes("typst-doc")) {
    if (!attr(svg, "fill")) svg.attrs.push({ name: "fill", value: "none" });
    // Typst coordinates are points; unitless SVG dimensions would shrink them to CSS pixels.
    for (const attribute of svg.attrs)
      if (
        ["width", "height"].includes(attribute.name) &&
        /^\d+(?:\.\d+)?$/.test(attribute.value)
      )
        attribute.value += "pt";
  }
  svg.attrs.push({ name: "role", value: "img" });
  tree.childNodes = [svg];
  const output = serialize(tree);
  if (new TextEncoder().encode(output).byteLength > 8 * 1024 * 1024)
    throw new Error("Diagram output exceeds 8 MB.");
  return output;
}

/** @typedef {{kind:string,source:string,node:import('parse5').DefaultTreeAdapterMap['element']}} Fence */
/** @param {string} html @returns {{tree:ReturnType<typeof parseFragment>|null,fences:Fence[]}} */
export function diagramFences(html) {
  const fences = [];
  if (!/data-highlight="(?:typst|cetz|tikzkit)"/.test(html))
    return { tree: null, fences };
  const tree = parseFragment(html);
  for (const node of htmlNodes(tree))
    if (
      node.nodeName === "pre" &&
      "attrs" in node &&
      attr(node, "class").split(" ").includes("bm-code-block")
    ) {
      const kind = attr(node, "data-highlight");
      if (["typst", "cetz", "tikzkit"].includes(kind))
        fences.push({ kind, source: nodeText(node), node });
    }
  return { tree, fences };
}
