import type { Delegate, Identity, IRequest, IRequestContext, IStrategy } from '@xeno-js/shared'
import { AppError, REQUEST_TYPE, Result } from '@xeno-js/shared'
import { describe, expect, it, type Mock, vi } from 'vitest'

import { IdentityEnrichmentPipeline } from '../identity-enrichment.pipeline'

const request: IRequest<string> = { intent: 'create-user', type: REQUEST_TYPE.COMMAND }
const identity = { id: 'user-1' } as Identity

function makeContext(currentIdentity: Identity | undefined): {
  context: IRequestContext<never>
  getIdentity: Mock<IRequestContext<never>['getIdentity']>
} {
  const getIdentity = vi
    .fn<IRequestContext<never>['getIdentity']>()
    .mockReturnValue(currentIdentity)
  return {
    context: { getIdentity } as unknown as IRequestContext<never>,
    getIdentity,
  }
}

function makeStrategy(result: Awaited<ReturnType<IStrategy<Identity>['execute']>> = Result.ok()): {
  strategy: IStrategy<Identity>
  execute: Mock<IStrategy<Identity>['execute']>
} {
  const execute = vi.fn<IStrategy<Identity>['execute']>().mockResolvedValue(result)
  return {
    strategy: { execute },
    execute,
  }
}

describe('IdentityEnrichmentPipeline', () => {
  it('enriches the current identity before invoking next', async () => {
    const { context, getIdentity } = makeContext(identity)
    const { strategy, execute } = makeStrategy()
    const pipeline = new IdentityEnrichmentPipeline(context, strategy)
    const next: Delegate<string> = vi.fn().mockResolvedValue(Result.ok('done'))

    const result = await pipeline.handle(request, next)

    expect(getIdentity).toHaveBeenCalledOnce()
    expect(execute).toHaveBeenCalledWith(identity)
    expect(execute.mock.invocationCallOrder[0]).toBeLessThan(
      (next as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0],
    )
    expect(next).toHaveBeenCalledOnce()
    expect(result.isOk()).toBe(true)
  })

  it('uses an empty identity when the request context has none', async () => {
    const { context } = makeContext(undefined)
    const { strategy, execute } = makeStrategy()
    const pipeline = new IdentityEnrichmentPipeline(context, strategy)
    const next: Delegate<string> = vi.fn().mockResolvedValue(Result.ok('done'))

    await pipeline.handle(request, next)

    expect(execute).toHaveBeenCalledWith({})
    expect(next).toHaveBeenCalledOnce()
  })

  it('returns the strategy error without invoking next', async () => {
    const error = AppError.create({
      message: 'identity enrichment failed',
      code: 'IDENTITY_ENRICHMENT_FAILED',
      status: 500,
      name: 'IdentityEnrichmentError',
      cause: undefined,
    })
    const { context } = makeContext(identity)
    const { strategy } = makeStrategy(Result.fail(error))
    const pipeline = new IdentityEnrichmentPipeline(context, strategy)
    const next: Delegate<string> = vi.fn()

    const result = await pipeline.handle(request, next)

    expect(result.isOk()).toBe(false)
    expect(result.getErrorOrThrow()).toBe(error)
    expect(next).not.toHaveBeenCalled()
  })

  it('keeps the enriched empty identity available through next', async () => {
    const emptyIdentity: Identity = {}
    const enrichedIdentity = { userId: 'user-1', email: 'user@example.com' }
    const { context, getIdentity } = makeContext(emptyIdentity)
    const execute = vi.fn<IStrategy<Identity>['execute']>(async (currentIdentity) => {
      expect(currentIdentity).toEqual({})
      Object.assign(currentIdentity, enrichedIdentity)
      return Result.ok<void>()
    })
    const strategy: IStrategy<Identity> = { execute }
    const pipeline = new IdentityEnrichmentPipeline(context, strategy)
    const nextResult = Result.ok('done')
    const next: Delegate<string> = vi.fn(() => {
      expect(getIdentity()).toBe(emptyIdentity)
      expect(getIdentity()).toEqual(enrichedIdentity)
      return Promise.resolve(nextResult)
    })

    const result = await pipeline.handle(request, next)

    expect(execute).toHaveBeenCalledWith(emptyIdentity)
    expect(next).toHaveBeenCalledOnce()
    expect(getIdentity()).toEqual(enrichedIdentity)
    expect(result).toBe(nextResult)
  })
})
