import { focusManager } from '@tanstack/react-query'
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'

const minimumRatio = 0.01
const targets = new Map<Element, (visible: boolean) => void>()
let observer: IntersectionObserver | undefined

// Share the viewport observer across rows. The browser also clips the
// intersection to the horizontal gallery and the admin dialog's scroll area.
export function useVisiblePreview(
  container: RefObject<HTMLDivElement | null>,
  enabled: boolean
): boolean {
  const pageVisible = useSyncExternalStore(focusManager.subscribe, () =>
    focusManager.isFocused()
  )
  const active = enabled && pageVisible
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const element = container.current
    if (!element || !active) return
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          targets.get(entry.target)?.(
            entry.isIntersecting && entry.intersectionRatio >= minimumRatio
          )
        }
      },
      { threshold: minimumRatio }
    )
    // Don't start scripts for cards passing through during a fast scroll.
    // Leaving the viewport always tears down the iframe immediately.
    let timer: number | undefined
    targets.set(element, (inView) => {
      window.clearTimeout(timer)
      if (inView) timer = window.setTimeout(() => setVisible(true), 100)
      else setVisible(false)
    })
    observer.observe(element)
    return () => {
      window.clearTimeout(timer)
      targets.delete(element)
      observer?.unobserve(element)
      setVisible(false)
    }
  }, [active, container])

  return active && visible
}
