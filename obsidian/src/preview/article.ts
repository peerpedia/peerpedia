export function articleLink(value: string): string | null {
  if (value.startsWith("#") || /^\?chapter=[\w%-]+(?:#[^\s]*)?$/.test(value))
    return value;
  try {
    const url = new URL(value);
    return ["https:", "http:", "mailto:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** Obsidian sanitizes the markup; the isolated reader adds an offline-only resource policy. */
export function articleFragment(
  doc: Document,
  source: DocumentFragment,
): DocumentFragment {
  const result = doc.importNode(source, true);
  for (const node of Array.from(
    result.querySelectorAll(
      "style,link,script,iframe,object,embed,foreignObject,form,input,button,textarea,select,meta,base,img,video,audio,source,track",
    ),
  ))
    node.remove();
  for (const node of Array.from(result.querySelectorAll("*"))) {
    for (const attribute of Array.from(node.attributes)) {
      const { name, value } = attribute;
      if (
        [
          "src",
          "srcset",
          "poster",
          "action",
          "formaction",
          "data-preview-link",
        ].includes(name)
      )
        node.removeAttribute(name);
      if (name !== "href" && name !== "xlink:href") continue;
      node.removeAttribute(name);
      if (
        node.namespaceURI === "http://www.w3.org/1999/xhtml" &&
        node.localName === "a"
      ) {
        const link = articleLink(value);
        if (link) {
          node.setAttribute("href", "#");
          node.setAttribute("data-preview-link", link);
        }
      } else if (/^#[\w:.-]+$/u.test(value)) node.setAttribute("href", value);
    }
  }
  return result;
}
