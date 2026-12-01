import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type BackendProvider = 'supabase' | 'firebase';

export interface RuntimeBackendConfig {
  provider: BackendProvider;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
}

let cachedConfigPromise: Promise<RuntimeBackendConfig> | null = null;
let cachedSupabaseClient: SupabaseClient | null = null;

export async function getRuntimeConfig(): Promise<RuntimeBackendConfig> {
  if (!cachedConfigPromise) {
    cachedConfigPromise = fetch('/api/config', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) {
          cachedConfigPromise = null;
          return { provider: 'firebase' as const };
        }
        return (await res.json()) as RuntimeBackendConfig;
      })
      .catch(() => {
        cachedConfigPromise = null;
        return { provider: 'firebase' as const };
      });
  }
  return cachedConfigPromise;
}

export async function getSupabaseBrowserClient(): Promise<SupabaseClient | null> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider !== 'supabase' || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    return null;
  }
  if (!cachedSupabaseClient) {
    cachedSupabaseClient = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return cachedSupabaseClient;
}
