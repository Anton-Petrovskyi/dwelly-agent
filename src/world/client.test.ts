import { describe, expect, it } from "vitest";
import { createWorldClient } from "./client";

describe("createWorldClient", () => {
  it("sends the bearer token and calls the injected fetch at the base url", async () => {
    const requests: Request[] = [];
    const fakeFetch = async (request: Request) => {
      requests.push(request);
      return Response.json({ contractors: [] });
    };
    const client = createWorldClient({
      baseUrl: "http://world.test",
      token: "secret",
      fetch: fakeFetch,
    });

    const { data } = await client.GET("/contractors");

    expect(data).toEqual({ contractors: [] });
    expect(requests[0]?.url).toBe("http://world.test/contractors");
    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer secret");
  });
});
