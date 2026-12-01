import { mkdirSync, readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function openDatabase(filename) {
  const databasePath = resolve(filename)
  mkdirSync(dirname(databasePath), { recursive: true })
  const sqlite = new DatabaseSync(databasePath)
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  sqlite.exec(readFileSync(new URL('./drizzle/0000_space.sql', import.meta.url), 'utf8'))

  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql)
      const bind = (...values) => ({
        first: () => statement.get(...values) ?? null,
        all: () => ({ results: statement.all(...values) }),
        run: () => ({ meta: statement.run(...values) }),
      })
      return { bind, ...bind() }
    },
    batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        const result = statements.map(statement => statement.run())
        sqlite.exec('COMMIT')
        return result
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  return { db, close: () => sqlite.close() }
}
