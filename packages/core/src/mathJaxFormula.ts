import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/amscd/AmsCdConfiguration.js";
import "mathjax-full/js/input/tex/bbox/BboxConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/braket/BraketConfiguration.js";
import "mathjax-full/js/input/tex/bussproofs/BussproofsConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/cases/CasesConfiguration.js";
import "mathjax-full/js/input/tex/centernot/CenternotConfiguration.js";
import "mathjax-full/js/input/tex/color/ColorConfiguration.js";
import "mathjax-full/js/input/tex/colortbl/ColortblConfiguration.js";
import "mathjax-full/js/input/tex/empheq/EmpheqConfiguration.js";
import "mathjax-full/js/input/tex/enclose/EncloseConfiguration.js";
import "mathjax-full/js/input/tex/extpfeil/ExtpfeilConfiguration.js";
import "mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js";
import "mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js";
import "mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js";
import "mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js";
import "mathjax-full/js/input/tex/textcomp/TextcompConfiguration.js";
import "mathjax-full/js/input/tex/unicode/UnicodeConfiguration.js";
import "mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js";
import "mathjax-full/js/input/tex/verb/VerbConfiguration.js";
import { mathjax } from "mathjax-full/js/mathjax.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { sanitizeNoteHtml } from "./htmlSafety.ts";

// Without those that load further code, reach into the page or need clicks: `require`, `autoload`, `html` and `action`.
const PACKAGES = [
  "base", "ams", "amscd", "bbox", "boldsymbol", "braket", "bussproofs", "cancel", "cases", "centernot", "color", "colortbl", "empheq", "enclose", "extpfeil",
  "gensymb", "mathtools", "mhchem", "newcommand", "noundefined", "textcomp", "unicode", "upgreek", "verb",
];

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

/**
 * Anki's own formula engine, for what KaTeX refuses. The drawing needs neither fonts nor styles; a command that nobody
 * defined stands in red, as in Anki. What `\newcommand` defines holds for the later formulas of the same function.
 */
export function createMathJaxFormula(): (tex: string, displayMode: boolean) => string | null {
  const page = mathjax.document("", {
    InputJax: new TeX({ packages: PACKAGES, formatError: (_input: unknown, error: Error) => { throw error; } }),
    OutputJax: new SVG({ fontCache: "none" }),
  });
  return (tex, displayMode) => {
    let drawing: string;
    try { drawing = adaptor.innerHTML(page.convert(tex, { display: displayMode })); } catch { return null; }
    // `\mmlToken` takes any attribute, also an address.
    return sanitizeNoteHtml(drawing).replace(/<\/?a\b[^>]*>/g, "");
  };
}
