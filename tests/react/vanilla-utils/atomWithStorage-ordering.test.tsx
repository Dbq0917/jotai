import { StrictMode, Suspense } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Provider, useAtom } from 'jotai/react'
import { createStore } from 'jotai/vanilla'
import { atomWithStorage } from 'jotai/vanilla/utils'
import type { AsyncStorage } from '../../../src/vanilla/utils/atomWithStorage.js'
import { sleep } from '../../test-utils.js'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('atomWithStorage write ordering in React', () => {
  it('double-click keeps the newest value after leaving and re-entering', async () => {
    const stored: Record<string, number> = { todos: 0 }
    const storage: AsyncStorage<number> = {
      getItem: async (key, initialValue) => {
        await sleep(10)
        return key in stored ? (stored[key] as number) : initialValue
      },
      setItem: async (key, newValue) => {
        // The first click's write is slower than the second click's write.
        await sleep(newValue === 1 ? 100 : 10)
        stored[key] = newValue
      },
      removeItem: async (key) => {
        await sleep(10)
        delete stored[key]
      },
    }

    const todosAtom = atomWithStorage<number>('todos', 0, storage)

    const Panel = () => {
      const [todos, setTodos] = useAtom(todosAtom)
      return (
        <>
          <div>todos: {todos}</div>
          <button onClick={() => setTodos(1)}>first</button>
          <button onClick={() => setTodos(2)}>second</button>
        </>
      )
    }

    const firstStore = createStore()
    const view = render(
      <Provider store={firstStore}>
        <StrictMode>
          <Suspense fallback="loading">
            <Panel />
          </Suspense>
        </StrictMode>
      </Provider>,
    )
    await act(() => vi.advanceTimersByTimeAsync(20))
    expect(screen.getByText('todos: 0')).toBeInTheDocument()

    await act(() => fireEvent.click(screen.getByText('first')))
    await act(() => fireEvent.click(screen.getByText('second')))
    // The screen already shows the second value immediately.
    expect(screen.getByText('todos: 2')).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(200))
    // The slow first write must not land after the fast second write.
    expect(stored.todos).toBe(2)

    view.unmount()

    // Re-enter the panel with a fresh store, reading the same local cache.
    const reopenedStore = createStore()
    const ReopenedPanel = () => {
      const [todos] = useAtom(todosAtom)
      return <div>todos: {todos}</div>
    }
    render(
      <Provider store={reopenedStore}>
        <StrictMode>
          <Suspense fallback="loading">
            <ReopenedPanel />
          </Suspense>
        </StrictMode>
      </Provider>,
    )
    await act(() => vi.advanceTimersByTimeAsync(20))
    expect(screen.getByText('todos: 2')).toBeInTheDocument()
  })
})
