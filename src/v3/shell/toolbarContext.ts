import { createContext } from 'react'

/* The toolbar belongs to the shell; a page puts things into it through two slots (toolbarSlots.tsx).
   `lead` sits after the tabs or the back control (a page's own filter, a date);
   `actions` sits at the right, before the player (the page's one main action and its neighbours). */
export interface ToolbarNodes { lead: HTMLElement | null; actions: HTMLElement | null }
export const ToolbarContext = createContext<ToolbarNodes>({ lead: null, actions: null })
