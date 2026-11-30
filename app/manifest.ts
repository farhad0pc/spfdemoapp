import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'CAESAR CENTRAL HUB — Internal Operations Portal',
    short_name: 'CAESAR HUB',
    description: 'Afik Group Caesar Projects Internal Operations Portal',
    start_url: '/',
    display: 'standalone',
    background_color: '#090d16',
    theme_color: '#090d16',
    icons: [
      {
        src: '/icon-192.png?v=2.9.9b',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icon-512.png?v=2.9.9b',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        src: '/apple-touch-icon.png?v=2.9.9b',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
  };
}
