import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTitle, evaluateStrictTitleMatch } from "./title-match";

test("analyzeTitle extracts installment numbers across Arabic, Roman numerals, and Part words", () => {
  assert.equal(analyzeTitle("Home Alone 3").installment, 3);
  assert.equal(analyzeTitle("Home Alone: Part 2").installment, 2);
  assert.equal(analyzeTitle("Home Alone Part II").installment, 2);
  assert.equal(analyzeTitle("Rocky IV").installment, 4);
  assert.equal(analyzeTitle("Iron Man 3").installment, 3);
  assert.equal(analyzeTitle("Home Alone").installment, null);
  assert.equal(analyzeTitle("Home Alone: Lost in New York").installment, null);
});

test("evaluateStrictTitleMatch rejects Home Alone 3 matching Home Alone or Home Alone 2", () => {
  const match1 = evaluateStrictTitleMatch({
    queryTitle: "Home Alone 3",
    candidateTitle: "Home Alone",
  });
  assert.equal(match1.strong, false);

  const match2 = evaluateStrictTitleMatch({
    queryTitle: "Home Alone 3",
    candidateTitle: "Home Alone 2: Lost in New York",
  });
  assert.equal(match2.strong, false);

  const match3 = evaluateStrictTitleMatch({
    queryTitle: "Home Alone 3",
    candidateTitle: "Home Alone 3",
  });
  assert.equal(match3.strong, true);
  assert.ok(match3.score >= 800);
});

test("evaluateStrictTitleMatch handles sequels, Roman numerals, word divergence, and year gaps", () => {
  // Query unnumbered shouldn't match sequel
  const matchSequel = evaluateStrictTitleMatch({
    queryTitle: "Avatar",
    candidateTitle: "Avatar: The Way of Water 2",
  });
  assert.equal(matchSequel.strong, false);

  // Roman numerals match Arabic numerals
  const matchRoman = evaluateStrictTitleMatch({
    queryTitle: "Rocky 4",
    candidateTitle: "Rocky IV",
  });
  assert.equal(matchRoman.strong, true);

  // Big year gap rejected
  const matchYearGap = evaluateStrictTitleMatch({
    queryTitle: "Home Alone",
    candidateTitle: "Home Alone",
    queryYear: "1990",
    candidateYear: "2021",
    maxYearDiff: 3,
  });
  assert.equal(matchYearGap.strong, false);

  // Partial prefix must not match a completely different movie (e.g. "AGBARA" != "Agbara Nla: The Return")
  const matchPartialFalsePositive = evaluateStrictTitleMatch({
    queryTitle: "Agbara Nla: The Return",
    candidateTitle: "AGBARA",
    queryYear: "2026",
    candidateYear: "2026",
  });
  assert.equal(matchPartialFalsePositive.strong, false);

  const matchMissingSubtitle = evaluateStrictTitleMatch({
    queryTitle: "Agbara Nla: The Return",
    candidateTitle: "Agbara Nla",
    queryYear: "2026",
    candidateYear: "2023",
  });
  assert.equal(matchMissingSubtitle.strong, false);
});
