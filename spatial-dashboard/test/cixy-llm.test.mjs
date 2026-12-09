import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it } from "node:test";
import handler from "../api/cixy.js";
import { CIXY_FREE_PROMPT_MAX, cixyPromptPair, cixySystemPrompt } from "../lib/core.js";
import {
  CIXY_LLM_BENCH_MS,
  CIXY_LLM_DEFAULT_MODELS,
  CIXY_LLM_ENV_KEYS,
  CIXY_LLM_ORDER,
  CIXY_LLM_ROUTE_MAX_SECONDS,
  CIXY_LLM_TIMEOUT_MS,
  CixyLlmError,
  cixyComplete,
  cixyTextIsSensitive,
  cixyTranscriptIsSensitive,
  parseModelJson,
  resetCixyLlmBench,
} from "../lib/ai/cixy-llm.js";

const originalFetch = globalThis.fetch;
const originalNow = Date.now;
const originalInfo = console.info;
const USER_TEXT = "USER_MESSAGE_SHOULD_NOT_BE_LOGGED";
const SECRET_KEY = "test-provider-key";

function clearLlmEnv() {
  for (const key of CIXY_LLM_ENV_KEYS) delete process.env[key];
  resetCixyLlmBench();
}

function enable(ids) {
  if (ids.includes("gemini")) process.env.GEMINI_API_KEY = SECRET_KEY;
  if (ids.includes("groq")) process.env.GROQ_API_KEY = SECRET_KEY;
  if (ids.includes("openrouter")) process.env.OPENROUTER_API_KEY = SECRET_KEY;
  if (ids.includes("cloudflare")) {
    process.env.CLOUDFLARE_AI_ACCOUNT_ID = "a".repeat(32);
    process.env.CLOUDFLARE_AI_API_TOKEN = SECRET_KEY;
  }
  if (ids.includes("anthropic")) process.env.ANTHROPIC_API_KEY = SECRET_KEY;
}

function providerOf(url) {
  if (url.includes("generativelanguage.googleapis.com")) return "gemini";
  if (url.includes("api.groq.com")) return "groq";
  if (url.includes("openrouter.ai")) return "openrouter";
  if (url.includes("api.cloudflare.com")) return "cloudflare";
  if (url.includes("api.anthropic.com")) return "anthropic";
  return "unknown";
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function okFor(id, text) {
  if (id === "gemini") {
    return jsonResponse(200, {
      candidates: [{ content: { parts: [{ thought: true, text: "hidden" }, { text }] } }],
    });
  }
  if (id === "anthropic") return jsonResponse(200, { content: [{ type: "text", text }] });
  if (id === "cloudflare") return jsonResponse(200, { success: true, result: { response: text } });
  return jsonResponse(200, { choices: [{ message: { content: text } }] });
}

function scriptedFetch(steps) {
  const urls = [];
  const inits = [];
  const cursor = new Map();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    urls.push(url);
    inits.push(init ?? {});
    const id = providerOf(url);
    if (id === "unknown") throw new Error("unexpected url");
    const list = steps[id] ?? [];
    const index = cursor.get(id) ?? 0;
    cursor.set(id, index + 1);
    const step = list[index] ?? list[list.length - 1];
    if (!step) throw new Error(`unscripted ${id}`);
    if (step === "throw") throw new TypeError("network down");
    if (step === "timeout") {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    }
    if ("text" in step) return okFor(id, step.text);
    return jsonResponse(step.status, step.body ?? { error: "no" });
  };
  return { urls, inits };
}

const ask = {
  system: "You are Cixy.",
  messages: [{ role: "user", content: USER_TEXT }],
  maxTokens: 256,
};

const logs = [];

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(name, value) { this.headers[name] = value; },
    end(payload) { this.body = payload; },
  };
}

