import { createBrowserClient } from '@supabase/ssr';

const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// Strip any accidental trailing slashes or subpaths such as /rest/v1
const supabaseUrl = rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');

const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

/**
 * Client-safe Supabase browser client powered by @supabase/ssr.
 * Synchronizes session state with HTTP cookies so Next.js proxy and Route Handlers
 * share the same authenticated user context while respecting Supabase RLS.
 */
export const supabase = createBrowserClient(supabaseUrl, supabaseAnonKey, {
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});
