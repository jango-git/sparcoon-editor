/** Where a line goes in the `main` of a runtime fragment shader. */

const MAIN = "void main() {";

/** The offset of the only `main` in `fragmentShader`, or `undefined` when there is no single one. */
export function mainStart(fragmentShader: string): number | undefined {
  const main = fragmentShader.indexOf(MAIN);
  return main < 0 || fragmentShader.lastIndexOf(MAIN) !== main ? undefined : main;
}

/** `fragmentShader` with `line` first in its `main`. */
export function atMainStart(fragmentShader: string, line: string): string | undefined {
  const main = mainStart(fragmentShader);
  if (main === undefined) {
    return undefined;
  }
  const body = main + MAIN.length;
  return `${fragmentShader.slice(0, body)}\n${line}${fragmentShader.slice(body)}`;
}

/** `fragmentShader` with `line` last in its `main`, after every discard. */
export function atMainEnd(fragmentShader: string, line: string): string | undefined {
  // `main` is the shader's last function, so its closing brace is the last one.
  const end = fragmentShader.trimEnd();
  return mainStart(fragmentShader) === undefined || !end.endsWith("}")
    ? undefined
    : `${end.slice(0, -1)}${line}\n}\n`;
}