describe("cixy text provider chain", { concurrency: 1 }, () => {
  beforeEach(() => {
    clearLlmEnv();
    logs.length = 0;
    console.info = (...args) => {
      logs.push(args.map(String).join(" "));
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    console.info = originalInfo;
    clearLlmEnv();
  });

  it("tries Cloudflare first, then Gemini, and stops at the first success", async () => {
    assert.deepEqual(CIXY_LLM_ORDER, ["cloudflare", "gemini", "openrouter", "groq", "anthropic"]);
    assert.equal(CIXY_LLM_TIMEOUT_MS.cloudflare, 15_000);
    assert.equal(CIXY_LLM_TIMEOUT_MS.gemini, 15_000);
    assert.equal(CIXY_LLM_DEFAULT_MODELS.gemini, "gemini-2.5-flash-lite");
    assert.equal(CIXY_LLM_DEFAULT_MODELS.anthropic, "claude-sonnet-5");
    assert.equal(CIXY_LLM_BENCH_MS, 60_000);
    const budget = CIXY_LLM_ORDER.reduce((sum, id) => sum + CIXY_LLM_TIMEOUT_MS[id], 0);
    assert.ok(budget <= CIXY_LLM_ROUTE_MAX_SECONDS * 1000);
    enable(CIXY_LLM_ORDER);
    const seen = scriptedFetch({
      cloudflare: [{ text: "from cloudflare" }],
      gemini: [{ text: "from gemini" }],
      openrouter: [{ text: "from openrouter" }],
      groq: [{ text: "from groq" }],
      anthropic: [{ text: "from anthropic" }],
    });

    const result = await cixyComplete(ask);
    assert.deepEqual(result, {
      text: "from cloudflare",
      provider: "cloudflare",
      model: CIXY_LLM_DEFAULT_MODELS.cloudflare,
    });
    assert.deepEqual(seen.urls.map(providerOf), ["cloudflare"]);
    assert.equal(seen.urls[0]?.includes(SECRET_KEY), false);
    const headers = new Headers(seen.inits[0]?.headers);
    assert.equal(headers.get("authorization"), `Bearer ${SECRET_KEY}`);
    assert.ok(seen.inits[0]?.signal instanceof AbortSignal);
    const body = JSON.parse(String(seen.inits[0]?.body));
    assert.equal(body.messages[0]?.content, "You are Cixy.");
    assert.equal(body.max_tokens, 256);
  });

  it("skips providers whose env vars are missing, including Groq", async () => {
    process.env.GEMINI_API_KEY = "   ";
    process.env.GROQ_API_KEY = "";
    enable(["openrouter", "anthropic"]);
    const seen = scriptedFetch({
      openrouter: [{ status: 500 }],
      anthropic: [{ text: "from anthropic" }],
    });

    const result = await cixyComplete(ask);
    assert.equal(result.provider, "anthropic");
    assert.equal(result.model, CIXY_LLM_DEFAULT_MODELS.anthropic);
    assert.equal(result.text, "from anthropic");
    assert.deepEqual(seen.urls.map(providerOf), ["openrouter", "anthropic"]);
  });

  it("falls through a low credit balance and a 429, and benches both for 60 seconds", async () => {
    enable(["cloudflare", "gemini", "openrouter"]);
    let now = 1_000_000;
    Date.now = () => now;
    const seen = scriptedFetch({
      cloudflare: [{ status: 429, body: { error: "rate limit" } }, { text: "from cloudflare" }],
      gemini: [{ status: 400, body: { error: { message: "Your credit balance is too low to access the Anthropic API." } } }],
      openrouter: [{ text: "from openrouter" }],
    });

    const first = await cixyComplete(ask);
    assert.equal(first.provider, "openrouter");
    assert.equal(first.model, CIXY_LLM_DEFAULT_MODELS.openrouter);
    assert.deepEqual(seen.urls.map(providerOf), ["cloudflare", "gemini", "openrouter"]);

    seen.urls.length = 0;
    now = 1_000_000 + 30_000;
    const second = await cixyComplete(ask);
    assert.equal(second.provider, "openrouter");
    assert.deepEqual(seen.urls.map(providerOf), ["openrouter"]);

    seen.urls.length = 0;
    now = 1_000_000 + CIXY_LLM_BENCH_MS + 1;
    const third = await cixyComplete(ask);
    assert.equal(third.provider, "cloudflare");
    assert.equal(seen.urls.map(providerOf)[0], "cloudflare");
  });

  it("does not bench a timeout, and still tries when every provider is benched", async () => {
    enable(["cloudflare", "gemini"]);
    let now = 5_000;
    Date.now = () => now;
    const seen = scriptedFetch({
      cloudflare: ["timeout", { text: "from cloudflare" }],
      gemini: [{ text: "from gemini" }],
    });

    const first = await cixyComplete(ask);
    assert.equal(first.provider, "gemini");
    assert.equal(first.text, "from gemini");
    assert.deepEqual(seen.urls.map(providerOf), ["cloudflare", "gemini"]);

    seen.urls.length = 0;
    now = 5_000 + 1_000;
    const during = await cixyComplete(ask);
    assert.equal(during.provider, "cloudflare");
    assert.deepEqual(seen.urls.map(providerOf), ["cloudflare"]);

    clearLlmEnv();
    console.info = (...args) => {
      logs.push(args.map(String).join(" "));
    };
    enable(["cloudflare", "gemini", "anthropic"]);
    now = 9_000;
    Date.now = () => now;
    const blocked = scriptedFetch({
      cloudflare: [
        { status: 429, body: { error: "rate limit" } },
        { text: "from cloudflare" },
      ],
      gemini: [{ status: 429, body: { error: "too many requests" } }],
      anthropic: [{ status: 400, body: { error: { message: "Your credit balance is too low" } } }],
    });
    await assert.rejects(cixyComplete(ask), (error) => error instanceof CixyLlmError);
    blocked.urls.length = 0;
    now = 9_000 + 1_000;
    const forced = await cixyComplete(ask);
    assert.equal(forced.provider, "cloudflare");
    assert.equal(blocked.urls.map(providerOf)[0], "cloudflare");

    clearLlmEnv();
    console.info = (...args) => {
      logs.push(args.map(String).join(" "));
    };
    enable(["openrouter", "groq"]);
    const server = scriptedFetch({
      openrouter: [{ status: 500 }, { text: "from openrouter" }],
      groq: [{ text: "from groq" }],
    });
    const failed = await cixyComplete(ask);
    assert.equal(failed.provider, "groq");
    server.urls.length = 0;
    const retried = await cixyComplete(ask);
    assert.equal(retried.provider, "openrouter");
    assert.equal(server.urls.map(providerOf)[0], "openrouter");
  });

  it("sends wallet, bank, card, and trading details only to Anthropic", async () => {
    enable(["gemini", "cloudflare", "openrouter", "anthropic"]);
    const seen = scriptedFetch({
      gemini: [{ text: "should not be used" }],
      cloudflare: [{ text: "should not be used" }],
      anthropic: [{ text: "from anthropic" }],
    });
    const messages = [{ role: "user", content: "My trading account number is 88221100 and my wallet balance is 400 Ixis." }];
    assert.equal(cixyTranscriptIsSensitive(messages), true);
    assert.equal(cixyTranscriptIsSensitive([{ content: "Where is Truck 4471?" }]), false);
    assert.equal(cixyTextIsSensitive("Never invent a balance.", messages), true);

    const result = await cixyComplete({
      ...ask,
      messages,
      sensitive: true,
      anthropicModel: "claude-sonnet-5",
      temperature: 0.4,
    });
    assert.equal(result.provider, "anthropic");
    assert.equal(result.model, "claude-sonnet-5");
    assert.deepEqual(seen.urls.map(providerOf), ["anthropic"]);
    const body = JSON.parse(String(seen.inits[0]?.body));
    assert.equal(body.model, "claude-sonnet-5");
    assert.equal(body.temperature, 0.4);
    assert.equal(body.system, "You are Cixy.");
    assert.equal(JSON.stringify(seen.inits).includes("88221100"), true);
    assert.equal(seen.urls.some((url) => url.includes("cloudflare") || url.includes("googleapis") || url.includes("openrouter")), false);
  });

  it("does not fall through to a free provider when a sensitive Anthropic call fails", async () => {
    enable(["gemini", "anthropic"]);
    const seen = scriptedFetch({
      gemini: [{ text: "from gemini" }],
      anthropic: [{ status: 400, body: { error: { message: "Your credit balance is too low" } } }],
    });
    await assert.rejects(cixyComplete({ ...ask, sensitive: true }), (error) => {
      assert.ok(error instanceof CixyLlmError);
      assert.equal(error.billing, true);
      assert.match(error.message, /credit balance/);
      return true;
    });
    assert.deepEqual(seen.urls.map(providerOf), ["anthropic"]);
  });

  it("logs the provider and omits keys and message text", async () => {
    enable(["cloudflare", "gemini"]);
    scriptedFetch({
      cloudflare: [{ status: 429, body: { error: USER_TEXT } }],
      gemini: [{ text: "from gemini" }],
    });
    await cixyComplete(ask);
    const joined = logs.join("\n");
    assert.match(joined, /cixy_llm_answered/);
    assert.match(joined, /"provider":"gemini"/);
    assert.match(joined, /"provider":"cloudflare"/);
    assert.equal(joined.includes(SECRET_KEY), false);
    assert.equal(joined.includes(USER_TEXT), false);
    assert.equal(joined.includes("x-goog-api-key"), false);
  });

  it("gives free models the short prompt and Anthropic the full one", async () => {
    enable(["cloudflare", "anthropic"]);
    const seen = scriptedFetch({
      cloudflare: [{ status: 429, body: { error: "rate limit" } }],
      anthropic: [{ text: "from anthropic" }],
    });
    const assets = Array.from({ length: 40 }, (_, i) => ({
      id: `GX-${i}`,
      name: `Asset ${i} ${"north ".repeat(12)}`,
      type: "truck",
      latitude: 51.9,
      longitude: 4.1,
      heading: 90,
      speedKph: 40,
      source: "customer",
      alarm: true,
      alarmReason: "delay ".repeat(40),
    }));
    const prompts = cixyPromptPair({ tenant: "acme", assets });
    assert.ok(prompts.system.length > CIXY_FREE_PROMPT_MAX);
    assert.ok(prompts.systemFree.length < prompts.system.length);
    assert.ok(prompts.systemFree.length <= CIXY_FREE_PROMPT_MAX);
    assert.match(prompts.systemFree, /You are Cixy/);
    assert.match(prompts.systemFree, /fleet telematics/);
    assert.match(prompts.system, /Asset 39/);
    assert.equal(prompts.systemFree.includes("Asset 39"), false);

    const result = await cixyComplete({
      system: prompts.system,
      systemFree: prompts.systemFree,
      messages: [{ role: "user", content: "Where is the fleet?" }],
      maxTokens: 700,
    });
    assert.equal(result.provider, "anthropic");
    const cloudflareBody = JSON.parse(String(seen.inits[0]?.body));
    assert.equal(cloudflareBody.messages[0]?.content, prompts.systemFree.trim());
    const anthropicBody = JSON.parse(String(seen.inits[1]?.body));
    assert.equal(anthropicBody.system, prompts.system.trim());
    assert.equal(anthropicBody.model, "claude-sonnet-5");
    assert.match(cixySystemPrompt({}), /none in view/);
  });

  it("strips code fences before validating JSON", () => {
    const parsed = parseModelJson("```json\n{\"ok\":true,\"note\":\"clear\"}\n```");
    assert.deepEqual(parsed, { ok: true, note: "clear" });
    assert.throws(() => parseModelJson("not json at all"), SyntaxError);
  });

  it("gives the Cixy route enough function time", () => {
    const chat = readFileSync(new URL("../api/cixy.js", import.meta.url), "utf8");
    const vercel = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
    assert.match(chat, /export const maxDuration = 60/);
    assert.match(chat, /maxDuration: 60/);
    assert.match(vercel, /"maxDuration": 60/);
    assert.ok(60 >= CIXY_LLM_ROUTE_MAX_SECONDS);
  });

  it("answers public chat from Cloudflare and keeps a wallet message on Anthropic", async () => {
    enable(["cloudflare", "gemini", "anthropic"]);
    const seen = scriptedFetch({
      cloudflare: [{ text: "The demo fleet is near Rotterdam." }, { text: "should not be used" }],
      gemini: [{ text: "should not be used" }],
      anthropic: [{ text: "I will not repeat that account number." }],
    });
    const res = mockRes();
    await handler(
      { method: "POST", headers: { "x-forwarded-for": "203.0.113.10" }, body: { messages: [{ role: "user", content: "Where is the fleet?" }] } },
      res,
    );
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.provider, "cloudflare");
    assert.match(body.text, /Rotterdam/);
    assert.deepEqual(seen.urls.map(providerOf), ["cloudflare"]);
    assert.equal(res.body.includes(SECRET_KEY), false);

    seen.urls.length = 0;
    const secret = mockRes();
    await handler(
      {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.11" },
        body: { messages: [{ role: "user", content: "My card number is 4242424242424242" }] },
      },
      secret,
    );
    assert.equal(secret.statusCode, 200);
    assert.equal(JSON.parse(secret.body).provider, "anthropic");
    assert.deepEqual(seen.urls.map(providerOf), ["anthropic"]);
  });
});
