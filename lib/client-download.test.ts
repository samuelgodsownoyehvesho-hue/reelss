import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidMediaPreflightResponse,
  validateSameOriginApiDownloadUrl,
  extractPreflightErrorMessage,
} from "./client-download";

test("isValidMediaPreflightResponse rejects error status codes and text/html/json payloads", () => {
  // Valid media responses
  assert.equal(isValidMediaPreflightResponse(200, "video/mp4"), true);
  assert.equal(isValidMediaPreflightResponse(200, "video/x-matroska"), true);
  assert.equal(isValidMediaPreflightResponse(206, "video/mp4"), true);
  assert.equal(isValidMediaPreflightResponse(200, "application/octet-stream"), true);
  assert.equal(isValidMediaPreflightResponse(200, "application/zip"), true);

  // Rejected error statuses
  assert.equal(isValidMediaPreflightResponse(500, "text/html"), false);
  assert.equal(isValidMediaPreflightResponse(502, "application/json"), false);
  assert.equal(isValidMediaPreflightResponse(503, "application/json"), false);
  assert.equal(isValidMediaPreflightResponse(404, "application/json"), false);
  assert.equal(isValidMediaPreflightResponse(400, "application/json"), false);

  // Rejected HTML / JSON error bodies even on 200
  assert.equal(isValidMediaPreflightResponse(200, "text/html; charset=utf-8"), false);
  assert.equal(isValidMediaPreflightResponse(200, "application/json"), false);
  assert.equal(isValidMediaPreflightResponse(200, "application/xhtml+xml"), false);
  assert.equal(isValidMediaPreflightResponse(200, "text/plain"), false);
});

test("validateSameOriginApiDownloadUrl permits safe /api/ URLs and rejects external/relative traversal", () => {
  assert.equal(
    validateSameOriginApiDownloadUrl("/api/datasaver?format=mp4&u=https%3A%2F%2Fcdn.example.com%2Fv.mp4"),
    "/api/datasaver?format=mp4&u=https%3A%2F%2Fcdn.example.com%2Fv.mp4"
  );
  assert.equal(
    validateSameOriginApiDownloadUrl("/api/download?u=https%3A%2F%2Fcdn.example.com%2Fv.mp4&name=Movie.mp4"),
    "/api/download?u=https%3A%2F%2Fcdn.example.com%2Fv.mp4&name=Movie.mp4"
  );
  assert.equal(validateSameOriginApiDownloadUrl("https://malicious.com/api/download"), null);
  assert.equal(validateSameOriginApiDownloadUrl("//evil.com/api/download"), null);
  assert.equal(validateSameOriginApiDownloadUrl("javascript:alert(1)"), null);
  assert.equal(validateSameOriginApiDownloadUrl("/api/download\r\nHost: evil.com"), null);
});

test("extractPreflightErrorMessage returns human-friendly guidance without raw stack traces", () => {
  assert.match(extractPreflightErrorMessage(404), /No playable stream found/i);
  assert.match(extractPreflightErrorMessage(429), /Too many download requests/i);
  assert.match(extractPreflightErrorMessage(503), /Data Saver transcode server is busy/i);
  assert.match(extractPreflightErrorMessage(502), /Stream link expired or upstream timed out/i);
  assert.match(extractPreflightErrorMessage(500, { error: "Custom upstream error" }), /Custom upstream error/);
});
