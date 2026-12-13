import test from "node:test";
import assert from "node:assert/strict";
import {
  convertSrtToVtt,
  isAllowedSubtitleUrl,
  normalizeBraflixSubtitles,
  normalizeMovieboxCaptions,
  normalizeSubtitleLangCode,
  sortAndDedupeSubtitles,
} from "./subtitles";

test("convertSrtToVtt adds WEBVTT header and converts comma timestamps cleanly", () => {
  const srt = "\uFEFF1\r\n00:00:01,250 --> 00:00:04,500\r\nHello world!\r\n\r\n2\r\n00:00:05,000 --> 00:00:07,100\r\nLine two";
  const vtt = convertSrtToVtt(srt);
  assert.ok(vtt.startsWith("WEBVTT\n\n"));
  assert.ok(vtt.includes("00:00:01.250 --> 00:00:04.500"));
  assert.ok(vtt.includes("00:00:05.000 --> 00:00:07.100"));

  const alreadyVtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi";
  assert.equal(convertSrtToVtt(alreadyVtt), alreadyVtt);
});

test("isAllowedSubtitleUrl enforces allowlisted CDN hosts and safe protocols", () => {
  assert.equal(isAllowedSubtitleUrl("https://subs.strem.io/subtitles/en.srt"), true);
  assert.equal(isAllowedSubtitleUrl("https://bcdnxw.hakunaymatata.com/sub/en.srt"), true);
  assert.equal(isAllowedSubtitleUrl("https://dl.braflix.dev/sub/en.vtt"), true);
  assert.equal(isAllowedSubtitleUrl("https://evil.example.com/sub.srt"), false);
  assert.equal(isAllowedSubtitleUrl("https://user:pass@subs.strem.io/en.srt"), false);
  assert.equal(isAllowedSubtitleUrl("file:///etc/passwd"), false);
});

test("normalizeSubtitleLangCode normalizes ISO-639 variants and labels cleanly", () => {
  assert.equal(normalizeSubtitleLangCode("eng"), "en");
  assert.equal(normalizeSubtitleLangCode("English"), "en");
  assert.equal(normalizeSubtitleLangCode("en-US"), "en");
  assert.equal(normalizeSubtitleLangCode("spa"), "es");
  assert.equal(normalizeSubtitleLangCode("French"), "fr");
});

test("normalizeMovieboxCaptions, normalizeBraflixSubtitles, and sortAndDedupeSubtitles prioritize English", () => {
  const mb = normalizeMovieboxCaptions([
    { id: 1, lan: "spa", lanName: "Spanish", url: "https://bcdnxw.hakunaymatata.com/es.srt" },
    { id: 2, lan: "eng", lanName: "English", url: "https://bcdnxw.hakunaymatata.com/en.srt" },
    { id: 3, lan: "eng", lanName: "Blocked", url: "https://untrusted.host/en.srt" },
  ]);
  assert.equal(mb.length, 2);
  assert.equal(mb[1].lang, "en");
  assert.ok(mb[1].vttUrl.includes("/api/subtitles?u="));
  assert.ok(mb[1].vttUrl.includes("format=vtt"));

  const bf = normalizeBraflixSubtitles([
    { lang: "fr", label: "French", vtt: "https://dl.braflix.dev/fr.vtt" },
    { lang: "eng", label: "English", srt: "https://dl.braflix.dev/en.srt" },
  ]);
  assert.equal(bf.length, 2);

  const sorted = sortAndDedupeSubtitles([...mb, ...bf, ...mb]);
  assert.equal(sorted.length, 4);
  assert.equal(sorted[0].lang, "en");
  assert.equal(sorted[0].source, "moviebox");
  assert.equal(sorted[1].lang, "en");
  assert.equal(sorted[1].source, "braflix");
});
