const MAX_DEPTH = 64;

function tokenize(input) {
  const tokens = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (
      ch === "+" ||
      ch === "-" ||
      ch === "*" ||
      ch === "/" ||
      ch === "(" ||
      ch === ")"
    ) {
      tokens.push({ type: ch, value: ch });
      i++;
      continue;
    }

    if ((ch >= "0" && ch <= "9") || ch === ".") {
      let start = i;
      let hasDigit = false;
      let hasDot = false;

      while (i < input.length) {
        const c = input[i];
        if (c >= "0" && c <= "9") {
          hasDigit = true;
          i++;
        } else if (c === "." && !hasDot) {
          hasDot = true;
          i++;
        } else {
          break;
        }
      }

      if (!hasDigit) {
        throw new Error(`Invalid number at position ${start}`);
      }

      const raw = input.slice(start, i);
      tokens.push({ type: "number", value: Number(raw) });
      continue;
    }

    throw new Error(`Unexpected character "${ch}" at position ${i}`);
  }

  return tokens;
}

/**
 * Safely evaluate a basic arithmetic expression supporting +, -, *, /,
 * unary +/-, parentheses, and decimal numbers.
 *
 * @param {string} expression
 * @returns {number}
 */
export function evaluateMath(expression) {
  if (typeof expression !== "string") {
    throw new Error("Expression must be a string");
  }

  const tokens = tokenize(expression);
  if (tokens.length === 0) {
    throw new Error("Empty expression");
  }

  let pos = 0;

  function peek() {
    return tokens[pos];
  }

  function consume(expectedType) {
    const token = tokens[pos];
    if (!token || (expectedType && token.type !== expectedType)) {
      throw new Error(`Expected ${expectedType || "token"}`);
    }
    pos++;
    return token;
  }

  function parseExpr(depth) {
    let left = parseTerm(depth);

    while (peek() && (peek().type === "+" || peek().type === "-")) {
      const op = consume().type;
      const right = parseTerm(depth);
      left = op === "+" ? left + right : left - right;
    }

    return left;
  }

  function parseTerm(depth) {
    let left = parseUnary(depth);

    while (peek() && (peek().type === "*" || peek().type === "/")) {
      const op = consume().type;
      const right = parseUnary(depth);
      left = op === "*" ? left * right : left / right;
    }

    return left;
  }

  function parseUnary(depth) {
    if (depth > MAX_DEPTH) {
      throw new Error("Expression nesting too deep");
    }

    if (peek() && (peek().type === "+" || peek().type === "-")) {
      const op = consume().type;
      const value = parseUnary(depth + 1);
      return op === "-" ? -value : value;
    }

    return parsePrimary(depth);
  }

  function parsePrimary(depth) {
    if (depth > MAX_DEPTH) {
      throw new Error("Expression nesting too deep");
    }

    const token = peek();
    if (!token) {
      throw new Error("Unexpected end of expression");
    }

    if (token.type === "number") {
      consume("number");
      return token.value;
    }

    if (token.type === "(") {
      consume("(");
      const value = parseExpr(depth + 1);
      consume(")");
      return value;
    }

    throw new Error(`Unexpected token "${token.value}"`);
  }

  const result = parseExpr(0);
  if (pos !== tokens.length) {
    throw new Error(`Unexpected trailing token "${tokens[pos].value}"`);
  }

  return result;
}
