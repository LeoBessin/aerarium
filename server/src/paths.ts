import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

/**
 * The folder holding package.json. Found by walking up from this file, so it's
 * the same whether the server runs from source (server/src/) or compiled
 * (dist-server/server/src/): paths relative to this file alone would point
 * inside dist-server once compiled.
 */
function findProjectRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (;;) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return process.cwd()
    dir = parent
  }
}

export const PROJECT_ROOT = findProjectRoot()

/** The data file. AERARIUM_DATA_FILE points elsewhere, e.g. a test copy. */
export const DATA_FILE = path.resolve(PROJECT_ROOT, process.env.AERARIUM_DATA_FILE ?? 'data/aerarium.json')

/** Automatic copies of the data file, next to it. */
export const BACKUP_DIR = path.join(path.dirname(DATA_FILE), 'backups')

/** The built frontend. */
export const STATIC_DIR = path.join(PROJECT_ROOT, 'dist')
