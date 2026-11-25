import { tikzToSvgAsync } from "@gezhi-io/tikzkit";
import { serveDiagrams, DiagramCompileError } from "./diagram-worker.mjs";
serveDiagrams(
  /** @param {{source:string}} input @returns {Promise<string>} */ async ({
    source,
  }) => {
    const { svg, diagnostics } = await tikzToSvgAsync(source, {
      mathRenderer: "svg-text",
    });
    if (diagnostics.length)
      throw new DiagramCompileError(
        diagnostics
          .map(
            /** @param {{message:string}} diagnostic @returns {string} */ (
              diagnostic,
            ) => diagnostic.message,
          )
          .join("\n") + " Use a tikz block for full TeX compatibility.",
      );
    return svg;
  },
);
