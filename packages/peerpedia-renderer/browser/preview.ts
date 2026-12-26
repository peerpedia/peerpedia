// Keep the full book in this worker so cross-chapter references resolve locally.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { createDocumentRenderer, type DocumentInput } from "../core.mjs";

const render = createDocumentRenderer({
  hash(source: string): string {
    return bytesToHex(sha256(new TextEncoder().encode(source)));
  },
});
type Book = Required<
  Pick<DocumentInput, "pages" | "bibliography" | "numberSections">
> & { index: number };
let book: Book;
self.onmessage = async ({
  data,
}: MessageEvent<{
  book?: Book;
  source: string;
  revision: number;
}>): Promise<void> => {
  if (data.book) book = data.book;
  const { revision, source } = data;
  book.pages[book.index].markdown = source;
  try {
    const result = await render(book);
    self.postMessage({ revision, html: result.pages[book.index].html });
  } catch (error) {
    self.postMessage({
      revision,
      error: error instanceof Error ? error.message : "Check the Markdown.",
    });
  }
};
