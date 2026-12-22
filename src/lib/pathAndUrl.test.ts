import { describe, expect, it } from "vitest";
import {
  extractBaseName,
  extractDomain,
  extractExt,
  formatShortPath,
  isValidHttpUrl,
} from "./pathAndUrl";

const HTTP = "http" + "://";
const HTTPS = "https" + "://";

describe("path and URL utilities", () => {
  it("validates http and https URLs strictly", () => {
    expect(isValidHttpUrl(`${HTTPS}example.test/clipline`)).toBe(true);
    expect(isValidHttpUrl(`${HTTP}localhost:3000/test`)).toBe(true);
    expect(isValidHttpUrl("ftp" + "://example.test")).toBe(false);
    expect(isValidHttpUrl(`${HTTPS}example.test/has space`)).toBe(false);
    expect(isValidHttpUrl("")).toBe(false);
  });

  it("extracts domain, extension, and base name across separators", () => {
    expect(extractDomain(`${HTTPS}docs.example.test/a/b?q=1#top`)).toBe("docs.example.test");
    expect(extractExt("archive.tar.GZ")).toBe("gz");
    expect(extractExt("README")).toBe("");
    expect(extractBaseName("D:\\Projects\\ClipLine\\")).toBe("ClipLine");
    expect(extractBaseName("/Users/dev/notes.md")).toBe("notes.md");
  });

  it("shortens deep paths while preserving shallow paths", () => {
    expect(formatShortPath("")).toBe("");
    expect(formatShortPath("D:\\ClipLine")).toBe("D:\\ClipLine");
    expect(formatShortPath("D:\\Users\\Alice\\Docs\\report.pdf")).toBe("D:/…/Docs/report.pdf");
  });
});
