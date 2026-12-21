import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const FLAT = readFileSync(join(import.meta.dirname, '..', '..', 'llms-full.txt'), 'utf8')

/**
 * `llms-full.txt` is served from the site root, where a path into the repository leads nowhere:
 * 60 links answered 404 there on 2026-12-21. `pnpm llms:check` ties the file to its generator.
 */
describe('llms-full.txt', () => {
  it('names every link target by a full address', () => {
    const targets = [...FLAT.matchAll(/(?:\]\(|\b(?:src|href)=")([^)\s"]+)/g)].flatMap(
      match => match[1] ?? [],
    )

    expect(targets.length).toBeGreaterThan(0)
    expect(targets.filter(target => !/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target))).toEqual([])
  })
})
