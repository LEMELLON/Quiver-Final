import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { fixExtractedText, fixPdfKerningSpacing, groupPdfTextItems, isOcrGibberishLine, reconstructOcrLayout } from "./text-fixer.js";

describe("fixExtractedText markdown stripping", () => {
  it("strips heading markers", () => {
    expect(fixExtractedText("### Data Warehousing")).toBe("Data Warehousing");
  });
  it("strips bold wrappers", () => {
    expect(fixExtractedText("**Database Security**")).toBe("Database Security");
  });
  it("strips italic wrappers", () => {
    expect(fixExtractedText("*emphasis*")).toBe("emphasis");
  });
  it("keeps math and bullets intact", () => {
    expect(fixExtractedText("2 * 3 = 6")).toBe("2 * 3 = 6");
    expect(fixExtractedText("- item one")).toBe("- item one");
  });
});

describe("fixPdfKerningSpacing", () => {
  it("collapses 1-2 letter PDF kerning runs including Discretionary, Applications, Mandatory, SSL, and Inference", () => {
    expect(fixPdfKerningSpacing("D a t a b a s e")).toBe("Database");
    expect(fixPdfKerningSpacing("D i s c r e t i ona r y")).toBe("Discretionary");
    expect(fixPdfKerningSpacing("A pp li c a t i o n s")).toBe("Applications");
    expect(fixPdfKerningSpacing("M a nd a t o r y")).toBe("Mandatory");
    expect(fixPdfKerningSpacing("SS L")).toBe("SSL");
    expect(fixPdfKerningSpacing("I n f e r e n c e")).toBe("Inference");
  });

  it("preserves normal 1-letter words ('a', 'I') surrounded by normal words", () => {
    expect(fixPdfKerningSpacing("This is a test and I like it")).toBe("This is a test and I like it");
    expect(fixPdfKerningSpacing("It works as a part of a network")).toBe("It works as a part of a network");
  });
});

describe("fixExtractedText", () => {
  it("repairs spaced-out character runs and CamelCase boundaries from Slide 30-4", () => {
    const broken =
      "Introduction to Database Security Issues (cont’d.) D a t a b a s e w o r k s a s p a r t o f a n e t w o r k o f s e r v i c e s A p p l i c a t i o n s , Webservers, firewalls, SSL terminators\n" +
      "Copyright © 2016 RamezElmasri and Shamkant B. Navathe";
    const fixed = fixExtractedText(broken);
    expect(fixed).toContain("Databaseworksaspartofanetworkofservices Applications");
    expect(fixed).toContain("Ramez Elmasri");
    expect(fixed).toContain("SSL");
  });

  it("normalizes spaced words and bullet glyphs cleanly", () => {
    const input = "▪ D a t a b a s e\n• AccessControl\n■ FlowControl";
    const fixed = fixExtractedText(input);
    expect(fixed).toBe("- Database\n- Access Control\n- Flow Control");
  });

  it("repairs Discretionary and Mandatory kerning inside fixExtractedText", () => {
    const input = "D i s c r e t i ona r y access control and M a nd a t o r y access control.";
    expect(fixExtractedText(input)).toBe("Discretionary access control and Mandatory access control.");
  });
});

describe("groupPdfTextItems", () => {
  it("groups character-by-character PDF.js items into clean words and lines by X/Y coordinates", () => {
    const items = [
      // Line 1 (y=700): "Database Security"
      { str: "D", transform: [12, 0, 0, 12, 10, 700], width: 8 },
      { str: "a", transform: [12, 0, 0, 12, 18, 700], width: 6 },
      { str: "t", transform: [12, 0, 0, 12, 24, 700], width: 4 },
      { str: "a", transform: [12, 0, 0, 12, 28, 700], width: 6 },
      { str: "Security", transform: [12, 0, 0, 12, 42, 700], width: 45 },
      // Line 2 (y=680): "Access control"
      { str: "Access", transform: [12, 0, 0, 12, 10, 680], width: 38 },
      { str: "control", transform: [12, 0, 0, 12, 54, 680], width: 36 },
    ];
    expect(groupPdfTextItems(items)).toBe("Data Security\nAccess control");
  });

  it("preserves relative indentation levels and splits joined parentheticals like relation(table)", () => {
    const items = [
      { str: "Threats to databases", transform: [14, 0, 0, 14, 20, 700], width: 120 },
      { str: "Loss of integrity", transform: [12, 0, 0, 12, 46, 680], width: 95 },
      { str: "Improper modification of relation(table)", transform: [11, 0, 0, 11, 70, 660], width: 180 },
    ];
    const grouped = groupPdfTextItems(items);
    expect(grouped).toBe(
      "Threats to databases\n  Loss of integrity\n    Improper modification of relation (table)"
    );
  });

  it("splits high-frequency PDF-glued prepositions and articles without breaking normal words", () => {
    const input = "Reviewing log to examineall accesses applied duringa period, Vof R to Bto, contentinto commandin conditionsto alongwhich keyto releaseddata.";
    const fixed = fixExtractedText(input);
    expect(fixed).toContain("examine all");
    expect(fixed).toContain("during a");
    expect(fixed).toContain("V of R");
    expect(fixed).toContain("B to");
    expect(fixed).toContain("content into");
    expect(fixed).toContain("command in");
    expect(fixed).toContain("conditions to");
    expect(fixed).toContain("along which");
    expect(fixed).toContain("key to");
    expect(fixed).toContain("released data");
  });
});

