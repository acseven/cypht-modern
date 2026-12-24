import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type { Client } from "./api";
import { usePreviews } from "./usePreviews";
import type { ListMessage } from "./types";

afterEach(cleanup);

const msg = (id: string, account = "a", folder = "49"): ListMessage => ({
  id, account, folder, uid: id, from: { name: "Maya", email: "maya@lab.test" }, to: [], subject: "S",
  date: new Date().toISOString(), preview: null, size: 1, unread: false, flagged: false, answered: false,
  draft: false, has_attachment: false, important: false, message_id: "", in_reply_to: "",
});

function useHarness(client: Client) {
  return renderHook(() => {
    const [messages, setMessages] = useState<ListMessage[] | null>(null);
    usePreviews({ client, messages, setMessages, enabled: true });
    return { messages, setMessages };
  }).result;
}

describe("usePreviews", () => {
  it("asks once per account+folder group, patches the rows, and a refresh with nulls again asks nothing", async () => {
    const previews = vi.fn(async (_a: string, _f: string, uids: string[]) => (uids[0] === "1" ? { "1": "First", "2": "Second" } : {}));
    const result = useHarness({ previews } as unknown as Client);
    act(() => result.current.setMessages([msg("1"), msg("2"), msg("3", "b", "4f")]));
    await waitFor(() => expect(previews).toHaveBeenCalledTimes(2));   // accounts run in parallel, one group each
    expect(previews).toHaveBeenCalledWith("a", "49", ["1", "2"]);
    expect(previews).toHaveBeenCalledWith("b", "4f", ["3"]);
    await waitFor(() => expect(result.current.messages?.find((m) => m.id === "1")?.preview).toBe("First"));
    expect(result.current.messages?.find((m) => m.id === "3")?.preview).toBe("");   // missing uid = none
    // A background refresh brings the same messages with null previews again: the cache answers, no requests.
    act(() => result.current.setMessages([msg("1"), msg("2"), msg("3", "b", "4f")]));
    await waitFor(() => expect(result.current.messages?.find((m) => m.id === "2")?.preview).toBe("Second"));
    expect(previews).toHaveBeenCalledTimes(2);
  });

  it("a failed request stays silent, is not retried in this view, and is retried after the view changes", async () => {
    const previews = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ "1": "Back" });
    const result = useHarness({ previews } as unknown as Client);
    act(() => result.current.setMessages([msg("1")]));
    await waitFor(() => expect(previews).toHaveBeenCalledTimes(1));
    act(() => result.current.setMessages([msg("1")]));   // refresh: the row is null again but stays unasked
    await new Promise((r) => setTimeout(r, 20));
    expect(previews).toHaveBeenCalledTimes(1);
    expect(result.current.messages?.[0]?.preview).toBeNull();
    act(() => result.current.setMessages(null));         // a view change reloads from scratch
    act(() => result.current.setMessages([msg("1")]));
    await waitFor(() => expect(result.current.messages?.[0]?.preview).toBe("Back"));
    expect(previews).toHaveBeenCalledTimes(2);
  });

  it("asks at most 50 uids per request", async () => {
    const previews = vi.fn(async (_a: string, _f: string, uids: string[]) => Object.fromEntries(uids.map((u) => [u, `p${u}`])));
    const result = useHarness({ previews } as unknown as Client);
    act(() => result.current.setMessages(Array.from({ length: 60 }, (_, i) => msg(String(i + 1)))));
    await waitFor(() => expect(previews).toHaveBeenCalledTimes(2));
    expect(previews.mock.calls[0]![2]).toHaveLength(50);
    expect(previews.mock.calls[1]![2]).toHaveLength(10);
    await waitFor(() => expect(result.current.messages?.find((m) => m.id === "60")?.preview).toBe("p60"));
  });
});
