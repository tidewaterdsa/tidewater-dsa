import { describe, expect, it, vi } from "vitest"
import { BudgetExhausted, createBudget } from "@/lib/budget"
import { countQueries } from "@/lib/db"
import { createTestDb } from "./support/test-db"

describe("createBudget", () => {
  it("refuses requests past the limit", () => {
    const budget = createBudget(2)
    budget.take()
    budget.take()
    expect(() => budget.take()).toThrow(BudgetExhausted)
  })

  it("says whether a step fits before it starts", () => {
    const budget = createBudget(5)
    budget.take()
    budget.take()
    expect(budget.hasRoom(3)).toBe(true)
    expect(budget.hasRoom(4)).toBe(false)
  })

  it("starts nothing new past the time limit, but lets a run finish up", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const budget = createBudget(5, 1_000)

    vi.advanceTimersByTime(1_000)
    expect(budget.hasRoom(1)).toBe(false)
    expect(budget.canWait(0)).toBe(false)
    expect(() => budget.take()).not.toThrow()

    vi.advanceTimersByTime(7_000)
    expect(() => budget.take()).toThrow("Out of time")
    vi.useRealTimers()
  })
})

describe("countQueries", () => {
  it("counts each query against the budget, since Cloudflare counts them too", async () => {
    const budget = createBudget(10)
    const db = countQueries(createTestDb(), budget)

    await db.prepare("SELECT 1").first()
    await db.prepare("SELECT ?").bind(1).all()
    await db
      .prepare("INSERT INTO bot_state (key, value) VALUES (?, ?)")
      .bind("k", "v")
      .run()

    expect(budget.used).toBe(3)
  })
})
