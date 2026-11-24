import { describe, expect, it } from "vitest";
import { parseSlideVisualXml } from "./pptx-visual";

describe("parseSlideVisualXml", () => {
  it("extracts background color, positioned text paragraphs, and mapped media refs", () => {
    const slideXml = `
      <p:sld>
        <p:cSld>
          <p:bg><p:bgPr><a:solidFill><a:srgbClr val="F8FAFC"/></a:solidFill></p:bgPr></p:bg>
          <p:spTree>
            <p:sp>
              <p:spPr><a:xfrm><a:off x="952500" y="476250"/><a:ext cx="4762500" cy="952500"/></a:xfrm></p:spPr>
              <p:txBody>
                <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2400" b="1"/><a:t>Cell Biology</a:t></a:r></a:p>
                <a:p><a:pPr><a:buChar char="•"/></a:pPr><a:r><a:rPr sz="1600"/><a:t>Mitochondria makes ATP</a:t></a:r></a:p>
              </p:txBody>
            </p:sp>
            <p:pic>
              <p:blipFill><a:blip r:embed="rId2"/></p:blipFill>
              <p:spPr><a:xfrm><a:off x="1905000" y="1905000"/><a:ext cx="2857500" cy="1905000"/></a:xfrm></p:spPr>
            </p:pic>
          </p:spTree>
        </p:cSld>
      </p:sld>
    `;
    const relsXml = `<Relationships><Relationship Id="rId2" Target="../media/image1.png"/></Relationships>`;
    const slide = parseSlideVisualXml(slideXml, relsXml, 1);

    expect(slide.background).toBe("#F8FAFC");
    expect(slide.texts).toHaveLength(1);
    expect(slide.texts[0]!.x).toBe(100);
    expect(slide.texts[0]!.y).toBe(50);
    expect(slide.texts[0]!.paragraphs[0]).toMatchObject({ text: "Cell Biology", bold: true, align: "center", bullet: false });
    expect(slide.texts[0]!.paragraphs[1]).toMatchObject({ text: "Mitochondria makes ATP", bullet: true });
    expect(slide.imageRefs).toEqual([{ x: 200, y: 200, w: 300, h: 200, path: "ppt/media/image1.png" }]);
  });
});
