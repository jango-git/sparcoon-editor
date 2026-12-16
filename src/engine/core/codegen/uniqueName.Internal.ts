import type { FXConstantStorage } from "./constantStorage.Internal";

/**
 * One GLSL program's generated names: `_` and a counter in base 36 (`_0`, `_1a`), so every name
 * it hands out is distinct within the program. GLSL ships as strings no end-project minifier
 * shortens, so a name carries no hint. The leading `_` keeps it apart from GLSL keywords and
 * built-ins, three's chunk locals and macros and every prefixed interface name (`u_param_*`,
 * `p_fx_*`, `in_*`/`out_*`); a base-36 tail never holds the reserved `__`.
 */
export class FXGLSLNames {
  private counter = 0;

  constructor(private readonly prefix: "_" | "_U" = "_") {}

  public next(): string {
    const name = `${this.prefix}${this.counter.toString(36)}`;
    this.counter += 1;
    return name;
  }
}

/** A generated name of a program's own code, a uniform counted apart (`_U0`) aside. */
const GENERATED_NAME = /\b_[0-9a-z]+\b/g;

/**
 * A program's generated names counted anew in the order its code first uses them, so that two
 * programs of the same code have the same text, whatever else their graphs held. The result renames
 * any of the program's code, in the order it is given.
 */
export function canonicalNames(): (code: string) => string {
  const names = new FXGLSLNames();
  const renamed = new Map<string, string>();
  return (code) =>
    code.replace(GENERATED_NAME, (name) => {
      let canonical = renamed.get(name);
      if (canonical === undefined) {
        canonical = names.next();
        renamed.set(name, canonical);
      }
      return canonical;
    });
}

/** Where a program's generated names come from: one count for all, or one of their own for the
 *  uniforms, which the runtime and the module know by name and no renaming may touch. */
export interface FXProgramNames {
  readonly code: FXGLSLNames;
  readonly uniforms: FXGLSLNames;
}

export function programNames(constants: FXConstantStorage): FXProgramNames {
  const code = new FXGLSLNames();
  return { code, uniforms: constants === "uniforms" ? new FXGLSLNames("_U") : code };
}

/**
 * One JS kernel's generated names: `hint` sanitized into an identifier and `$<counter>`, so every
 * name it hands out is distinct across the kernel's phases (their bindings merge by name). The `$`
 * keeps a generated name apart from a buffer local (`s_`/`b_`). JS kernels ship as code, so the end
 * project's minifier shortens these and the hint stays for reading.
 */
export class FXJSNames {
  private counter = 0;

  public next(hint: string): string {
    const cleaned = hint.replace(/[^A-Za-z0-9_]/g, "_");
    const safe = /^[A-Za-z_]/.test(cleaned) ? cleaned : `_${cleaned}`;
    const name = `${safe}$${this.counter.toString()}`;
    this.counter += 1;
    return name;
  }
}