describe("slice B text fixes", () => {
  it("splits glued lowercase, protects CamelCase/Philippine terms, de-hyphenates", () => {
    expect(fixExtractedText("objectivesofos")).toBe("objectives of os");
    for (const w of [
      "implementation",
      "presentation",
      "generalization",
      "authorization",
      "confidentiality",
      "virtualization",
      "synchronization",
      "classification",
      "authentication",
    ]) {
      expect(fixExtractedText(w)).toBe(w);
    }
    expect(fixExtractedText("duringa")).toBe("during a");
    expect(fixExtractedText("DbContext")).toBe("DbContext");
    expect(fixExtractedText("Encomienda")).toBe("Encomienda");
    expect(fixExtractedText("infrastruc-\ntures")).toBe("infrastructures");
  });

  it("drops OCR gibberish but keeps real lines", () => {
    expect(isOcrGibberishLine("c wed & het p Ww")).toBe(true);
    expect(isOcrGibberishLine("Sucesos de las Islas Filipinas")).toBe(false);
    expect(isOcrGibberishLine("CRUD, DTOs, ORM, REST, SQL")).toBe(false);
  });

  it("keeps superscripts on the line and protects left-margin footers", () => {
    const sup = groupPdfTextItems([
      { str: "7", transform: [8, 0, 0, 8, 10, 704], width: 4 },
      { str: "th", transform: [8, 0, 0, 8, 14, 704], width: 6 },
      { str: "Century", transform: [12, 0, 0, 12, 22, 700], width: 40 },
    ]);
    expect(sup.split("\n")).toHaveLength(1);
    const items = [
      { str: "First body line", transform: [12, 0, 0, 12, 50, 700], width: 80 },
      { str: "Second body line", transform: [12, 0, 0, 12, 50, 680], width: 80 },
      { str: "Third body line", transform: [12, 0, 0, 12, 50, 660], width: 80 },
      { str: "Fourth body line", transform: [12, 0, 0, 12, 50, 640], width: 80 },
      { str: "Footer note", transform: [12, 0, 0, 12, 10, 20], width: 60 },
    ];
    const out = groupPdfTextItems(items).split("\n");
    expect(out[0]).toBe("First body line");
    expect(out.at(-1)).toBe("Footer note");
  });

  it("reconstructs Tesseract layout: confidence drop, columns, centered title", () => {
    const w = (text: string, x0: number, y0: number, x1: number, y1: number) => ({
      text, confidence: 90, bbox: { x0, y0, x1, y1 },
    });
    const line = (text: string, x0: number, y0: number, x1: number, y1: number, confidence = 90) => ({
      text, confidence, bbox: { x0, y0, x1, y1 }, words: [w(text, x0, y0, x1, y1)],
    });
    const lines = [
      line("Centered Title", 200, 0, 400, 20),
      line("L1 left", 0, 50, 150, 70), line("R1 right", 350, 50, 500, 70),
      line("L2 left", 0, 80, 150, 100), line("R2 right", 350, 80, 500, 100),
      line("L3 left", 0, 110, 150, 130), line("R3 right", 350, 110, 500, 130),
      line("Lowconf text here", 0, 140, 150, 160, 30),
    ];
    const out = reconstructOcrLayout({ blocks: [{ paragraphs: [{ lines }] }] });
    expect(out).not.toContain("Lowconf");
    expect(out.split("\n")).toEqual([
      "Centered Title", "L1 left", "L2 left", "L3 left", "R1 right", "R2 right", "R3 right",
    ]);
  });
});

