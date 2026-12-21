import { createContext } from 'react'

export interface MobileReview {
  reading?: boolean
  itemId?: string
  onSelect: (id: string | undefined) => void
  onClose: () => void
}

export const MobileReviewContext = createContext<(MobileReview & { visible: boolean }) | undefined>(undefined)
