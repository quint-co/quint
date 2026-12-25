import { afterEach, beforeEach, describe, it } from 'mocha'
import { assert } from 'chai'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getRustEvaluatorPath } from '../src/rust/binaryManager'

describe('fetching the Rust evaluator release from GitHub', () => {
  const originalFetch = globalThis.fetch
  let tempHome: string
  let savedEnv: Record<string, string | undefined>

  beforeEach(() => {
    tempHome = mkdtempSync(join(tmpdir(), 'quint-binmgr-'))
    savedEnv = {
      QUINT_HOME: process.env.QUINT_HOME,
      GITHUB_TOKEN: process.env.GITHUB_TOKEN,
      GH_TOKEN: process.env.GH_TOKEN,
    }
    process.env.QUINT_HOME = tempHome
    delete process.env.GITHUB_TOKEN
    delete process.env.GH_TOKEN
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
    rmSync(tempHome, { recursive: true, force: true })
  })

  // Answers the release lookup with an empty asset list so the run stops right after
  // the lookup instead of downloading and unpacking an archive.
  function stubEmptyReleaseLookup(): { url: string; headers: Record<string, string> }[] {
    const calls: { url: string; headers: Record<string, string> }[] = []
    globalThis.fetch = (async (input: any, init?: any) => {
      calls.push({ url: String(input), headers: { ...((init?.headers ?? {}) as Record<string, string>) } })
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ tag_name: 'evaluator/v0.0.0-test', assets: [] }),
        text: async () => '{"tag_name":"evaluator/v0.0.0-test","assets":[]}',
      }
    }) as unknown as typeof fetch
    return calls
  }

  function stubHttpError(status: number, statusText: string, message: string) {
    globalThis.fetch = (async () => {
      const body = JSON.stringify({ message })
      return {
        ok: false,
        status,
        statusText,
        headers: { get: () => null },
        json: async () => JSON.parse(body),
        text: async () => body,
      }
    }) as unknown as typeof fetch
  }

  async function expectLookupFails(version: string): Promise<string> {
    try {
      await getRustEvaluatorPath(version)
    } catch (err: any) {
      return String(err?.message ?? err)
    }
    throw new Error('Expected getRustEvaluatorPath to reject')
  }

  it('sends GITHUB_TOKEN as a Bearer token on GitHub API requests', async () => {
    process.env.GITHUB_TOKEN = 'github-token-123'
    const calls = stubEmptyReleaseLookup()

    const message = await expectLookupFails('v0.0.0-test')

    assert.include(message, 'Asset')
    assert.lengthOf(calls, 1)
    assert.include(calls[0].url, 'https://api.github.com/')
    assert.equal(calls[0].headers['Authorization'], 'Bearer github-token-123')
  })

  it('falls back to GH_TOKEN when GITHUB_TOKEN is not set', async () => {
    process.env.GH_TOKEN = 'gh-token-456'
    const calls = stubEmptyReleaseLookup()

    await expectLookupFails('v0.0.0-test')

    assert.lengthOf(calls, 1)
    assert.equal(calls[0].headers['Authorization'], 'Bearer gh-token-456')
  })

  it('sends no Authorization header when no token is set', async () => {
    const calls = stubEmptyReleaseLookup()

    await expectLookupFails('v0.0.0-test')

    assert.lengthOf(calls, 1)
    assert.notProperty(calls[0].headers, 'Authorization')
  })

  it('reports a 403 rate limit error instead of saying the release was not found', async () => {
    process.env.GITHUB_TOKEN = 'github-token-123'
    stubHttpError(403, 'Forbidden', 'API rate limit exceeded for 203.0.113.1')

    const message = await expectLookupFails('v0.0.0-test')

    assert.include(message, '403')
    assert.include(message, 'API rate limit exceeded')
    assert.notInclude(message.toLowerCase(), 'not found')
  })

  it('keeps the local build instructions for a 404 release', async () => {
    stubHttpError(404, 'Not Found', 'Not Found')

    const message = await expectLookupFails('v0.0.0-unreleased-test')

    assert.include(message, 'v0.0.0-unreleased-test')
    assert.include(message, 'is not released yet')
    assert.include(message, 'cargo build --release')
  })
})
