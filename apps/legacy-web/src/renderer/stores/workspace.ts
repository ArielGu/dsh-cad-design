import { create } from 'zustand'
import type { Snapshot } from '@dsh/shared/types/workspace'
export const useWorkspace = create<{
  snapshot?: Snapshot
  offline: boolean
  receive: (s?: Snapshot) => void
  lost: () => void
}>((set) => ({
  offline: false,
  receive: (snapshot) => set({ snapshot, offline: false }),
  lost: () => set({ offline: true }),
}))
