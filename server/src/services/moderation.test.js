import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runLocalModerationFilter } from "./moderation.service.js";

describe("local chat moderation pre-filter", () => {
  it("blocks direct and obfuscated abusive messages", () => {
    const direct = runLocalModerationFilter("You are an asshole");
    assert.equal(direct.allowed, false);
    assert.equal(direct.source, "local_filter");

    const leet = runLocalModerationFilter("What a sh1t call b!tch");
    assert.equal(leet.allowed, false);

    const stretched = runLocalModerationFilter("fuuuuck this umpiring");
    assert.equal(stretched.allowed, false);

    const punctuated = runLocalModerationFilter("total b.u.l.l.s.h.i.t");
    assert.equal(punctuated.allowed, false);
  });

  it("allows normal competitive cricket banter without false positives", () => {
    const banter1 = runLocalModerationFilter(
      "What a terrible shot, Aus is getting smashed!"
    );
    assert.equal(banter1.allowed, true);

    const banter2 = runLocalModerationFilter(
      "Class bowling from Bumrah, absolute killer yorker!"
    );
    assert.equal(banter2.allowed, true);

    const banter3 = runLocalModerationFilter(
      "Pass the strike back to Kohli, 11+ runs this over!"
    );
    assert.equal(banter3.allowed, true);
  });
});
