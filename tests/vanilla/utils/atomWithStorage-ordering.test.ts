import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'jotai/vanilla'
import { RESET, atomWithStorage } from 'jotai/vanilla/utils'
import type {
  AsyncStorage,
  SyncStorage,
} from '../../../src/vanilla/utils/atomWithStorage.js'
import { sleep } from '../../test-utils.js'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

const flushMicrotasks = () => vi.advanceTimersByTimeAsync(0)

describe('atomWithStorage write ordering', () => {
  it('queues two consecutive writes in call order so a slow earlier write cannot overwrite the newer value', async () => {
    const stored: Record<string, number> = {}
    const storage: AsyncStorage<number> = {
      getItem: async (key, initialValue) =>
        key in stored ? (stored[key] as number) : initialValue,
      setItem: async (key, newValue) => {
        // The first write is slower than the second, so without ordering the
        // older value would land last and win.
        await sleep(newValue === 1 ? 100 : 10)
        stored[key] = newValue
      },
      removeItem: async (key) => {
        await sleep(10)
        delete stored[key]
      },
    }

    const store = createStore()
    const todosAtom = atomWithStorage<number>('todos', 0, storage)

    store.set(todosAtom, 1)
    store.set(todosAtom, 2)

    await vi.advanceTimersByTimeAsync(200)

    expect(stored.todos).toBe(2)
    // Re-entering the panel reads the persisted cache back.
    await expect(storage.getItem('todos', 0)).resolves.toBe(2)
  })

  it('puts RESET (removeItem) in the same queue so edit-then-clear stays cleared', async () => {
    const stored: Record<string, number> = {}
    const storage: AsyncStorage<number> = {
      getItem: async (key, initialValue) =>
        key in stored ? (stored[key] as number) : initialValue,
      setItem: async (key, newValue) => {
        await sleep(100)
        stored[key] = newValue
      },
      removeItem: async (key) => {
        await sleep(10)
        delete stored[key]
      },
    }

    const store = createStore()
    const todosAtom = atomWithStorage<number>('todos', 0, storage)

    store.set(todosAtom, 1)
    store.set(todosAtom, RESET)

    await vi.advanceTimersByTimeAsync(200)

    expect('todos' in stored).toBe(false)
    await expect(storage.getItem('todos', 0)).resolves.toBe(0)
  })

  it('keeps queues per key so a slow key never blocks a different key', async () => {
    const stored: Record<string, number> = {}
    const storage: AsyncStorage<number> = {
      getItem: async (key, initialValue) =>
        key in stored ? (stored[key] as number) : initialValue,
      setItem: async (key, newValue) => {
        await sleep(key === 'slow-key' ? 100 : 10)
        stored[key] = newValue
      },
      removeItem: async (key) => {
        await sleep(10)
        delete stored[key]
      },
    }

    const store = createStore()
    const slowAtom = atomWithStorage<number>('slow-key', 0, storage)
    const fastAtom = atomWithStorage<number>('fast-key', 0, storage)

    store.set(slowAtom, 1)
    store.set(fastAtom, 2)

    await vi.advanceTimersByTimeAsync(15)
    expect(stored['fast-key']).toBe(2)
    expect(stored['slow-key']).toBeUndefined()

    await vi.advanceTimersByTimeAsync(200)
    expect(stored['fast-key']).toBe(2)
    expect(stored['slow-key']).toBe(1)
  })

  it('keeps synchronous storage writes synchronous with their return value', () => {
    const stored: Record<string, number> = {}
    const calls: string[] = []
    const storage: SyncStorage<number> = {
      getItem: (key, initialValue) =>
        key in stored ? (stored[key] as number) : initialValue,
      setItem: (key, newValue) => {
        calls.push(`set:${newValue}`)
        stored[key] = newValue
      },
      removeItem: (key) => {
        calls.push('remove')
        delete stored[key]
      },
    }

    const store = createStore()
    const todosAtom = atomWithStorage('sync-todos', 0, storage)

    expect(store.set(todosAtom, 1)).toBeUndefined()
    expect(store.set(todosAtom, 2)).toBeUndefined()
    expect(stored['sync-todos']).toBe(2)
    expect(calls).toEqual(['set:1', 'set:2'])

    expect(store.set(todosAtom, RESET)).toBeUndefined()
    expect('sync-todos' in stored).toBe(false)
    expect(calls).toEqual(['set:1', 'set:2', 'remove'])
  })

  it('starts each storage operation only after the previous one settles, in call order', async () => {
    const resolvers: Array<() => void> = []
    const started: number[] = []
    const storage: AsyncStorage<number> = {
      getItem: async (_key, initialValue) => initialValue,
      setItem: (_key, newValue) =>
        new Promise<void>((resolve) => {
          started.push(newValue)
          resolvers.push(resolve)
        }),
      removeItem: () =>
        new Promise<void>((resolve) => {
          started.push(-1)
          resolvers.push(resolve)
        }),
    }

    const store = createStore()
    const todosAtom = atomWithStorage<number>('queue-order', 0, storage)

    store.set(todosAtom, 1)
    store.set(todosAtom, 2)
    expect(started).toEqual([1])

    resolvers[0]?.()
    await flushMicrotasks()
    expect(started).toEqual([1, 2])

    resolvers[1]?.()
    await flushMicrotasks()

    store.set(todosAtom, RESET)
    expect(started).toEqual([1, 2, -1])

    resolvers[2]?.()
    await flushMicrotasks()
  })
})
