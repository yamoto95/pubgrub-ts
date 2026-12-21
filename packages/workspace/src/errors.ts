/**
 * The input cannot be used as given: a command argument (such as the `plan` target) or the
 * workspace layout (a missing directory, a `pnpm-workspace.yaml` pattern that is not
 * supported). The CLI reports it as a usage error (exit 2).
 */
export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}
