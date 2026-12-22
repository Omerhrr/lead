/** A failure whose message is safe and useful to show to the person or model that asked. */
export class AppError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}
export const notFound = (what: string) => new AppError(`${what} not found`, 404)
