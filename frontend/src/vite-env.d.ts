/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public values only: the Vite config exposes nothing else from the repository's .env. */
  readonly SUPABASE_URL?: string;
  readonly SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_API_BASE_URL?: string;
}
