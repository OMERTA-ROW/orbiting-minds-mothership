import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/rio-github.functions", () => ({ readRioGithubRepos: read }));

import { RioGithubCard } from "./RioGithubCard";

afterEach(cleanup);

it("shows a real not-connected state and server secret instructions", async () => {
  read.mockResolvedValue({ state: "not_connected" });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RioGithubCard />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Not connected")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  expect(screen.getByText(/Add GITHUB_TOKEN to server secrets/)).toBeInTheDocument();
  expect(
    screen.getByText(/writes and post-merge monitoring are not connected/),
  ).toBeInTheDocument();
});
