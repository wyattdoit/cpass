import { createContext, useContext } from 'react'

export interface AppConfig {
  supabaseUrl?: string
  supabasePublishableKey?: string
  isSupabaseConfigured: boolean
}

export const AppConfigContext = createContext<AppConfig | null>(null)

export function useAppConfig(): AppConfig {
  const config = useContext(AppConfigContext)

  if (!config) {
    throw new Error('useAppConfig 必须在 AppProviders 内使用')
  }

  return config
}

export function readAppConfig(): AppConfig {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
  const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

  return {
    ...(supabaseUrl ? { supabaseUrl } : {}),
    ...(supabasePublishableKey ? { supabasePublishableKey } : {}),
    isSupabaseConfigured: Boolean(supabaseUrl && supabasePublishableKey),
  }
}
