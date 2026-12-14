import { evaluateMath } from "./evaluateMath.js";

describe("evaluateMath", () => {
  it("parses plain integers, decimals, and whitespace", () => {
    expect(evaluateMath("42")).toBe(42);
    expect(evaluateMath("  12.50  ")).toBe(12.5);
    expect(evaluateMath(".75")).toBe(0.75);
    expect(evaluateMath("10.")).toBe(10);
    expect(evaluateMath("0")).toBe(0);
  });

  it("evaluates arithmetic with standard operator precedence", () => {
    expect(evaluateMath("10 + 5.25")).toBe(15.25);
    expect(evaluateMath("100 - 23.45")).toBeCloseTo(76.55);
    expect(evaluateMath("10 + 2 * 3")).toBe(16);
    expect(evaluateMath("(10 + 2) * 3")).toBe(36);
    expect(evaluateMath("100 / 4 - 5")).toBe(20);
    expect(evaluateMath("((10 + 5) * 2) / 3")).toBe(10);
  });

  it("supports unary plus and minus", () => {
    expect(evaluateMath("-5")).toBe(-5);
    expect(evaluateMath("+5")).toBe(5);
    expect(evaluateMath("-(10 + 5)")).toBe(-15);
    expect(evaluateMath("10 * -2")).toBe(-20);
    expect(evaluateMath("--5")).toBe(5);
  });

  it("returns Infinity on division by zero so callers can check isFinite", () => {
    expect(evaluateMath("1 / 0")).toBe(Infinity);
  });

  it("rejects empty, malformed, or non-arithmetic expressions", () => {
    expect(() => evaluateMath("")).toThrow();
    expect(() => evaluateMath("   ")).toThrow();
    expect(() => evaluateMath(".")).toThrow();
    expect(() => evaluateMath("1.2.3")).toThrow();
    expect(() => evaluateMath("10 +")).toThrow();
    expect(() => evaluateMath("(1 + 2")).toThrow();
    expect(() => evaluateMath("1 + 2)")).toThrow();
    expect(() => evaluateMath("()")).toThrow();
    expect(() => evaluateMath("1 2")).toThrow();
    expect(() => evaluateMath("constructor")).toThrow();
    expect(() => evaluateMath("alert(1)")).toThrow();
    expect(() =>
      evaluateMath("(".repeat(100) + "1" + ")".repeat(100)),
    ).toThrow();
  });
});
