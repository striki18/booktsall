import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the PDF worker and native canvas paths intact on Windows/Node.
  serverExternalPackages: ['pdf-parse', '@napi-rs/canvas'],
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
        // Observe compatibility before enforcing script restrictions on Next hydration.
        { key: 'Content-Security-Policy-Report-Only', value: "script-src 'self'" },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};

export default nextConfig;
