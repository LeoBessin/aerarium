import type { ErrorRequestHandler, Response } from 'express'
import type * as z from 'zod'
import { describeIssues } from '../../src/lib/schemas.js'
import { DataFileError } from './store.js'

/**
 * Parse a request body with a shared schema. On failure, answers 400 with what's
 * wrong and returns undefined, so a route reads:
 *   const input = parse(schema, req.body, res); if (!input) return
 */
export function parse<T extends z.ZodType>(schema: T, value: unknown, res: Response): z.output<T> | undefined {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  res.status(400).json({ error: `Invalid input: ${describeIssues(result.error)}` })
  return undefined
}

/** An error with the status and message to answer with; thrown where returning is awkward. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

/** Last middleware: every error becomes a JSON answer the client can show. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof DataFileError) {
    console.error(`${err.file}: ${err.message}`)
    res.status(503).json({ error: err.message })
    return
  }
  if (err instanceof HttpError) {
    if (err.status >= 500) console.error(err.message)
    res.status(err.status).json({ error: err.message })
    return
  }
  // Body parser errors: malformed JSON, body over the size limit
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500
  if (status === 500) console.error(err)
  res.status(status).json({ error: status === 500 ? 'Internal server error' : String(err.message ?? 'Bad request') })
}
