/** Base for domain errors mapped to transport responses by the application. */
export abstract class DomainError extends Error {
  abstract readonly _tag: string;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}
