import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { AuthGate } from "./AuthGate";
import { json, request } from "./repositoryApi";
import userEvent from "@testing-library/user-event";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("distinguishes an offline API from a browser requiring pairing", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
  );
  render(
    <AuthGate>
      <p>Privileged workspace</p>
    </AuthGate>,
  );
  expect(await screen.findByText(/Local API is offline/)).toBeTruthy();
  expect(screen.queryByLabelText("Pairing secret")).toBeNull();
});

it("requires terminal pairing before rendering privileged UI and sends CSRF on mutations", async () => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/v1/auth/session")
      return new Response("{}", { status: 401 });
    if (url === "/api/v1/auth/pair") {
      expect(JSON.parse(init?.body as string)).toEqual({
        secret: "synthetic pairing phrase",
      });
      return new Response(JSON.stringify({ csrf: "csrf-fixture" }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ selected: false }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <AuthGate>
      <p>Privileged workspace</p>
    </AuthGate>,
  );
  expect(screen.queryByText("Privileged workspace")).toBeNull();
  const input = await screen.findByLabelText("Pairing secret");
  fireEvent.change(input, { target: { value: "synthetic pairing phrase" } });
  fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
  await screen.findByText("Privileged workspace");
  await request("/api/v1/repository/rescan", json("POST", {}));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/repository/rescan",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-CIE-CSRF": "csrf-fixture" }),
      }),
    ),
  );
  fetcher.mockImplementationOnce(
    async () =>
      new Response(JSON.stringify({ error: { code: "AUTH_REQUIRED" } }), {
        status: 401,
      }),
  );
  await expect(request("/api/v1/repository")).rejects.toThrow();
  expect(await screen.findByLabelText("Pairing secret")).toBeTruthy();
});

it("does not restore a revoked session from a late session response", async () => {
  let resolve!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    ),
  );
  render(
    <AuthGate>
      <p>Privileged workspace</p>
    </AuthGate>,
  );
  window.dispatchEvent(new Event("cie-auth-required"));
  resolve(new Response(JSON.stringify({ csrf: "stale" }), { status: 200 }));
  expect(await screen.findByLabelText("Pairing secret")).toBeTruthy();
  expect(screen.queryByText("Privileged workspace")).toBeNull();
});

it("keeps the current session if logout fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/logout")
        ? new Response(JSON.stringify({ error: { code: "CSRF_DENIED" } }), {
            status: 403,
          })
        : new Response(JSON.stringify({ csrf: "current" }), { status: 200 }),
    ),
  );
  render(
    <AuthGate>
      <p>Privileged workspace</p>
    </AuthGate>,
  );
  await screen.findByText("Privileged workspace");
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Log out" }));
  expect(await screen.findByText(/Log out failed/i)).toBeTruthy();
  expect(screen.getByText("Privileged workspace")).toBeTruthy();
});