describe("in-house PDF layout scanner", () => {
  const item = (str: string, x: number, y: number, width: number, fh = 12) => ({
    str, transform: [fh, 0, 0, fh, x, y], width,
  });

  it("reads Y-verified 2-column pages: header band, left column, right column, footer band", () => {
    const items = [
      item("Information Security Models Overview", 50, 780, 480, 16),
      item("Left one.", 50, 740, 200), item("Right one.", 320, 740, 200),
      item("Left two.", 50, 725, 200), item("Right two.", 320, 725, 200),
      item("Left three.", 50, 710, 200), item("Right three.", 320, 710, 200),
      item("Left four.", 50, 695, 200), item("Right four.", 320, 695, 200),
      item("Page footer spanning the full page width.", 50, 600, 480),
    ];
    expect(groupPdfTextItems(items).split("\n")).toEqual([
      "Information Security Models Overview",
      "Left one.", "Left two.", "Left three.", "Left four.",
      "Right one.", "Right two.", "Right three.", "Right four.",
      "Page footer spanning the full page width.",
    ]);
  });

  it("does not split single-column prose into columns", () => {
    const items = [0, 1, 2, 3, 4, 5].map((i) =>
      item(`Body sentence number ${i} runs across the whole line.`, 50, 700 - i * 14, 480));
    expect(groupPdfTextItems(items).split("\n")).toHaveLength(6);
  });

  it("reflows wrapped sentences, joins soft hyphens, keeps bullets and paragraph breaks", () => {
    const items = [
      item("The Bell-LaPadula model is used for", 50, 700, 300),
      item("confidentiality and the classifi-", 50, 686, 300),
      item("cation of subjects and objects.", 50, 672, 300),
      item("- No read up", 50, 658, 120),
      item("- No write down", 50, 644, 120),
      item("A new paragraph starts here.", 50, 610, 300),
    ];
    expect(groupPdfTextItems(items).split("\n")).toEqual([
      "The Bell-LaPadula model is used for confidentiality and the classification of subjects and objects.",
      "- No read up",
      "- No write down",
      "A new paragraph starts here.",
    ]);
  });

  it("normalizes 90-degree rotated slide pages into top-to-bottom lines", () => {
    const rot = (str: string, x: number, y: number, width: number) => ({ str, transform: [0, 19, -19, 0, x, y], width });
    expect(groupPdfTextItems([
      rot("Across all customers", 301, 132, 173),
      rot("Overview", 270, 132, 80),
      rot("Critical for businesses today", 331, 132, 234),
    ]).split("\n")).toEqual(["Overview", "Across all customers", "Critical for businesses today"]);
  });

  it("strips footnote markers after punctuation", () => {
    const items = [
      item("The Bell-LaPadula model,", 50, 700, 130),
      item("*", 180, 704, 4, 7),
      item("classifies subjects by clearance.", 190, 700, 170),
    ];
    expect(groupPdfTextItems(items)).toBe("The Bell-LaPadula model, classifies subjects by clearance.");
  });
});

describe("v10 PUA bullets and OCR gibberish", () => {
  it("normalizes PUA bullets and drops OCR leaks", () => {
    expect(fixExtractedText("\uf07d some computer components")).toBe("- some computer components");
    expect(fixExtractedText("a \uf0b7 b")).toBe("a b");
    expect(isOcrGibberishLine("CLNEPE Boil ross ao SEr GA Sra ederings :")).toBe(true);
    expect(isOcrGibberishLine("Lea BOR Sexnglo RFy = py ENGi")).toBe(true);
    expect(fixExtractedText("CLNEPE Boil ross ao SEr GA Sra ederings :")).toBe("");
  });
  it("keeps legitimate tokens", () => {
    for (const s of ["DbContext", "SQLite", "Sucesos de las Islas Filipinas", "Encomienda"]) {
      expect(isOcrGibberishLine(s)).toBe(false);
      expect(fixExtractedText(s)).toBe(s);
    }
  });

  it("repairs OCR inline hyphenation while preserving real compounds and strips empty cross-refs", () => {
    expect(fixExtractedText("preferred unit for mea- suring cost")).toBe("preferred unit for measuring cost");
    expect(fixExtractedText("blockchain net- work nodes")).toBe("blockchain network nodes");
    expect(fixExtractedText("uses off- chain and non- blocking calls")).toBe("uses off- chain and non- blocking calls");
    expect(fixExtractedText("major theft (see Note 26.1 on ).")).toBe("major theft.");
  });
});

describe("vendored pdf2md", () => {
  it("exposes browser-safe ESM converters without Node deps", async () => {
    // @ts-expect-error plain JS vendor module
    const m = await import("./vendor/pdf2md.mjs");
    expect(typeof m.pdfDocumentToMarkdown).toBe("function");
    expect(typeof m.pdfDocumentToMarkdownPages).toBe("function");
  });
});
