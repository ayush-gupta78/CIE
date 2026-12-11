import { expect, it } from "vitest";
import { ProviderError } from "./aiProvider.js";
import { createApp } from "./testApp.js";

it("blocks another provider call during Retry-After", async () => {
  let calls = 0;
  const app = createApp(async () => {
    calls++;
    throw new ProviderError(429, "AI_RATE_LIMIT", "Rate limited.", 60);
  });
  const headers = { host: "127.0.0.1:3001", origin: "http://127.0.0.1:5173" };
  const req = (method: string, url: string, payload?: object) =>
    app.inject({ method, url, headers, payload });
  try {
    await req("PUT", "/api/v1/ai/config", {
      enabled: true,
      consent: true,
      apiKey: "synthetic-key",
    });
    const first = await req("POST", "/api/v1/ai/test", {});
    const second = await req("POST", "/api/v1/ai/test", {});
    expect(first.json().error.code).toBe("AI_RATE_LIMIT");
    expect(first.headers["retry-after"]).toBe("60");
    expect(second.json().error.code).toBe("AI_RATE_LIMIT");
    expect(calls).toBe(1);
  } finally {
    await app.close();
  }
});
