import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDurable } from "../src/core/durable.js";
import type { Slot, SubscribeEvent } from "../src/core/slot.js";

type Counter = { count: number };

const COUNTER_OPTIONS = { initial: { count: 0 } };

function recordEvents(slot: Slot<Counter>): SubscribeEvent[] {
  const events: SubscribeEvent[] = [];
  slot.subscribe((_, event) => events.push(event));
  return events;
}

describe("commit source across tabs", () => {
  let committingSlot: Slot<Counter>;
  let committingEvents: SubscribeEvent[];
  let observingEvents: SubscribeEvent[];
  let closeObservingTab: () => void;

  beforeEach(async () => {
    const namespace = crypto.randomUUID();
    committingSlot = await createDurable({ namespace }).open("counter", COUNTER_OPTIONS);
    committingEvents = recordEvents(committingSlot);

    // A second copy of the modules has its own registry and channel, like another tab.
    vi.resetModules();
    const observingTab = await import("../src/core/durable.js");
    const observingChannel = await import("../src/coordination/broadcast.js");
    closeObservingTab = observingChannel.__resetForTests;
    const observingSlot = await observingTab
      .createDurable({ namespace })
      .open("counter", COUNTER_OPTIONS);
    observingEvents = recordEvents(observingSlot);
  });

  afterEach(() => closeObservingTab());

  it("reports another tab's update as external", async () => {
    await committingSlot.update(({ count }) => ({ count: count + 1 }));
    await vi.waitFor(() =>
      expect(observingEvents).toEqual([{ revision: 2, source: "external" }]),
    );
  });

  it("reports another tab's reset as external", async () => {
    await committingSlot.reset();
    await vi.waitFor(() =>
      expect(observingEvents).toEqual([{ revision: 2, source: "external" }]),
    );
  });

  it("keeps the committing tab's own sources", async () => {
    await committingSlot.update(({ count }) => ({ count: count + 1 }));
    await committingSlot.reset();
    await vi.waitFor(() => expect(observingEvents.at(-1)?.revision).toBe(3));
    expect(committingEvents).toEqual([
      { revision: 2, source: "local" },
      { revision: 3, source: "reset" },
    ]);
  });
});
