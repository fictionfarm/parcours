import { createContext } from 'react'

/** Opens 设置 over the current page. Outside the shell (a page rendered alone) there is none. */
export const OpenSettingsContext = createContext<(() => void) | undefined>(undefined)
